/**
 * The pick'em reminder (lib/guillotine/pickemReminder.ts): the day before the week's picks lock, a chopped manager
 * missing "Who's next?" or "Top scorer" is told, once a week. The event log, the lock and the picks are in-memory
 * stand-ins; the calendar is injected.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  events: [] as Array<{ leagueId: string; eventType: string; metadata: Record<string, unknown>; createdAt: Date }>,
  chopped: [] as Array<{ rosterId: string; choppedInPeriod: number | null }>,
  locks: new Map<string, number>(),
  chopReads: 0,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn(async () => ({ name: 'Chop Shop', sport: 'NFL', season: 2026, settings: {} })) },
    roster: { findMany: vi.fn(async () => ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }))) },
    redraftSeason: { findUnique: vi.fn(async () => ({ leagueId: 'L1' })) },
    guillotineRosterState: {
      findMany: vi.fn(async () => {
        db.chopReads += 1
        return db.chopped
      }),
    },
    guillotineEventLog: {
      findMany: vi.fn(async ({ where }: { where: { leagueId: string; eventType: string; metadata?: { path: string[]; equals: unknown } } }) =>
        db.events.filter((e) => e.leagueId === where.leagueId && e.eventType === where.eventType && (!where.metadata || e.metadata[where.metadata.path[0]!] === where.metadata.equals))),
      create: vi.fn(async ({ data }: { data: { leagueId: string; eventType: string; metadata: Record<string, unknown> } }) => {
        db.events.push({ ...data, createdAt: new Date() })
        return data
      }),
    },
  },
}))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ getGuillotineConfig: vi.fn(async () => ({ eliminationStartWeek: 2, eliminationEndWeek: 20 })) }))
vi.mock('@/lib/automation/locks', () => ({
  acquireAutomationLock: vi.fn(async (key: string, opts: { ttlMs: number; owner: string }) => {
    const at = Number(opts.owner.split(':').pop())
    const until = db.locks.get(key)
    if (until != null && until > at) return { ok: false, reason: 'held' }
    db.locks.set(key, at + opts.ttlMs)
    return { ok: true, backend: 'postgres' }
  }),
}))
vi.mock('@/lib/guillotine/alertPreferences', () => ({
  // 'u-muted' switched this category off.
  usersAcceptingCategory: vi.fn(async (ids: string[]) => new Set(ids.filter((id) => id !== 'u-muted'))),
}))

import { missingPicks, pickemReminderCopy, pickemReminderDue, sendPickemReminders, sendPickemRemindersForSeason, PICKEM_REMINDER_LEAD_MS } from '@/lib/guillotine/pickemReminder'

const NOW = new Date('2026-10-14T18:00:00Z')
/** Week 5 is being played; week 6 starts inside the next day. */
const calendarWeek = vi.fn(async (_s: string, _y: number, at: Date) => (at.getTime() >= NOW.getTime() + PICKEM_REMINDER_LEAD_MS ? 6 : 5))
const usersByRoster = vi.fn(async (_l: string, ids: readonly string[]) => new Map(ids.filter((id) => id !== 'orphan').map((id) => [id, id === 'b' ? 'u-muted' : `u-${id}`])))
const pickEvent = (eventType: string, picker: string, week = 6) => ({ leagueId: 'L1', eventType, metadata: { season: 2026, week, pickerRosterId: picker, pickedRosterId: 'd' }, createdAt: new Date('2026-10-13') })

describe('the rules', () => {
  it('due only inside the last day before the lock week starts', () => {
    expect(pickemReminderDue({ calendarNow: 5, calendarAtLead: 6, lockWeek: 6 })).toBe(true)
    expect(pickemReminderDue({ calendarNow: 5, calendarAtLead: 5, lockWeek: 6 })).toBe(false)
    expect(pickemReminderDue({ calendarNow: 6, calendarAtLead: 6, lockWeek: 6 })).toBe(false)
  })

  it('a team missing either pick is reminded, and told which', () => {
    const m = missingPicks(['a', 'b', 'c'], { chop: new Set(['a', 'b']), top: new Set(['b']) })
    expect(Object.fromEntries(m)).toEqual({ a: { chop: false, top: true }, c: { chop: true, top: true } })
    expect(pickemReminderCopy({ leagueName: 'Chop Shop', week: 6, lockWeek: 6, missing: { chop: false, top: true } })).toEqual({
      title: 'Picks lock tomorrow — Chop Shop',
      body: "Your week 6 pick'em closes when week 6 starts. Call who scores the most — every right call is a point in the Ghost league.",
    })
    // A two-week period names both weeks and locks at the first.
    expect(pickemReminderCopy({ leagueName: 'X', week: 6, lockWeek: 5, missing: { chop: true, top: true } }).body).toContain('weeks 5–6 pick')
  })
})

