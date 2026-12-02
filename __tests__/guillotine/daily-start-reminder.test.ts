/**
 * Daily-sport start reminder (lib/guillotine/dailyStartReminder.ts): once a day before the first game, a team
 * still alive with starters off tonight and bench players playing is told to set its lineup — once, only in a
 * daily-lineup league, and never to a manager who switched lineup reminders off. The schedule is the lineup lock's
 * own `byTeamDay`; the event log, the lock and today's slots are in-memory stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  events: [] as Array<{ eventType: string; metadata: Record<string, unknown> }>,
  locks: new Map<string, number>(),
  rosters: [] as Array<{ id: string; ownerId: string; managerUserId: string | null }>,
  players: [] as Array<{ rosterId: string; playerId: string; playerName: string; team: string | null; slotType: string }>,
  daily: [] as Array<{ rosterId: string; playerId: string; scoringDay: Date; slotType: string }>,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    guillotineEventLog: {
      findMany: vi.fn(async ({ where }: { where: { eventType: string; metadata?: { equals?: string } } }) =>
        db.events.filter((e) => e.eventType === where.eventType && (!where.metadata?.equals || e.metadata.key === where.metadata.equals)),
      ),
      create: vi.fn(async ({ data }: { data: { eventType: string; metadata: Record<string, unknown> } }) => {
        db.events.push({ eventType: data.eventType, metadata: data.metadata })
        return {}
      }),
    },
    redraftSeason: { findUnique: vi.fn(async () => ({ leagueId: 'L', sport: 'NBA', season: 2026 })) },
    league: { findUnique: vi.fn(async () => ({ name: 'Hoops Guilly', settings: DAILY })) },
    redraftRoster: { findMany: vi.fn(async () => db.rosters) },
    redraftRosterPlayer: { findMany: vi.fn(async ({ where }: { where: { rosterId: { in: string[] } } }) => db.players.filter((p) => where.rosterId.in.includes(p.rosterId))) },
    redraftDailyLineup: {
      findMany: vi.fn(async ({ where }: { where: { rosterId: { in: string[] }; scoringDay: { lt: Date } } }) =>
        db.daily.filter((d) => where.rosterId.in.includes(d.rosterId) && d.scoringDay < where.scoringDay.lt)),
    },
  },
}))
vi.mock('@/lib/automation/locks', () => ({
  acquireAutomationLock: vi.fn(async (key: string, opts: { ttlMs: number; owner: string }) => {
    const at = Number(opts.owner.split(':').pop())
    const until = db.locks.get(key)
    if (until != null && until > at) return { ok: false, reason: 'held' }
    db.locks.set(key, at + opts.ttlMs)
    return { ok: true, backend: 'postgres' }
  }),
}))
vi.mock('@/lib/notifications/resolveAppUserIds', () => ({
  resolveRecipients: vi.fn(async (ids: string[]) => ({ userIds: ids.map((id) => `u-${id}`), unresolved: [] })),
}))

import {
  DAILY_REMINDER_LEAD_MS,
  DAILY_REMINDER_RECHECK_MS,
  DAILY_START_REMINDER_EVENT,
  dailyStartReminderCopy,
  idleLineupToday,
  loadAliveTeamsForToday,
  sendDailyStartReminders,
  sendDailyStartRemindersForSeason,
  type ReminderTeam,
} from '@/lib/guillotine/dailyStartReminder'

const DAILY = { sportConfig: { lineupLockType: 'daily', dailyLineupsEnabled: true } }
const TODAY = '2026-11-18'
// 7:00pm Eastern tip-offs that Wednesday; two hours before.
const FIRST_TIP = new Date('2026-11-19T00:00:00Z')
const BEFORE = new Date(FIRST_TIP.getTime() - 2 * 3600_000)

/** Team key → day → first start. LAL and BOS play today; MIA played yesterday and plays Friday (off today). */
const BY_TEAM_DAY = new Map<string, Map<string, Date>>([
  ['LAL', new Map([[TODAY, FIRST_TIP]])],
  ['BOS', new Map([[TODAY, new Date(FIRST_TIP.getTime() + 30 * 60_000)]])],
  ['MIA', new Map([['2026-11-17', new Date('2026-11-18T00:30:00Z')], ['2026-11-20', new Date('2026-11-21T00:30:00Z')]])],
  ['DEN', new Map([['2026-11-19', new Date('2026-11-20T02:00:00Z')]])],
])

