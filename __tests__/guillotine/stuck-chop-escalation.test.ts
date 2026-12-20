/**
 * A finished week's chop that keeps not happening alerts the league's commissioners — once per week, and only after
 * it has been stuck for 12 hours. Before this nothing told anyone: the driver retried forever and reported nothing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'

const state = vi.hoisted(() => ({ events: [] as Array<{ id: string; leagueId: string; eventType: string; metadata: any; createdAt: Date }> }))
let n = 0
const byKey = (where: any) => (e: any) =>
  e.leagueId === where.leagueId && e.eventType === where.eventType && e.metadata?.key === where.metadata.equals
const db = vi.hoisted(() => ({
  redraftSeason: { findUnique: vi.fn() },
  league: { findUnique: vi.fn() },
  guillotineEventLog: {} as any,
  guillotineSeason: { findFirst: vi.fn() },
  guillotineRosterState: { findFirst: vi.fn() },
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
const m = vi.hoisted(() => ({ slate: vi.fn(), pending: vi.fn(), config: vi.fn() }))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ getGuillotineConfig: m.config }))
vi.mock('@/lib/redraft/weekFinalizer', () => ({ readWeekSlate: m.slate, WEEK_FINALIZE_GRACE_MS: 12 * 3_600_000 }))
vi.mock('@/lib/guillotine/chopBeforeWaivers', () => ({ guillotineChopPendingForWaivers: m.pending }))

import { CHOP_STUCK_ESCALATE_MS, isStuckChopResult, seasonCouldHaveStarted, trackStuckChop, trackThrownChop, trackUnresolvedChopWeek } from '@/lib/guillotine/stuckChopEscalation'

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

  /*
   * 🛑 ONLY TWO OF THE FOUR DELIBERATE WAITS CLEARED IT (2026-12-16). A feed hiccup mid-week started the clock, the
   * week went on finishing (`week_window_open`, then the 12-hour grace), and the first real hiccup after it was already
   * "stuck for 12 hours": the commissioner was alerted at once.
   */
  it.each(['week_window_open', 'within_grace_period'])('🛑 a week that turns out to be still finishing (%s) clears a clock started early', async (reason) => {
    expect(await track({ ...refused, outcome: 'waiting', reason: 'games_not_final' }, T0)).toBe('tracking')
    expect(await track({ ...refused, outcome: 'waiting', reason }, at(3_600_000))).toBe('cleared')
    expect(await track(refused, at(CHOP_STUCK_ESCALATE_MS + 60_000))).toBe('tracking')
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('an alert already sent is never cleared, so the week cannot alert twice', async () => {
    await track(refused, T0)
    await track(refused, at(CHOP_STUCK_ESCALATE_MS))
    expect(await track({ ...refused, outcome: 'waiting', reason: 'within_grace_period' }, at(CHOP_STUCK_ESCALATE_MS + 1))).toBe('not_stuck')
    expect(await track(refused, at(CHOP_STUCK_ESCALATE_MS * 3))).toBe('already_escalated')
    expect(dispatch).toHaveBeenCalledTimes(1)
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

/*
 * 🛑 THE SEASON'S LAST WEEK NEVER ALERTED (2026-12-16). A week is "in progress" until its games are all final or the
 * next week starts. Nothing starts after the last one, so a game the feed never closed left the driver answering
 * `week_in_progress`, a normal wait, until somebody noticed there was no champion.
 */
describe('the season’s last week, held open by a game the feed never closed', () => {
  const open = { seasonId: 's1', outcome: 'waiting', week: 18, reason: 'week_in_progress', seasonLastWeek: true }
  const lastKickoff = T0
  const hours = (n: number) => at(n * 3_600_000)
  const watch = (result: Record<string, unknown>, now: Date) => trackStuckChop(result as typeof open, { now, dispatch, commissioners })
  beforeEach(() => {
    db.redraftSeason.findUnique.mockResolvedValue({ leagueId: 'L', sport: 'NFL', season: 2026 })
    m.slate.mockResolvedValue({ games: 16, final: 15, unfinished: 1, cancelled: 0, lastStartTime: lastKickoff.toISOString(), source: 'espn' })
  })

  it('🛑 alerts once, 12 hours after the week is plainly over', async () => {
    expect(await watch(open, hours(12))).toBe('tracking')
    expect(m.slate).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ sport: 'NFL', season: 2026, week: 18, seasonType: 'regular', dateWindow: null }))
    expect(await watch(open, hours(23))).toBe('tracking')
    expect(await watch(open, hours(24))).toBe('escalated')
    expect(await watch(open, hours(48))).toBe('already_escalated')
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ meta: expect.objectContaining({ week: 18, reason: 'last_week_never_closed' }) }))
  })

  it('a last week still being played starts no clock, and a game moved to a later day clears one', async () => {
    expect(await watch(open, hours(3))).toBe('not_stuck')
    expect(state.events).toHaveLength(0)

    expect(await watch(open, hours(12))).toBe('tracking')
    m.slate.mockResolvedValue({ games: 16, final: 15, unfinished: 1, cancelled: 0, lastStartTime: hours(40).toISOString(), source: 'espn' })
    expect(await watch(open, hours(24))).toBe('cleared')
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('a daily sport’s last week is not over while its calendar days are still running', async () => {
    db.redraftSeason.findUnique.mockResolvedValue({ leagueId: 'L', sport: 'NBA', season: 2026 })
    const window = resolveDailySportWeekWindow('NBA', 2026, 18)!
    const noon = (day: Date, plusDays: number) => new Date(day.getTime() + plusDays * 86_400_000 + 17 * 3_600_000)
    m.slate.mockResolvedValue({ games: 40, final: 39, unfinished: 1, cancelled: 0, lastStartTime: noon(window.start, 1).toISOString(), source: 'rolling_insights_schedule' })
    // The feed holds nothing after day two yet. That is a short feed, not a finished week.
    expect(await watch(open, noon(window.start, 4))).toBe('not_stuck')
    expect(await watch(open, noon(window.end, 0))).toBe('tracking')
    expect(m.slate).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ sport: 'NBA', dateWindow: window }))
  })

  it('[control] any other week in progress reads nothing at all', async () => {
    expect(await watch({ ...open, week: 9, seasonLastWeek: undefined }, hours(400))).toBe('not_stuck')
    expect(m.slate).not.toHaveBeenCalled()
    expect(db.redraftSeason.findUnique).not.toHaveBeenCalled()
  })

  it('never throws when the schedule cannot be read', async () => {
    m.slate.mockRejectedValue(new Error('schedule down'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await watch(open, hours(24))).toBe('error')
  })
})

