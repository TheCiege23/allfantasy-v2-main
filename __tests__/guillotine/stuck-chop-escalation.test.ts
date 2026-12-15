/**
 * A finished week's chop that keeps not happening alerts the league's commissioners — once per week, and only after
 * it has been stuck for 12 hours. Before this nothing told anyone: the driver retried forever and reported nothing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ events: [] as Array<{ id: string; leagueId: string; eventType: string; metadata: any; createdAt: Date }> }))
let n = 0
const byKey = (where: any) => (e: any) =>
  e.leagueId === where.leagueId && e.eventType === where.eventType && e.metadata?.key === where.metadata.equals
const db = vi.hoisted(() => ({
  redraftSeason: { findUnique: vi.fn() },
  league: { findUnique: vi.fn() },
  guillotineEventLog: {} as any,
}))
db.guillotineEventLog = {
  findFirst: vi.fn(async ({ where }: any) => state.events.find(byKey(where)) ?? null),
  create: vi.fn(async ({ data }: any) => {
    const row = { id: `e${++n}`, createdAt: new Date(), ...data }
    state.events.push(row)
    return row
  }),
  update: vi.fn(async ({ where, data }: any) => {
    const row = state.events.find((e) => e.id === where.id)!
    row.metadata = data.metadata
    return row
  }),
  deleteMany: vi.fn(async ({ where }: any) => {
    const before = state.events.length
    state.events = state.events.filter((e) => !byKey(where)(e))
    return { count: before - state.events.length }
  }),
}
vi.mock('@/lib/prisma', () => ({ prisma: db }))

import { CHOP_STUCK_ESCALATE_MS, isStuckChopResult, trackStuckChop } from '@/lib/guillotine/stuckChopEscalation'

const T0 = new Date('2026-11-10T12:00:00Z')
const at = (ms: number) => new Date(T0.getTime() + ms)
const refused = { seasonId: 's1', outcome: 'refused', week: 9, reason: 'roster_mapping_incomplete' }
const dispatch = vi.fn(async () => ({}))
const commissioners = vi.fn(async () => ['owner-1', 'co-1'])
const track = (result: typeof refused, now: Date) => trackStuckChop(result, { now, dispatch, commissioners })

beforeEach(() => {
  vi.clearAllMocks()
  state.events = []
  db.redraftSeason.findUnique.mockResolvedValue({ leagueId: 'L' })
  db.league.findUnique.mockResolvedValue({ name: 'Chop Shop', userId: 'owner-1' })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('the stuck-chop watch', () => {
  it('🛑 alerts the commissioners once the chop has been stuck 12 hours — and only once that week', async () => {
    expect(await track(refused, T0)).toBe('tracking')
    expect(await track(refused, at(CHOP_STUCK_ESCALATE_MS - 60_000))).toBe('tracking')
    expect(dispatch).not.toHaveBeenCalled()

    expect(await track({ ...refused, reason: 'pre_chop_refresh:game_stats_missing' } as never, at(CHOP_STUCK_ESCALATE_MS))).toBe('escalated')
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({
      userIds: ['owner-1', 'co-1'],
      category: 'commissioner_alerts',
      type: 'guillotine_chop_stuck',
      leagueId: 'L',
      dedupePrefix: 'guillotine-chop-stuck:s1:w9',
    }))

    expect(await track(refused, at(CHOP_STUCK_ESCALATE_MS * 3))).toBe('already_escalated')
    expect(dispatch).toHaveBeenCalledTimes(1)
  })

  it('a different week is watched on its own', async () => {
    await track(refused, T0)
    await track(refused, at(CHOP_STUCK_ESCALATE_MS))
    expect(await track({ ...refused, week: 10 }, at(CHOP_STUCK_ESCALATE_MS * 2))).toBe('tracking')
    expect(dispatch).toHaveBeenCalledTimes(1)
  })

  it('the deliberate stat-correction wait clears a clock that was started before it', async () => {
    await track({ ...refused, outcome: 'waiting', reason: 'game_stats_missing' }, T0)
    expect(await track({ ...refused, outcome: 'waiting', reason: 'stat_correction_window' }, at(60_000))).toBe('cleared')
    // The chop is refused after the window: a fresh clock, not one already 30 hours old.
    expect(await track(refused, at(30 * 3_600_000))).toBe('tracking')
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('[control] normal waits and finished outcomes are not stuck', () => {
    expect(isStuckChopResult({ seasonId: 's1', outcome: 'waiting', week: 9, reason: 'week_in_progress' })).toBe(false)
    expect(isStuckChopResult({ seasonId: 's1', outcome: 'waiting', week: 9, reason: 'stat_correction_window' })).toBe(false)
    expect(isStuckChopResult({ seasonId: 's1', outcome: 'waiting', week: 9, reason: 'commissioner_tiebreak' })).toBe(false)
    expect(isStuckChopResult({ seasonId: 's1', outcome: 'chopped', week: 9 })).toBe(false)
    expect(isStuckChopResult({ seasonId: 's1', outcome: 'locked', week: 9 })).toBe(false)
    expect(isStuckChopResult({ seasonId: 's1', outcome: 'waiting', week: 9, reason: 'stat_coverage_below_floor' })).toBe(true)
  })

  /*
   * 🛑 A WEEK THAT WAS STILL FINISHING ALERTED AS STUCK (NBA guilly, weeks 7 and 8, December 2026). The finalizer's
   * `week_window_open` (the week's last day is still running) and `within_grace_period` (its last game started under
   * 12 hours ago) started the 12-hour clock, so the commissioner was told a chop that was not even due had failed.
   */
  it('a week that is still finishing never starts the clock, however long it lasts', async () => {
    for (const reason of ['week_window_open', 'within_grace_period']) {
      const waiting = { ...refused, outcome: 'waiting', reason }
      expect(isStuckChopResult(waiting)).toBe(false)
      expect(await track(waiting, T0)).toBe('not_stuck')
      expect(await track(waiting, at(CHOP_STUCK_ESCALATE_MS * 2))).toBe('not_stuck')
    }
    expect(state.events).toHaveLength(0)
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('[control] a game the feed never closes is still stuck: it does not end on its own', async () => {
    const waiting = { ...refused, outcome: 'waiting', reason: 'games_not_final' }
    expect(isStuckChopResult(waiting)).toBe(true)
    await track(waiting, T0)
    expect(await track(waiting, at(CHOP_STUCK_ESCALATE_MS))).toBe('escalated')
    expect(dispatch).toHaveBeenCalledTimes(1)
  })

  it('never throws: an unreadable event table reports an error and the run carries on', async () => {
    db.redraftSeason.findUnique.mockRejectedValue(new Error('db down'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await track(refused, T0)).toBe('error')
  })
})