const p = (playerId: string, team: string | null, slot: string) => ({ playerId, name: playerId.toUpperCase(), team, slot })
const NEEDS_IT: ReminderTeam = { rosterId: 'r1', userId: 'u1', players: [p('s1', 'MIA', 'PG'), p('s2', 'DEN', 'UTIL'), p('s3', 'LAL', 'SF'), p('b1', 'BOS', 'BN'), p('b2', 'LAL', 'BN'), p('ir', 'BOS', 'IR')] }
const FINE: ReminderTeam = { rosterId: 'r2', userId: 'u2', players: [p('s4', 'LAL', 'PG'), p('b3', 'BOS', 'BN')] }

const input = { leagueId: 'L', seasonId: 's1', leagueName: 'Hoops Guilly', settings: DAILY, sport: 'NBA', season: 2026, week: 5 }
let dispatch: ReturnType<typeof vi.fn>
const everyoneOn = vi.fn(async () => ({ notificationPreferences: null }))
const deps = (over: Record<string, unknown> = {}) => ({
  now: () => BEFORE,
  dispatch,
  loadByTeamDay: vi.fn(async () => BY_TEAM_DAY),
  loadTeams: vi.fn(async () => [NEEDS_IT, FINE]),
  loadProfile: everyoneOn,
  ...over,
})

beforeEach(() => {
  db.events.length = 0
  db.locks.clear()
  db.rosters = []
  db.players = []
  db.daily = []
  dispatch = vi.fn(async () => ({}))
})

describe('who is off tonight', () => {
  it('starters with no game today, and bench players whose game today has not started', () => {
    const idle = idleLineupToday({ sport: 'NBA', players: NEEDS_IT.players, byTeamDay: BY_TEAM_DAY, today: TODAY, now: BEFORE })
    expect(idle.idleStarters.map((x) => x.playerId)).toEqual(['s1', 's2'])
    // IR is not the bench: he cannot be started.
    expect(idle.benchPlaying.map((x) => x.playerId)).toEqual(['b1', 'b2'])
  })

  it('🛑 an unread schedule is not a night off: a team the schedule does not know is never counted idle', () => {
    const idle = idleLineupToday({ sport: 'NBA', players: [p('s1', 'XYZ', 'PG'), p('s2', null, 'PG'), p('b1', 'BOS', 'BN')], byTeamDay: BY_TEAM_DAY, today: TODAY, now: BEFORE })
    expect(idle.idleStarters).toEqual([])
  })

  it('a bench player whose game has already started does not count: the daily lock will not let him in', () => {
    const idle = idleLineupToday({ sport: 'NBA', players: NEEDS_IT.players, byTeamDay: BY_TEAM_DAY, today: TODAY, now: new Date(FIRST_TIP.getTime() + 60_000) })
    expect(idle.benchPlaying.map((x) => x.playerId)).toEqual(['b1'])
  })

  it('the words', () => {
    const idle = idleLineupToday({ sport: 'NBA', players: NEEDS_IT.players, byTeamDay: BY_TEAM_DAY, today: TODAY, now: BEFORE })
    expect(dailyStartReminderCopy({ leagueName: 'Hoops Guilly', idle, sport: 'NBA' })).toEqual({
      title: 'Set your lineup — Hoops Guilly',
      body: '2 starters are off tonight and 2 bench players play — set your lineup. (S1, S2)',
      severity: 'medium',
    })
  })
})