/* 🛑 A DRIVER THAT THROWS WAS COUNTED AND NEVER TRACKED (2026-12-16): no result, so nothing to call stuck. */
describe('a chop run that throws', () => {
  const thrown = (now: Date) => trackThrownChop('s1', { now, dispatch, commissioners })

  it('🛑 is tracked against the finished week it owes, and alerts once', async () => {
    m.pending.mockResolvedValue({ hold: true, week: 9, message: '' })
    expect(await thrown(T0)).toBe('tracking')
    expect(await thrown(at(CHOP_STUCK_ESCALATE_MS))).toBe('escalated')
    expect(await thrown(at(CHOP_STUCK_ESCALATE_MS * 2))).toBe('already_escalated')
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ dedupePrefix: 'guillotine-chop-stuck:s1:w9', meta: expect.objectContaining({ reason: 'driver_error' }) }))
  })

  it('shares the week’s one clock with a run that was refused', async () => {
    m.pending.mockResolvedValue({ hold: true, week: 9, message: '' })
    await track(refused, T0)
    expect(await thrown(at(CHOP_STUCK_ESCALATE_MS))).toBe('escalated')
    expect(await track(refused, at(CHOP_STUCK_ESCALATE_MS + 1))).toBe('already_escalated')
    expect(state.events).toHaveLength(1)
    expect(dispatch).toHaveBeenCalledTimes(1)
  })

  it('starts no clock while no finished week is owed a chop: the next week is being played, or it is not a Guilly league', async () => {
    m.pending.mockResolvedValue({ hold: false })
    expect(await thrown(T0)).toBe('not_stuck')
    expect(state.events).toHaveLength(0)
  })

  it('never throws', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    db.redraftSeason.findUnique.mockRejectedValue(new Error('db down'))
    expect(await thrown(T0)).toBe('error')
  })
})