describe('sending', () => {
  const dispatch = vi.fn(async () => undefined)
  const deps = (over = {}) => ({ now: () => NOW, calendarWeek, usersByRoster, dispatch, ...over })

  beforeEach(() => {
    db.events = []
    db.locks.clear()
    db.chopReads = 0
    db.chopped = [{ rosterId: 'a', choppedInPeriod: 3 }, { rosterId: 'b', choppedInPeriod: 4 }, { rosterId: 'c', choppedInPeriod: 4 }, { rosterId: 'orphan', choppedInPeriod: 2 }]
    dispatch.mockClear()
    calendarWeek.mockClear()
  })

  it('🛑 tells each chopped manager missing a pick, once: recorded before sending, never again that week', async () => {
    db.events.push(pickEvent('next_chop_pick', 'a'), pickEvent('top_scorer_pick', 'a'), pickEvent('next_chop_pick', 'c'))
    expect(await sendPickemReminders({ leagueId: 'L1', seasonId: 'S1' }, deps())).toEqual({ outcome: 'sent', sent: 1, week: 6 })
    // a made both; b muted the category; the orphan has no manager; c still owes the top scorer.
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(dispatch.mock.calls[0]![0]).toMatchObject({
      userIds: ['u-c'],
      category: 'matchup_results',
      type: 'guillotine_pickem_reminder',
      actionHref: '/league/L1?tab=guillotine',
      dedupePrefix: 'guillotine-pickem-reminder:L1:2026:w6:c',
    })
    expect(String((dispatch.mock.calls[0]![0] as { body: string }).body)).toContain('Call who scores the most')
    expect(db.events.find((e) => e.eventType === 'pickem_reminder')!.metadata).toMatchObject({ key: '2026:w6', week: 6, lockWeek: 6, rosterIds: ['c'] })

    // Half an hour later the lock is free again, but c is recorded: nothing more.
    const later = new Date(NOW.getTime() + 31 * 60_000)
    expect(await sendPickemReminders({ leagueId: 'L1', seasonId: 'S1' }, deps({ now: () => later }))).toEqual({ outcome: 'no_change', week: 6 })
    expect(dispatch).toHaveBeenCalledTimes(1)
  })

  it('a second replica inside the half hour is throttled by the lock', async () => {
    await sendPickemReminders({ leagueId: 'L1', seasonId: 'S1' }, deps())
    expect(await sendPickemReminders({ leagueId: 'L1', seasonId: 'S1' }, deps())).toEqual({ outcome: 'throttled', week: 6 })
  })

  it('too early: more than a day before the lock, nothing is read past the calendar', async () => {
    const early = vi.fn(async () => 5)
    expect(await sendPickemReminders({ leagueId: 'L1', seasonId: 'S1' }, deps({ calendarWeek: early }))).toEqual({ outcome: 'too_early', week: 6 })
    expect(dispatch).not.toHaveBeenCalled()
    expect(db.locks.size).toBe(0)
  })

  it('cheap for a league with nobody chopped: one read, and the calendar is never asked', async () => {
    db.chopped = []
    expect(await sendPickemReminders({ leagueId: 'L1', seasonId: 'S1' }, deps())).toEqual({ outcome: 'no_chopped' })
    expect(db.chopReads).toBe(1)
    expect(calendarWeek).not.toHaveBeenCalled()
  })

  it('the chops are over: no open week, no reminder', async () => {
    expect(await sendPickemReminders({ leagueId: 'L1', seasonId: 'S1' }, deps({ calendarWeek: async () => 20 }))).toEqual({ outcome: 'closed' })
  })

  it('score-sync’s entry finds the league from the season', async () => {
    expect(await sendPickemRemindersForSeason({ seasonId: 'S1' }, deps())).toMatchObject({ outcome: 'sent', week: 6 })
  })
})