describe('sending', () => {
  it('reminds only the team that needs it, under lineup reminders, deduped per team and day', async () => {
    expect(await sendDailyStartReminders(input, deps())).toEqual({ outcome: 'sent', sent: 1 })
    const [sent] = dispatch.mock.calls.map(([x]) => x)
    expect(sent).toMatchObject({
      userIds: ['u1'],
      category: 'lineup_reminders',
      type: 'daily_start_reminder',
      leagueId: 'L',
      actionHref: '/league/L?tab=team',
      dedupePrefix: `daily-start-reminder:L:${TODAY}:r1`,
    })
    expect(sent.meta).toMatchObject({ idleStarterIds: ['s1', 's2'], benchPlayingIds: ['b1', 'b2'] })
    expect(db.events).toEqual([{ eventType: DAILY_START_REMINDER_EVENT, metadata: expect.objectContaining({ key: TODAY, rosterIds: ['r1'] }) }])
  })

  it('🛑 once a day: a second look the same day sends nothing, even after the throttle', async () => {
    await sendDailyStartReminders(input, deps())
    dispatch.mockClear()
    expect(await sendDailyStartReminders(input, deps({ now: () => new Date(BEFORE.getTime() + 60_000) }))).toEqual({ outcome: 'throttled' })
    const later = new Date(BEFORE.getTime() + DAILY_REMINDER_RECHECK_MS)
    expect(await sendDailyStartReminders(input, deps({ now: () => later }))).toEqual({ outcome: 'no_change' })
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('a manager who switched lineup reminders off is not reminded, and is not computed for', async () => {
    const loadProfile = vi.fn(async () => ({ notificationPreferences: { categories: { lineup_reminders: { enabled: false, inApp: true, email: false, sms: false } } } }))
    expect(await sendDailyStartReminders(input, deps({ loadProfile }))).toEqual({ outcome: 'no_change' })
    expect(dispatch).not.toHaveBeenCalled()
    expect(db.events).toHaveLength(0)
  })

  it('control: nothing in a weekly-lock league, outside the window, on a day with no games, or with no idle starter', async () => {
    expect(await sendDailyStartReminders({ ...input, settings: {} }, deps())).toEqual({ outcome: 'not_daily' })
    expect(await sendDailyStartReminders(input, deps({ now: () => new Date(FIRST_TIP.getTime() - DAILY_REMINDER_LEAD_MS - 60_000) }))).toEqual({ outcome: 'too_early' })
    expect(await sendDailyStartReminders(input, deps({ now: () => FIRST_TIP }))).toEqual({ outcome: 'too_late' })
    expect(await sendDailyStartReminders(input, deps({ loadByTeamDay: async () => new Map([['MIA', new Map([['2026-11-20', FIRST_TIP]])]]) }))).toEqual({ outcome: 'no_games_today' })
    expect(await sendDailyStartReminders(input, deps({ loadTeams: async () => [FINE] }))).toEqual({ outcome: 'no_change' })
    expect(dispatch).not.toHaveBeenCalled()
  })

  it("today's slot is the daily lineup's, falling back to the roster's — the way a daily week is scored", async () => {
    db.rosters = [{ id: 'r1', ownerId: 'owner-1', managerUserId: null }, { id: 'r9', ownerId: 'roster:r9', managerUserId: 'mgr-9' }]
    db.players = [
      { rosterId: 'r1', playerId: 's1', playerName: 'Idle Guy', team: 'MIA', slotType: 'BN' },
      { rosterId: 'r1', playerId: 'b1', playerName: 'Bench Guy', team: 'BOS', slotType: 'PG' },
    ]
    // Saved yesterday for the rest of the week: s1 starts, b1 sits. The roster row is stale.
    db.daily = [
      { rosterId: 'r1', playerId: 's1', scoringDay: new Date('2026-11-17T00:00:00Z'), slotType: 'PG' },
      { rosterId: 'r1', playerId: 'b1', scoringDay: new Date('2026-11-17T00:00:00Z'), slotType: 'BN' },
    ]
    const teams = await loadAliveTeamsForToday({ seasonId: 's1', today: new Date(`${TODAY}T00:00:00Z`) })
    expect(teams.find((t) => t.rosterId === 'r1')).toEqual({
      rosterId: 'r1',
      userId: 'u-owner-1',
      players: [{ playerId: 's1', name: 'Idle Guy', team: 'MIA', slot: 'PG' }, { playerId: 'b1', name: 'Bench Guy', team: 'BOS', slot: 'BN' }],
    })
    // A manager's second team names its user on managerUserId, never on the roster: owner key.
    expect(teams.find((t) => t.rosterId === 'r9')!.userId).toBe('u-mgr-9')
  })

  it("score-sync's entry reads the league's settings and name, and the season's sport", async () => {
    const d = deps()
    expect(await sendDailyStartRemindersForSeason({ seasonId: 's1', week: 5 }, d)).toEqual({ outcome: 'sent', sent: 1 })
    expect(d.loadByTeamDay).toHaveBeenCalledWith({ sport: 'NBA', season: 2026, week: 5 })
    expect(dispatch.mock.calls[0][0].title).toBe('Set your lineup — Hoops Guilly')
  })
})