describe('a league skipped because its sport week could not be read', () => {
  const nativeGuilly = { platform: 'allfantasy', leagueType: 'guillotine', leagueVariant: 'guillotine', guillotineMode: true, settings: {} }
  const unresolved = (now: Date) => trackUnresolvedChopWeek('s1', 'NO_WEEK_SIGNAL', { now, dispatch, commissioners })
  beforeEach(() => {
    db.redraftSeason.findUnique.mockResolvedValue({ leagueId: 'L', sport: 'NBA', season: 2026, league: nativeGuilly })
    m.config.mockResolvedValue({ eliminationStartWeek: 2 })
    db.guillotineSeason.findFirst.mockResolvedValue({ currentScoringPeriod: 4, status: 'active' })
    db.guillotineRosterState.findFirst.mockResolvedValue({ choppedInPeriod: 4 })
  })

  it('🛑 alerts the commissioners once, 12 hours in, for the week the league is owed', async () => {
    const step = 15 * 60_000
    let last = ''
    for (let t = 0; t <= CHOP_STUCK_ESCALATE_MS; t += step) last = await unresolved(at(t))
    expect(last).toBe('escalated')
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({
      type: 'guillotine_chop_stuck',
      title: expect.stringContaining('Week 5'),
      body: expect.stringContaining('schedule'),
      dedupePrefix: 'guillotine-chop-stuck:s1:w5:unresolved',
      meta: expect.objectContaining({ reason: 'week_unresolved:NO_WEEK_SIGNAL' }),
    }))
    expect(await unresolved(at(CHOP_STUCK_ESCALATE_MS + step))).toBe('already_escalated')
    expect(dispatch).toHaveBeenCalledTimes(1)
  })

  it('a short outage that came back never alerts: a clock not seen for an hour starts over', async () => {
    expect(await unresolved(T0)).toBe('tracking')
    expect(await unresolved(at(10 * 60_000))).toBe('tracking')
    // Readable again for a day (no sightings), then unreadable for a moment.
    expect(await unresolved(at(CHOP_STUCK_ESCALATE_MS * 2))).toBe('tracking')
    expect(await unresolved(at(CHOP_STUCK_ESCALATE_MS * 2 + 5 * 60_000))).toBe('tracking')
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('keeps its own clock: the week’s ordinary stuck record is not touched', async () => {
    await track({ ...refused, week: 5 }, T0)
    await unresolved(T0)
    expect(state.events.map((e) => e.metadata.key).sort()).toEqual(['s1:w5', 's1:w5:unresolved'])
  })

  it('[control] starts no clock for a league that is not a native Guilly league, or whose season is over', async () => {
    db.redraftSeason.findUnique.mockResolvedValue({ leagueId: 'L', league: { ...nativeGuilly, leagueType: 'redraft', leagueVariant: null, guillotineMode: false } })
    expect(await unresolved(T0)).toBe('not_stuck')
    db.redraftSeason.findUnique.mockResolvedValue({ leagueId: 'L', league: nativeGuilly })
    db.guillotineSeason.findFirst.mockResolvedValue({ currentScoringPeriod: 17, status: 'complete' })
    expect(await unresolved(T0)).toBe('not_stuck')
    expect(state.events).toEqual([])
  })

  it('never throws', async () => {
    db.redraftSeason.findUnique.mockRejectedValue(new Error('db down'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await unresolved(T0)).toBe('error')
  })

  it('🛑 a league drafted months before its season starts no clock: no week is owed a chop yet', async () => {
    // T0 is November 2026. An NBA 2027-28 season has no recorded opener, and its rough one is October 2027.
    db.redraftSeason.findUnique.mockResolvedValue({ leagueId: 'L', sport: 'NBA', season: 2027, league: nativeGuilly })
    expect(await unresolved(T0)).toBe('not_stuck')
    expect(seasonCouldHaveStarted('NBA', 2027, new Date('2027-11-10T00:00:00Z'))).toBe(true)
    expect(seasonCouldHaveStarted('NFL', 2027, new Date('2027-05-10T00:00:00Z'))).toBe(false)
    expect(seasonCouldHaveStarted('NFL', 2027, new Date('2027-09-20T00:00:00Z'))).toBe(true)
    expect(seasonCouldHaveStarted('NCAAB', 2026, T0)).toBe(true)
    // Anything this cannot read never hides an alert.
    expect(seasonCouldHaveStarted('CRICKET', 2027, T0)).toBe(true)
    expect(seasonCouldHaveStarted('NBA', null, T0)).toBe(true)
  })
})
