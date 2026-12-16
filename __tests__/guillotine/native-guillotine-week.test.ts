import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 🛑 A NATIVE GUILLOTINE LEAGUE NEVER CHOPPED ANYONE. Nothing scheduled the engine, nothing gave it
 * a period end (so the stat-correction cutoff never passed), and it read a score table nothing
 * wrote. `runNativeGuillotineWeek` seals each finished week, scores every survivor from the sealed
 * stats, and hands the engine its own inputs — once per week, never twice.
 */

const db = vi.hoisted(() => ({
  redraftSeason: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  redraftRoster: { findMany: vi.fn() },
  redraftRosterPlayer: { updateMany: vi.fn() },
  guillotineRosterState: { findFirst: vi.fn(), findMany: vi.fn() },
  guillotinePeriodScore: { findMany: vi.fn() },
  guillotineSeason: { updateMany: vi.fn(), findUnique: vi.fn() },
  roster: { findMany: vi.fn() },
  league: { findUnique: vi.fn(), update: vi.fn() },
  guillotineLeagueConfig: { updateMany: vi.fn() },
  // The draft floor saves the first chop week and what it replaced in one transaction, under the league row lock
  // (lib/guillotine/firstChopWeekFloor.ts). The transaction client is this same double.
  $queryRaw: vi.fn(async () => []),
  $transaction: vi.fn(),
}))
db.$transaction.mockImplementation(async (fn: (tx: typeof db) => Promise<unknown>) => fn(db))
const m = vi.hoisted(() => ({
  isGuillotineLeague: vi.fn(),
  getGuillotineConfig: vi.fn(),
  savePeriodScores: vi.fn(),
  runElimination: vi.fn(),
  ensureGuillotineSeason: vi.fn(),
  finalChampion: vi.fn(),
  resumeRelease: vi.fn(),
  finalizeRedraftWeek: vi.fn(),
  readWeekSlate: vi.fn(),
  scoreRosterForWeek: vi.fn(),
  acquire: vi.fn(),
  release: vi.fn(),
  finish: vi.fn(),
  recordReleases: vi.fn(),
  recordBaseline: vi.fn(),
  retryFaab: vi.fn(async () => 0),
  trackStuck: vi.fn(async () => 'tracking'),
  trackThrown: vi.fn(async () => 'tracking'),
  rotoCats: vi.fn((): string[] | null => null),
  rotoTotals: vi.fn(),
  wipeout: vi.fn(),
}))
vi.mock('@/lib/guillotine/wipeoutRun', () => ({ runWipeoutPeriod: (...a: unknown[]) => m.wipeout(...a) }))
vi.mock('@/lib/guillotine/rotoChop', async (orig) => ({
  ...(await orig<typeof import('@/lib/guillotine/rotoChop')>()),
  rotoChopCategories: () => m.rotoCats(),
  rotoPeriodTotals: (...a: unknown[]) => m.rotoTotals(...a),
}))
vi.mock('@/lib/guillotine/stuckChopEscalation', () => ({ trackStuckChop: m.trackStuck, trackThrownChop: m.trackThrown }))
vi.mock('@/lib/guillotine/faabOnChopApply', () => ({ retryPendingFaabPayouts: m.retryFaab }))
vi.mock('@/lib/guillotine/finishGuillotineSeason', async (orig) => ({
  ...(await orig<typeof import('@/lib/guillotine/finishGuillotineSeason')>()),
  finishGuillotineSeason: m.finish,
}))
vi.mock('@/lib/guillotine/resumeAuditedRosterRelease', () => ({ resumeAuditedRosterRelease: m.resumeRelease }))
vi.mock('@/lib/guillotine/endgameEngine', () => ({ determineFinalChampion: m.finalChampion }))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({
  isGuillotineLeague: m.isGuillotineLeague,
  getGuillotineConfig: m.getGuillotineConfig,
}))
vi.mock('@/lib/guillotine/GuillotineWeekEvaluator', async (orig) => ({
  ...(await orig<typeof import('@/lib/guillotine/GuillotineWeekEvaluator')>()),
  savePeriodScores: m.savePeriodScores,
}))
vi.mock('@/lib/guillotine/GuillotineEliminationEngine', () => ({ runElimination: m.runElimination }))
vi.mock('@/lib/guillotine/ensureGuillotineSeason', () => ({ ensureGuillotineSeason: m.ensureGuillotineSeason }))
vi.mock('@/lib/redraft/weekFinalizer', () => ({
  finalizeRedraftWeek: m.finalizeRedraftWeek,
  readWeekSlate: m.readWeekSlate,
  WEEK_KEYED_SPORTS: ['NFL', 'NCAAF'],
}))
vi.mock('@/lib/redraft/scoringEngine', () => ({ scoreRosterForWeek: m.scoreRosterForWeek }))
vi.mock('@/lib/automation/locks', () => ({ acquireAutomationLock: m.acquire, releaseAutomationLock: m.release }))
vi.mock('@/lib/guillotine/choppedReleases', () => ({ recordChoppedReleases: m.recordReleases }))
vi.mock('@/lib/guillotine/statCorrectionHandler', () => ({ recordGuillotineCorrectionBaseline: m.recordBaseline }))

import { runNativeGuillotineWeek } from '@/lib/guillotine/nativeGuillotineWeek'
import { isPastCorrectionCutoff } from '@/lib/guillotine/GuillotineWeekEvaluator'

const LAST_KICKOFF = '2026-09-29T00:15:00.000Z' // Monday night game, week 3
const NOW = new Date('2026-10-01T12:00:00.000Z') // well past a 24h correction window

// Three survivors. Roster ids live in the ENGINE's space; the season rosters are redraft rows.
const SEASON_ROSTERS = [
  { id: 'rr-a', ownerId: 'user-a' },
  { id: 'rr-b', ownerId: 'user-b' },
  { id: 'rr-c', ownerId: 'roster:R-c' }, // an unclaimed team
]
const LEAGUE_ROSTERS = [
  { id: 'R-a', platformUserId: 'user-a', redraftRosterId: 'rr-a' },
  { id: 'R-b', platformUserId: 'user-b', redraftRosterId: null }, // linked by owner only
  { id: 'R-c', platformUserId: 'open-slot-3', redraftRosterId: null }, // linked by roster:<id>
  { id: 'R-gone', platformUserId: 'user-gone', redraftRosterId: 'rr-gone' }, // chopped week 2
]
const POINTS: Record<string, number> = { 'rr-a': 110, 'rr-b': 72.5, 'rr-c': 95 }

function arrange(overrides: { lastChopWeek?: number | null; active?: typeof SEASON_ROSTERS; rosters?: typeof LEAGUE_ROSTERS } = {}) {
  m.isGuillotineLeague.mockResolvedValue(true)
  db.league.findUnique.mockResolvedValue({ userId: 'owner-1' })
  m.getGuillotineConfig.mockResolvedValue({
    eliminationStartWeek: 1,
    eliminationEndWeek: 17,
    teamsPerChop: 1,
    correctionWindow: 'after_stat_corrections',
    statCorrectionHours: 24,
    customCutoffDayOfWeek: null,
    customCutoffTimeUtc: null,
  })
  db.redraftSeason.findFirst.mockResolvedValue({
    id: 's1', leagueId: 'L1', sport: 'NFL', season: 2026, status: 'active', currentWeek: 1, totalWeeks: 17,
  })
  m.finalChampion.mockResolvedValue(null)
  db.redraftSeason.update.mockResolvedValue({})
  db.redraftSeason.updateMany.mockResolvedValue({ count: 1 })
  m.ensureGuillotineSeason.mockResolvedValue({ ok: true, created: false, seasonId: 'g1' })
  db.redraftRoster.findMany.mockResolvedValue(overrides.active ?? SEASON_ROSTERS)
  const last = overrides.lastChopWeek === undefined ? 2 : overrides.lastChopWeek
  db.guillotineSeason.findUnique.mockResolvedValue({ currentScoringPeriod: last ?? 0, status: 'active' })
  db.guillotineRosterState.findFirst.mockImplementation(async ({ where }: { where: { choppedInPeriod: unknown } }) => {
    if (typeof where.choppedInPeriod === 'number') return null // "already chopped this week?"
    return last == null ? null : { choppedInPeriod: last }
  })
  db.guillotineRosterState.findMany.mockResolvedValue(last == null ? [] : [{ rosterId: 'R-gone' }])
  db.guillotinePeriodScore.findMany.mockResolvedValue([
    { rosterId: 'R-a', periodPoints: 100 },
    { rosterId: 'R-b', periodPoints: 90 },
  ])
  db.roster.findMany.mockResolvedValue(overrides.rosters ?? LEAGUE_ROSTERS)
  db.redraftRosterPlayer.updateMany.mockResolvedValue({ count: 16 })
  db.guillotineSeason.updateMany.mockResolvedValue({ count: 1 })
  m.finalizeRedraftWeek.mockResolvedValue({ refusal: null, finalized: true, slate: { lastStartTime: LAST_KICKOFF } })
  m.scoreRosterForWeek.mockImplementation(async ({ rosterId }: { rosterId: string }) => ({ points: POINTS[rosterId] }))
  m.acquire.mockResolvedValue({ ok: true, backend: 'postgres' })
  m.finish.mockResolvedValue({ championRosterId: 'rr-a', archived: true })
  m.release.mockResolvedValue(undefined)
  m.savePeriodScores.mockResolvedValue(undefined)
  m.recordReleases.mockResolvedValue(16)
  m.runElimination.mockResolvedValue({
    leagueId: 'L1', weekOrPeriod: 3, choppedRosterIds: ['R-b'], tiebreakStepUsed: null, reason: 'lowest score',
    eliminationFlagged: { marked: ['rr-b'], unresolved: [] },
  })
}

const run = (currentFantasyWeek = 4, deps = {}) =>
  runNativeGuillotineWeek({ seasonId: 's1', currentFantasyWeek }, { now: () => NOW, ...deps })

beforeEach(() => {
  vi.clearAllMocks()
  m.rotoCats.mockReturnValue(null)
})

describe('runNativeGuillotineWeek', () => {
  /*
   * WIPEOUT (lib/guillotine/wipeout.ts): the period's lowest teams lose their rosters and stay in. The chop engine,
   * which removes a team, must not run at all.
   */
  it('a Wipeout league wipes rosters instead of chopping a team', async () => {
    arrange()
    db.league.findUnique.mockResolvedValue({ userId: 'owner-1', settings: { guillotine_mode: 'wipeout' } })
    m.wipeout.mockResolvedValue({ ok: true, week: 3, wipedRedraftRosterIds: ['rr-b'], count: 1, already: false })

    const r = await run()

    expect(r).toMatchObject({ outcome: 'wiped', week: 3, wipedRedraftRosterIds: ['rr-b'] })
    expect(m.runElimination).not.toHaveBeenCalled()
    const call = m.wipeout.mock.calls[0]![0]
    expect(call).toMatchObject({ leagueId: 'L1', season: 2026, week: 3, startWeek: 1, periodWeeks: 1, guillotineSeasonId: 'g1' })
    // Every team's period score, in the engine's id space, mapped back to the season's rosters.
    expect(call.periodScores.map((s: { rosterId: string }) => s.rosterId)).toEqual(['R-a', 'R-b', 'R-c'])
    expect([...call.redraftIdForEngine.entries()]).toEqual(expect.arrayContaining([['R-a', 'rr-a'], ['R-b', 'rr-b'], ['R-c', 'rr-c']]))
  })

  it('a Wipeout that cannot run is refused, never turned into a chop', async () => {
    arrange()
    db.league.findUnique.mockResolvedValue({ userId: 'owner-1', settings: { guillotine_mode: 'wipeout' } })
    m.wipeout.mockResolvedValue({ ok: false, reason: 'roster_mapping_incomplete' })
    expect(await run()).toMatchObject({ outcome: 'refused', week: 3, reason: 'roster_mapping_incomplete' })
    expect(m.runElimination).not.toHaveBeenCalled()
  })

  it('chops the lowest survivor of the next finished week, in the engine’s own id space', async () => {
    arrange()

    const r = await run()

    expect(r).toMatchObject({ outcome: 'chopped', week: 3, choppedRedraftRosterIds: ['rr-b'] })
    expect(m.finalizeRedraftWeek).toHaveBeenCalledWith({ seasonId: 's1', week: 3 })
    const scores = m.savePeriodScores.mock.calls[0]![0]
    expect(scores).toMatchObject({ leagueId: 'L1', weekOrPeriod: 3, season: 2026 })
    expect(scores.scores).toEqual([
      { rosterId: 'R-a', periodPoints: 110, seasonPointsCumul: 210 },
      { rosterId: 'R-b', periodPoints: 72.5, seasonPointsCumul: 162.5 },
      { rosterId: 'R-c', periodPoints: 95, seasonPointsCumul: 95 },
    ])
    const call = m.runElimination.mock.calls[0]![0]
    // Announced in league chat, authored by the league owner.
    expect(call).toMatchObject({ leagueId: 'L1', weekOrPeriod: 3, season: 2026, skipChat: false, systemUserId: 'owner-1' })
    expect(call.periodEndedAt.toISOString()).toBe(LAST_KICKOFF)
    expect(call.periodScores).toEqual(scores.scores)
    // The chopped team's players go to waivers.
    expect(db.redraftRosterPlayer.updateMany).toHaveBeenCalledWith({
      where: { rosterId: { in: ['rr-b'] }, droppedAt: null },
      data: { droppedAt: NOW },
    })
    // The week pointer follows the calendar (the hourly roll skips guillotine).
    expect(db.redraftSeason.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { currentWeek: 4 } })
    expect(m.release).toHaveBeenCalled()
  })

  /*
   * 🛑 THE RELEASED-PLAYER LIST HAD NO WRITER (lib/guillotine/choppedReleases.ts): the home's chop moment
   * and the war room read GuillotineWaiverRelease, and nothing ever wrote it.
   */
  it('lists the chopped team’s players for the league while the roster still holds them, then drops them', async () => {
    arrange()
    await run()
    expect(m.recordReleases).toHaveBeenCalledWith({ leagueId: 'L1', guillotineSeasonId: 'g1', week: 3, redraftRosterIds: ['rr-b'], availableAt: NOW })
    // Listed BEFORE the drop: the list is read from the players not yet dropped.
    expect(m.recordReleases.mock.invocationCallOrder[0]).toBeLessThan(db.redraftRosterPlayer.updateMany.mock.invocationCallOrder[0])
  })

  it('a list that fails to write never stops the chop or the drop', async () => {
    arrange()
    m.recordReleases.mockRejectedValueOnce(new Error('db blip'))
    expect(await run()).toMatchObject({ outcome: 'chopped', week: 3 })
    expect(db.redraftRosterPlayer.updateMany).toHaveBeenCalledWith({ where: { rosterId: { in: ['rr-b'] }, droppedAt: null }, data: { droppedAt: NOW } })
  })

  it('hands the tiebreak bench points and last week\'s points, which the native path never filled', async () => {
    arrange()
    db.guillotinePeriodScore.findMany.mockResolvedValue([
      { rosterId: 'R-a', periodPoints: 100, weekOrPeriod: 2 },
      { rosterId: 'R-b', periodPoints: 90, weekOrPeriod: 2 },
      { rosterId: 'R-b', periodPoints: 80, weekOrPeriod: 1 },
    ])
    m.scoreRosterForWeek.mockImplementation(async ({ rosterId }: { rosterId: string }) => ({
      points: 90,
      benchPoints: rosterId === 'rr-b' ? 4 : 20,
    }))

    await run()

    expect(m.scoreRosterForWeek.mock.calls[0]![0]).toMatchObject({ includeBench: true })
    const rows = m.runElimination.mock.calls[0]![0].periodScores as Array<Record<string, unknown>>
    expect(rows.find((r) => r.rosterId === 'R-b')).toMatchObject({ benchPoints: 4, previousPeriodPoints: 90, seasonPointsCumul: 260 })
    expect(rows.find((r) => r.rosterId === 'R-a')).toMatchObject({ benchPoints: 20, previousPeriodPoints: 100 })
    // No week-2 row for R-c: no previous-period figure rather than a made-up 0.
    expect(rows.find((r) => r.rosterId === 'R-c')).not.toHaveProperty('previousPeriodPoints')
  })

  it('🛑 a roto chop hands the tiebreak no bench FANTASY points, and season totals on one scale (2026-12-02)', async () => {
    arrange()
    m.rotoCats.mockReturnValue(['PTS', 'REB'])
    m.rotoTotals.mockReturnValue(new Map([['rr-a', { total: 6 }], ['rr-b', { total: 3 }], ['rr-c', { total: 3 }]]))
    // Week 2 ranked four teams; this week ranks three.
    db.guillotinePeriodScore.findMany.mockResolvedValue([
      { rosterId: 'R-a', periodPoints: 8, weekOrPeriod: 2 },
      { rosterId: 'R-b', periodPoints: 4, weekOrPeriod: 2 },
      { rosterId: 'R-c', periodPoints: 6, weekOrPeriod: 2 },
      { rosterId: 'R-gone', periodPoints: 2, weekOrPeriod: 2 },
    ])
    m.scoreRosterForWeek.mockImplementation(async ({ rosterId }: { rosterId: string }) => ({ points: 90, benchPoints: rosterId === 'rr-b' ? 40 : 1, statTotals: {} }))

    await run()

    const rows = m.runElimination.mock.calls[0]![0].periodScores as Array<Record<string, number>>
    for (const r of rows) expect(r).not.toHaveProperty('benchPoints')
    const byId = Object.fromEntries(rows.map((r) => [r.rosterId, r]))
    // R-b and R-c tie on this week's roto total (3); week 2 separates them on one scale: 4/4 + 3/3 vs 6/4 + 3/3.
    expect(byId['R-b']!.seasonPointsCumul).toBe(2)
    expect(byId['R-c']!.seasonPointsCumul).toBe(2.5)
    // What is saved and shown stays the plain sum of roto totals.
    const saved = m.savePeriodScores.mock.calls[0]![0].scores as Array<Record<string, number>>
    expect(saved.find((r) => r.rosterId === 'R-b')!.seasonPointsCumul).toBe(7)
  })

  it('a league with no owner is chopped but not announced (a chat post needs a real author)', async () => {
    arrange()
    db.league.findUnique.mockResolvedValue({ userId: null })
    const r = await run()
    expect(r).toMatchObject({ outcome: 'chopped' })
    expect(m.runElimination.mock.calls[0]![0]).toMatchObject({ skipChat: true, systemUserId: undefined })
  })

  it('a scheduled no-chop week ends as no_chop, not refused, and drops nobody', async () => {
    arrange()
    m.runElimination.mockResolvedValue({ leagueId: 'L1', weekOrPeriod: 3, choppedRosterIds: [], tiebreakStepUsed: null, reason: 'no chop scheduled' })

    const r = await run()

    expect(r).toMatchObject({ outcome: 'no_chop', week: 3 })
    expect(db.redraftRosterPlayer.updateMany).not.toHaveBeenCalled()
  })

  it('a chop tie waiting on the commissioner ends as waiting, not refused, and drops nobody', async () => {
    arrange()
    m.runElimination.mockResolvedValue({ leagueId: 'L1', weekOrPeriod: 3, choppedRosterIds: [], tiebreakStepUsed: null, reason: 'awaiting commissioner tiebreak' })

    const r = await run()

    expect(r).toMatchObject({ outcome: 'waiting', week: 3, reason: 'commissioner_tiebreak' })
    expect(db.redraftRosterPlayer.updateMany).not.toHaveBeenCalled()
  })

  it('does nothing for a league that is not guillotine', async () => {
    arrange()
    m.isGuillotineLeague.mockResolvedValue(false)
    expect((await run()).outcome).toBe('not_guillotine')
    expect(m.finalizeRedraftWeek).not.toHaveBeenCalled()
    expect(db.redraftSeason.update).not.toHaveBeenCalled()
  })

  it('waits while the next chop week is still being played', async () => {
    arrange()
    const r = await run(3)
    expect(r).toMatchObject({ outcome: 'waiting', week: 3, reason: 'week_in_progress' })
    expect(m.finalizeRedraftWeek).not.toHaveBeenCalled()
  })

  it('waits while the finalizer refuses the week, and chops nobody', async () => {
    arrange()
    m.finalizeRedraftWeek.mockResolvedValue({ refusal: 'games_not_final', slate: null })
    expect(await run()).toMatchObject({ outcome: 'waiting', reason: 'games_not_final' })
    expect(m.runElimination).not.toHaveBeenCalled()
    expect(m.scoreRosterForWeek).not.toHaveBeenCalled()
  })

  it('refills a past week’s stats once when the finalizer refuses for coverage', async () => {
    arrange()
    m.finalizeRedraftWeek
      .mockResolvedValueOnce({ refusal: 'stat_coverage_below_floor', slate: null })
      .mockResolvedValueOnce({ refusal: null, finalized: true, slate: { lastStartTime: LAST_KICKOFF } })
    const syncWeekStats = vi.fn(async () => undefined)
    expect((await run(4, { syncWeekStats })).outcome).toBe('chopped')
    expect(syncWeekStats).toHaveBeenCalledWith({ seasonId: 's1', week: 3 })
    // A fetch that reported nothing proves nothing: the floor stays absolute.
    expect(m.finalizeRedraftWeek).toHaveBeenNthCalledWith(2, { seasonId: 's1', week: 3, allowProvenNonAppearanceBelowFloor: false })
  })

  it('🛑 a fresh fetch that returned lines lets the retry excuse starters who provably did not play', async () => {
    arrange()
    m.finalizeRedraftWeek
      .mockResolvedValueOnce({ refusal: 'stat_coverage_below_floor', slate: null })
      .mockResolvedValueOnce({ refusal: null, finalized: true, slate: { lastStartTime: LAST_KICKOFF } })
    const syncWeekStats = vi.fn(async () => ({ providerRows: 41, rateLimited: false }))
    expect((await run(4, { syncWeekStats })).outcome).toBe('chopped')
    expect(m.finalizeRedraftWeek).toHaveBeenNthCalledWith(2, { seasonId: 's1', week: 3, allowProvenNonAppearanceBelowFloor: true })
  })

  it('a rate-limited or empty fetch never excuses a missing starter', async () => {
    for (const reply of [{ providerRows: 41, rateLimited: true }, { providerRows: 0 }]) {
      arrange()
      m.finalizeRedraftWeek.mockReset()
      m.finalizeRedraftWeek.mockResolvedValue({ refusal: 'stat_coverage_below_floor', slate: null })
      const r = await run(4, { syncWeekStats: vi.fn(async () => reply) })
      expect(r).toMatchObject({ outcome: 'waiting', week: 3, reason: 'stat_coverage_below_floor' })
      expect(m.finalizeRedraftWeek).toHaveBeenNthCalledWith(2, { seasonId: 's1', week: 3, allowProvenNonAppearanceBelowFloor: false })
      expect(m.runElimination).not.toHaveBeenCalled()
    }
  })

  it('🛑 a game missing its box score is backfilled once, and while it stays missing nobody is chopped', async () => {
    arrange()
    m.finalizeRedraftWeek.mockResolvedValue({ refusal: 'game_stats_missing', slate: null })
    const syncWeekStats = vi.fn(async () => undefined)
    expect(await run(4, { syncWeekStats })).toMatchObject({ outcome: 'waiting', week: 3, reason: 'game_stats_missing' })
    expect(syncWeekStats).toHaveBeenCalledOnce()
    expect(m.finalizeRedraftWeek).toHaveBeenCalledTimes(2)
    expect(m.scoreRosterForWeek).not.toHaveBeenCalled()
    expect(m.runElimination).not.toHaveBeenCalled()
  })

  it('records the stat-correction baseline from the chop’s own scores, chopped team included, per player', async () => {
    arrange()
    m.scoreRosterForWeek.mockImplementation(async ({ rosterId }: { rosterId: string }) => ({
      points: POINTS[rosterId],
      playerPoints: [{ playerId: `${rosterId}-qb`, points: POINTS[rosterId], isStarter: true }],
    }))
    await run()
    expect(m.scoreRosterForWeek.mock.calls[0]![0]).toMatchObject({ includeBench: true, collectPlayerPoints: true })
    expect(m.recordBaseline).toHaveBeenCalledOnce()
    const b = m.recordBaseline.mock.calls[0]![0]
    expect(b).toMatchObject({ seasonId: 's1', leagueId: 'L1', season: 2026, week: 3, capturedAt: NOW })
    expect(b.teams).toContainEqual({
      redraftRosterId: 'rr-b',
      engineRosterId: 'R-b',
      recordedPoints: 72.5,
      playerPoints: [{ playerId: 'rr-b-qb', points: 72.5, isStarter: true }],
    })
    expect(b.teams).toHaveLength(3)
    // Recorded before the engine chops, while the chopped roster still holds its players.
    expect(m.recordBaseline.mock.invocationCallOrder[0]!).toBeLessThan(m.runElimination.mock.invocationCallOrder[0]!)
  })

  it("a DAILY best ball week's baseline keeps the scorer's per-day inputs; a weekly one carries none", async () => {
    arrange()
    const detail = (rosterId: string) => ({
      days: ['2026-09-21', '2026-09-22'],
      players: [{ playerId: `${rosterId}-p`, sport: 'NBA', position: 'PG', onRosterDays: ['2026-09-21', '2026-09-22'], pointsByDay: { '2026-09-21': POINTS[rosterId] } }],
    })
    m.scoreRosterForWeek.mockImplementation(async ({ rosterId }: { rosterId: string }) => ({
      points: POINTS[rosterId],
      playerPoints: [{ playerId: `${rosterId}-p`, points: POINTS[rosterId], isStarter: true }],
      ...(rosterId === 'rr-c' ? {} : { dailyBestBall: detail(rosterId) }),
    }))
    await run()
    expect(m.scoreRosterForWeek.mock.calls[0]![0]).toMatchObject({ collectDailyBestBallDetail: true })
    const teams = m.recordBaseline.mock.calls[0]![0].teams
    expect(teams.find((t: any) => t.redraftRosterId === 'rr-b').dailyWeeks).toEqual([{ week: 3, ...detail('rr-b') }])
    expect(teams.find((t: any) => t.redraftRosterId === 'rr-c')).not.toHaveProperty('dailyWeeks')
  })

  it('a baseline that cannot be written never stops the chop', async () => {
    arrange()
    m.recordBaseline.mockRejectedValueOnce(new Error('cache down'))
    expect((await run()).outcome).toBe('chopped')
  })

  describe('pre-chop stat refresh (a correction inside the window decides the chop)', () => {
    it('re-pulls the week and re-seals it before any team is scored', async () => {
      arrange()
      const order: string[] = []
      const syncWeekStats = vi.fn(async () => { order.push('sync') })
      m.finalizeRedraftWeek.mockImplementation(async () => {
        order.push('seal')
        return { refusal: null, finalized: true, slate: { lastStartTime: LAST_KICKOFF } }
      })
      m.scoreRosterForWeek.mockImplementation(async ({ rosterId }: { rosterId: string }) => {
        order.push('score')
        return { points: POINTS[rosterId] }
      })

      expect((await run(4, { syncWeekStats })).outcome).toBe('chopped')
      expect(syncWeekStats).toHaveBeenCalledWith({ seasonId: 's1', week: 3 })
      expect(order.slice(0, 4)).toEqual(['seal', 'sync', 'seal', 'score'])
    })

    it('the re-seal after a refresh that returned lines may excuse proven non-appearances', async () => {
      arrange()
      const r = await run(4, { syncWeekStats: vi.fn(async () => ({ providerRows: 12 })) })
      expect(r.outcome).toBe('chopped')
      expect(m.finalizeRedraftWeek).toHaveBeenNthCalledWith(2, { seasonId: 's1', week: 3, allowProvenNonAppearanceBelowFloor: true })
    })

    it('waits instead of chopping when the refreshed week will not re-seal', async () => {
      arrange()
      m.finalizeRedraftWeek
        .mockResolvedValueOnce({ refusal: null, finalized: true, slate: { lastStartTime: LAST_KICKOFF } })
        .mockResolvedValueOnce({ refusal: 'stat_coverage_below_floor', slate: null })
      const r = await run(4, { syncWeekStats: vi.fn(async () => undefined) })
      expect(r).toMatchObject({ outcome: 'waiting', week: 3, reason: 'pre_chop_refresh:stat_coverage_below_floor' })
      expect(m.runElimination).not.toHaveBeenCalled()
      expect(m.release).toHaveBeenCalled()
    })

    it('a refresh that throws chops on the sealed stats rather than stall the season', async () => {
      arrange()
      const r = await run(4, { syncWeekStats: vi.fn(async () => { throw new Error('provider down') }) })
      expect(r.outcome).toBe('chopped')
      expect(m.finalizeRedraftWeek).toHaveBeenCalledTimes(1)
    })

    it('an "immediate" league has no window, so nothing is re-pulled', async () => {
      arrange()
      m.getGuillotineConfig.mockResolvedValue({
        eliminationStartWeek: 1, eliminationEndWeek: 17, teamsPerChop: 1, correctionWindow: 'immediate',
        statCorrectionHours: null, customCutoffDayOfWeek: null, customCutoffTimeUtc: null,
      })
      const syncWeekStats = vi.fn(async () => undefined)
      expect((await run(4, { syncWeekStats })).outcome).toBe('chopped')
      expect(syncWeekStats).not.toHaveBeenCalled()
    })
  })

  it('waits inside the stat-correction window', async () => {
    arrange()
    const early = new Date(new Date(LAST_KICKOFF).getTime() + 10 * 3600 * 1000)
    const r = await runNativeGuillotineWeek({ seasonId: 's1', currentFantasyWeek: 4 }, { now: () => early })
    expect(r).toMatchObject({ outcome: 'waiting', reason: 'stat_correction_window' })
    expect(m.runElimination).not.toHaveBeenCalled()
  })

  /*
   * 🛑 THE ENGINE REFUSED A CHOP THE DRIVER HAD CALLED DUE. Before a bye day the driver waits 12 hours, not the
   * league's 24; the engine worked the cutoff out again from the league's 24 and answered "before stat correction
   * cutoff" for 12 more hours (NBA guilly, weeks 7 and 8, December 2026). The driver's wait travels with the call.
   */
  describe('one stat-correction wait, shared with the engine', () => {
    const THIRTEEN_HOURS_AFTER = new Date(new Date(LAST_KICKOFF).getTime() + 13 * 3600 * 1000)
    const byeDayLeague = () => {
      db.redraftSeason.findFirst.mockResolvedValue({ id: 's1', leagueId: 'L1', sport: 'NBA', season: 2026, status: 'active', currentWeek: 1, totalWeeks: 17 })
      db.league.findUnique.mockResolvedValue({ userId: 'owner-1', settings: { guillotine_bye_day: { enabled: true, fromWeek: 1 } } })
    }

    it('before a bye day the engine is handed the shortened 12-hour wait, and the chop runs that morning', async () => {
      arrange()
      byeDayLeague()
      const r = await runNativeGuillotineWeek({ seasonId: 's1', currentFantasyWeek: 4 }, { now: () => THIRTEEN_HOURS_AFTER })
      expect(r).toMatchObject({ outcome: 'chopped', week: 3 })
      expect(m.runElimination.mock.calls[0]![0].correctionOverride).toEqual({ correctionWindow: 'after_stat_corrections', statCorrectionHours: 12 })
    })

    it('[control] with no bye day the league’s own 24 hours still apply: 13 hours in, it waits', async () => {
      arrange()
      const r = await runNativeGuillotineWeek({ seasonId: 's1', currentFantasyWeek: 4 }, { now: () => THIRTEEN_HOURS_AFTER })
      expect(r).toMatchObject({ outcome: 'waiting', reason: 'stat_correction_window' })
      expect(m.runElimination).not.toHaveBeenCalled()
      expect((await run()).outcome).toBe('chopped')
      expect(m.runElimination.mock.calls[0]![0].correctionOverride).toEqual({ correctionWindow: 'after_stat_corrections', statCorrectionHours: 24 })
    })

    it('an engine still inside the wait is reported as the wait, never as a refused chop', async () => {
      arrange()
      m.runElimination.mockResolvedValue({ leagueId: 'L1', weekOrPeriod: 3, choppedRosterIds: [], tiebreakStepUsed: null, reason: 'before stat correction cutoff' })
      expect(await run()).toMatchObject({ outcome: 'waiting', week: 3, reason: 'stat_correction_window' })
    })
  })

  it('never chops the same week twice', async () => {
    arrange()
    db.guillotineRosterState.findFirst.mockImplementation(async ({ where }: { where: { choppedInPeriod: unknown } }) =>
      typeof where.choppedInPeriod === 'number' ? { rosterId: 'R-b' } : { choppedInPeriod: 2 },
    )
    expect((await run()).outcome).toBe('already_chopped')
    expect(m.runElimination).not.toHaveBeenCalled()
    expect(m.savePeriodScores).not.toHaveBeenCalled()
  })

  it('refuses rather than let an unplaceable team escape the chop', async () => {
    arrange({ rosters: LEAGUE_ROSTERS.filter((r) => r.id !== 'R-c') })
    const r = await run()
    expect(r).toMatchObject({ outcome: 'refused', reason: 'roster_mapping_incomplete' })
    expect(m.runElimination).not.toHaveBeenCalled()
  })

  it('🛑 a refused chop goes to the stuck-chop watch; a chop that ran does not', async () => {
    arrange({ rosters: LEAGUE_ROSTERS.filter((r) => r.id !== 'R-c') })
    await run()
    expect(m.trackStuck).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'refused', reason: 'roster_mapping_incomplete' }), expect.anything())
    m.trackStuck.mockClear()
    arrange()
    expect((await run()).outcome).toBe('chopped')
    expect(m.trackStuck).not.toHaveBeenCalled()
    expect(m.trackThrown).not.toHaveBeenCalled()
  })

  it('🛑 a run that throws reaches the stuck-chop watch, and still throws its own error', async () => {
    arrange()
    m.finalizeRedraftWeek.mockRejectedValue(new Error('finalizer exploded'))
    m.trackThrown.mockRejectedValueOnce(new Error('the watch failed too'))
    await expect(run()).rejects.toThrow('finalizer exploded')
    expect(m.trackThrown).toHaveBeenCalledWith('s1', { now: NOW })
    expect(m.trackStuck).not.toHaveBeenCalled()
  })

  it('does no work while another run holds the week', async () => {
    arrange()
    m.acquire.mockResolvedValue({ ok: false, reason: 'Lock held (postgres)' })
    expect((await run()).outcome).toBe('locked')
    expect(m.scoreRosterForWeek).not.toHaveBeenCalled()
  })

  it('recovers completion after the final scores were saved, without needing another week', async () => {
    arrange()
    db.guillotineSeason.findUnique.mockResolvedValue({ currentScoringPeriod: 17, status: 'final_stage' })
    m.finalChampion.mockResolvedValue('rr-c')
    expect((await run()).outcome).toBe('season_complete')
    expect(m.finalizeRedraftWeek).not.toHaveBeenCalled()
    expect(m.runElimination).not.toHaveBeenCalled()
    // Crowned and archived, not merely marked complete.
    expect(m.finish).toHaveBeenCalledWith({ seasonId: 's1', guillotineSeasonId: 'g1' })
  })

  it('🛑 crowns and archives the season when the engine completes the final stage', async () => {
    arrange()
    db.guillotineSeason.findUnique.mockResolvedValue({ currentScoringPeriod: 16, status: 'final_stage' })
    m.runElimination.mockResolvedValue({ choppedRosterIds: [], reason: 'final stage complete' })
    const result = await runNativeGuillotineWeek({ seasonId: 's1', currentFantasyWeek: 18 }, { now: () => NOW })
    expect(result).toMatchObject({ outcome: 'season_complete', week: 17 })
    expect(m.finish).toHaveBeenCalledWith({ seasonId: 's1', guillotineSeasonId: 'g1' })
  })

  it('a season already complete is only finished — never chopped again', async () => {
    arrange()
    db.redraftSeason.findFirst.mockResolvedValue({
      id: 's1', leagueId: 'L1', sport: 'NFL', season: 2026, status: 'complete', currentWeek: 17, totalWeeks: 17,
    })
    const result = await runNativeGuillotineWeek({ seasonId: 's1', currentFantasyWeek: 0 }, { now: () => NOW })
    expect(result.outcome).toBe('season_complete')
    expect(m.finish).toHaveBeenCalledWith({ seasonId: 's1', guillotineSeasonId: 'g1' })
    expect(m.finalizeRedraftWeek).not.toHaveBeenCalled()
    expect(m.runElimination).not.toHaveBeenCalled()
    expect(db.redraftSeason.update).not.toHaveBeenCalled()
  })

  it('reports an archive that did not happen, so the retry is visible', async () => {
    arrange({ active: [SEASON_ROSTERS[0]!] })
    m.finish.mockResolvedValue({ championRosterId: 'rr-a', archived: false, reason: 'LEAGUE_NOT_COMPLETED' })
    expect(await run()).toMatchObject({ outcome: 'season_complete', reason: 'LEAGUE_NOT_COMPLETED' })
  })

  it('sums the cumulative total from THIS season only', async () => {
    arrange()
    await run()
    expect(db.guillotinePeriodScore.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { leagueId: 'L1', season: 2026, weekOrPeriod: { lt: 3 } },
    }))
  })

  it('moves to the next final scoring period without a new chop', async () => {
    arrange()
    db.guillotineSeason.findUnique.mockResolvedValue({ currentScoringPeriod: 3, status: 'final_stage' })
    m.runElimination.mockResolvedValue({ choppedRosterIds: [], reason: 'final stage scored' })
    const result = await runNativeGuillotineWeek({ seasonId: 's1', currentFantasyWeek: 5 }, { now: () => NOW })
    expect(result).toMatchObject({ outcome: 'final_stage_scored', week: 4 })
    expect(db.redraftRosterPlayer.updateMany).not.toHaveBeenCalled()
  })

  it('repairs an interrupted previous chop before advancing to the next week', async () => {
    arrange()
    db.guillotineSeason.findUnique.mockResolvedValue({ currentScoringPeriod: 1, status: 'active' })
    db.guillotineRosterState.findFirst.mockResolvedValue({ choppedInPeriod: 2, rosterId: 'R-b' })
    const result = await run()
    expect(result).toMatchObject({ outcome: 'chopped', week: 2, reason: 'recovered previously selected chop' })
    expect(m.scoreRosterForWeek).not.toHaveBeenCalled()
    expect(m.runElimination).toHaveBeenCalledWith(expect.objectContaining({ weekOrPeriod: 2, skipChat: true }))
  })

  it('🛑 retries a previous chop’s failed FAAB payout on every run, even a waiting one', async () => {
    arrange()
    const result = await run(3)
    expect(result.outcome).toBe('waiting')
    expect(m.retryFaab).toHaveBeenCalledWith('L1')
  })

  it('🛑 a recovered chop lists the chopped team’s released players before dropping them', async () => {
    arrange()
    db.guillotineSeason.findUnique.mockResolvedValue({ currentScoringPeriod: 1, status: 'active' })
    db.guillotineRosterState.findFirst.mockResolvedValue({ choppedInPeriod: 2, rosterId: 'R-b' })
    await run()
    expect(m.recordReleases).toHaveBeenCalledWith(expect.objectContaining({ leagueId: 'L1', guillotineSeasonId: 'g1', week: 2, redraftRosterIds: ['rr-b'] }))
    expect(m.recordReleases.mock.invocationCallOrder[0]).toBeLessThan(db.redraftRosterPlayer.updateMany.mock.invocationCallOrder[0]!)
  })

  describe('a league that drafted after week 1 (2026-10-29)', () => {
    // No chop yet, so no chopped team in the league.
    const FRESH_ROSTERS = LEAGUE_ROSTERS.filter((r) => r.id !== 'R-gone')

    it('never chops a week before its draft, and saves the week after the draft as the first chop', async () => {
      arrange({ lastChopWeek: null, rosters: FRESH_ROSTERS })
      const afterDraft = vi.fn(async () => 11)
      // Week 11 is the current week: nothing can be chopped yet — before, week 1 was chopped here.
      expect(await run(11, { firstChopWeekAfterDraft: afterDraft })).toMatchObject({ outcome: 'waiting', week: 11, reason: 'week_in_progress' })
      expect(m.finalizeRedraftWeek).not.toHaveBeenCalled()
      expect(afterDraft).toHaveBeenCalledWith({ leagueId: 'L1', sport: 'NFL', season: 2026, redraftSeasonId: 's1' })
      expect(db.guillotineLeagueConfig.updateMany).toHaveBeenCalledWith({
        where: { leagueId: 'L1', eliminationStartWeek: { lt: 11 } },
        data: { eliminationStartWeek: 11 },
      })
      // Once week 11 is over, week 11 is the first chop.
      vi.clearAllMocks()
      arrange({ lastChopWeek: null, rosters: FRESH_ROSTERS })
      expect(await run(12, { firstChopWeekAfterDraft: vi.fn(async () => 11) })).toMatchObject({ outcome: 'chopped', week: 11 })
      expect(m.finalizeRedraftWeek).toHaveBeenCalledWith({ seasonId: 's1', week: 11 })
    })

    it('a draft before week 1, or one it cannot date, keeps the configured first chop week', async () => {
      arrange({ lastChopWeek: null, rosters: FRESH_ROSTERS })
      expect(await run(4, { firstChopWeekAfterDraft: vi.fn(async () => 1) })).toMatchObject({ outcome: 'chopped', week: 1 })
      vi.clearAllMocks()
      arrange({ lastChopWeek: null, rosters: FRESH_ROSTERS })
      expect(await run(4, { firstChopWeekAfterDraft: vi.fn(async () => null) })).toMatchObject({ outcome: 'chopped', week: 1 })
      expect(db.guillotineLeagueConfig.updateMany).not.toHaveBeenCalled()
    })

    it('🛑 waits when the draft week cannot be read: a chop in week 1 of a league that drafted in week 10 cannot be taken back', async () => {
      arrange({ lastChopWeek: null, rosters: FRESH_ROSTERS })
      const failed = vi.fn(async () => { throw new Error('connection lost') })
      expect(await run(4, { firstChopWeekAfterDraft: failed })).toMatchObject({ outcome: 'waiting', week: 1, reason: 'draft_week_unknown' })
      expect(m.finalizeRedraftWeek).not.toHaveBeenCalled()
      expect(db.guillotineLeagueConfig.updateMany).not.toHaveBeenCalled()
    })

    it('is only asked before the first chop', async () => {
      arrange({ lastChopWeek: 2 })
      const afterDraft = vi.fn(async () => 11)
      await run(4, { firstChopWeekAfterDraft: afterDraft })
      expect(afterDraft).not.toHaveBeenCalled()
    })
  })

  /*
   * 2026-12-15: the saved first chop week belongs to the league, and the draft floor only ever raised it, so a league
   * set to chop from week 1 that drafted late started its NEXT season from the late week too. The raise now remembers
   * the week it replaced (lib/guillotine/firstChopWeekFloor.ts), and a later season puts it back.
   */
  describe('the draft floor belongs to one season (2026-12-15)', () => {
    const FRESH_ROSTERS = LEAGUE_ROSTERS.filter((r) => r.id !== 'R-gone')
    const config = (eliminationStartWeek: number) => ({
      eliminationStartWeek, eliminationEndWeek: 17, teamsPerChop: 1, correctionWindow: 'after_stat_corrections',
      statCorrectionHours: 24, customCutoffDayOfWeek: null, customCutoffTimeUtc: null,
    })
    // Last season (2025, season row s0): set to chop from week 1, drafted in week 6, saved as week 7.
    const LAST_SEASON = { week: 1, raisedTo: 7, redraftSeasonId: 's0', season: 2025 }
    const stored = (note: unknown) => db.league.findUnique.mockResolvedValue({ userId: 'owner-1', settings: { guillotineFirstChopFloor: note, keep: 'me' } })

    it('the raise remembers the week it replaced, in the same transaction', async () => {
      arrange({ lastChopWeek: null, rosters: FRESH_ROSTERS })
      db.league.findUnique.mockResolvedValue({ userId: 'owner-1', settings: { keep: 'me' } })
      db.guillotineLeagueConfig.updateMany.mockResolvedValueOnce({ count: 1 })
      await run(11, { firstChopWeekAfterDraft: vi.fn(async () => 11) })
      expect(db.$transaction).toHaveBeenCalledTimes(1)
      expect(db.league.update).toHaveBeenCalledWith({
        where: { id: 'L1' },
        data: { settings: { keep: 'me', guillotineFirstChopFloor: { week: 1, raisedTo: 11, redraftSeasonId: 's1', season: 2026 } } },
      })
    })

    it('a league with no config row saves no floor, so it remembers none', async () => {
      arrange({ lastChopWeek: null, rosters: FRESH_ROSTERS })
      db.guillotineLeagueConfig.updateMany.mockResolvedValueOnce({ count: 0 })
      await run(11, { firstChopWeekAfterDraft: vi.fn(async () => 11) })
      expect(db.league.update).not.toHaveBeenCalled()
    })

    it('🛑 the next season starts from the configured first chop week, not from last season’s draft', async () => {
      arrange({ lastChopWeek: null, rosters: FRESH_ROSTERS })
      m.getGuillotineConfig.mockResolvedValue(config(7))
      stored(LAST_SEASON)
      db.guillotineLeagueConfig.updateMany.mockResolvedValueOnce({ count: 1 })
      // This season the league drafted on time. Before: week 7 was still the first chop, so nothing was chopped here.
      expect(await run(4, { firstChopWeekAfterDraft: vi.fn(async () => 1) })).toMatchObject({ outcome: 'chopped', week: 1 })
      expect(db.guillotineLeagueConfig.updateMany).toHaveBeenCalledTimes(1)
      expect(db.guillotineLeagueConfig.updateMany).toHaveBeenCalledWith({ where: { leagueId: 'L1', eliminationStartWeek: 7 }, data: { eliminationStartWeek: 1 } })
      // The note is used once: it goes with the restore, and nothing else in the settings is touched.
      expect(db.league.update).toHaveBeenCalledWith({ where: { id: 'L1' }, data: { settings: { keep: 'me' } } })
    })

    it('and this season’s own late draft is then applied on top of the configured week', async () => {
      arrange({ lastChopWeek: null, rosters: FRESH_ROSTERS })
      m.getGuillotineConfig.mockResolvedValue(config(7))
      stored(LAST_SEASON)
      db.guillotineLeagueConfig.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 1 })
      expect(await run(6, { firstChopWeekAfterDraft: vi.fn(async () => 5) })).toMatchObject({ outcome: 'chopped', week: 5 })
      expect(db.guillotineLeagueConfig.updateMany).toHaveBeenNthCalledWith(1, { where: { leagueId: 'L1', eliminationStartWeek: 7 }, data: { eliminationStartWeek: 1 } })
      expect(db.guillotineLeagueConfig.updateMany).toHaveBeenNthCalledWith(2, { where: { leagueId: 'L1', eliminationStartWeek: { lt: 5 } }, data: { eliminationStartWeek: 5 } })
      // What is remembered now is the configured week 1 and THIS season's floor.
      expect(db.league.update).toHaveBeenLastCalledWith({
        where: { id: 'L1' },
        data: { settings: { keep: 'me', guillotineFirstChopFloor: { week: 1, raisedTo: 5, redraftSeasonId: 's1', season: 2026 } } },
      })
    })

    it('a first chop week the commissioner saved since is left alone, and the old note is dropped', async () => {
      arrange({ lastChopWeek: null, rosters: FRESH_ROSTERS })
      m.getGuillotineConfig.mockResolvedValue(config(3))
      stored(LAST_SEASON)
      // The row no longer holds the floor's week 7, so the restore matches nothing.
      db.guillotineLeagueConfig.updateMany.mockResolvedValueOnce({ count: 0 })
      expect(await run(4, { firstChopWeekAfterDraft: vi.fn(async () => 1) })).toMatchObject({ outcome: 'chopped', week: 3 })
      expect(db.league.update).toHaveBeenCalledWith({ where: { id: 'L1' }, data: { settings: { keep: 'me' } } })
    })

    it('the season the floor was raised for keeps it: nothing is put back (this season is unchanged)', async () => {
      arrange({ lastChopWeek: null, rosters: FRESH_ROSTERS })
      m.getGuillotineConfig.mockResolvedValue(config(7))
      stored({ ...LAST_SEASON, redraftSeasonId: 's1', season: 2026 })
      expect(await run(4, { firstChopWeekAfterDraft: vi.fn(async () => 7) })).toMatchObject({ outcome: 'waiting', week: 7 })
      expect(db.$transaction).not.toHaveBeenCalled()
      expect(db.guillotineLeagueConfig.updateMany).not.toHaveBeenCalled()
      expect(db.league.update).not.toHaveBeenCalled()
      // Once week 7 is over it is the first chop, as it was.
      vi.clearAllMocks()
      arrange({ lastChopWeek: null, rosters: FRESH_ROSTERS })
      m.getGuillotineConfig.mockResolvedValue(config(7))
      stored({ ...LAST_SEASON, redraftSeasonId: 's1', season: 2026 })
      expect(await run(8, { firstChopWeekAfterDraft: vi.fn(async () => 7) })).toMatchObject({ outcome: 'chopped', week: 7 })
      expect(db.$transaction).not.toHaveBeenCalled()
    })

    it('a season row re-made within the same year is not a new season: the floor holds', async () => {
      arrange({ lastChopWeek: null, rosters: FRESH_ROSTERS })
      m.getGuillotineConfig.mockResolvedValue(config(7))
      stored({ ...LAST_SEASON, redraftSeasonId: 's1-old', season: 2026 })
      expect(await run(4, { firstChopWeekAfterDraft: vi.fn(async () => 7) })).toMatchObject({ outcome: 'waiting', week: 7 })
      expect(db.$transaction).not.toHaveBeenCalled()
    })

    it('after the first chop nothing is put back or raised: the floor holds for the rest of the season', async () => {
      arrange({ lastChopWeek: 2 })
      stored(LAST_SEASON)
      const afterDraft = vi.fn(async () => 11)
      expect(await run(4, { firstChopWeekAfterDraft: afterDraft })).toMatchObject({ outcome: 'chopped', week: 3 })
      expect(afterDraft).not.toHaveBeenCalled()
      expect(db.$transaction).not.toHaveBeenCalled()
      expect(db.guillotineLeagueConfig.updateMany).not.toHaveBeenCalled()
    })
  })

  describe('the last week of a season (2026-10-29)', () => {
    it('a finished current week is chopped — NFL week 19 never starts, so week 18 used to wait forever', async () => {
      arrange({ lastChopWeek: 3 })
      const r = await runNativeGuillotineWeek({ seasonId: 's1', currentFantasyWeek: 4, currentWeekComplete: true }, { now: () => NOW })
      expect(r).toMatchObject({ outcome: 'chopped', week: 4 })
      expect(m.finalizeRedraftWeek).toHaveBeenCalledWith({ seasonId: 's1', week: 4 })
    })

    it('a current week still being played waits', async () => {
      arrange({ lastChopWeek: 3 })
      expect(await runNativeGuillotineWeek({ seasonId: 's1', currentFantasyWeek: 4, currentWeekComplete: false }, { now: () => NOW })).toMatchObject({
        outcome: 'waiting', week: 4, reason: 'week_in_progress',
      })
      expect(m.finalizeRedraftWeek).not.toHaveBeenCalled()
    })

    it('🛑 only the last week of the season says so while it waits: no later week will ever end it', async () => {
      arrange({ lastChopWeek: 16 })
      expect(await run(17)).toEqual(expect.objectContaining({ outcome: 'waiting', week: 17, reason: 'week_in_progress', seasonLastWeek: true }))
      expect(m.trackStuck).toHaveBeenCalledWith(expect.objectContaining({ seasonLastWeek: true }), expect.anything())
      arrange({ lastChopWeek: 3 })
      expect(await run(4)).not.toHaveProperty('seasonLastWeek')
      // The calendar has not reached it: week 16 is still being played, so 17 is simply not due.
      arrange({ lastChopWeek: 16 })
      expect(await run(16)).not.toHaveProperty('seasonLastWeek')
    })

    it('past the last chop week with teams still standing, the season is finished ranked by survival, not left hanging', async () => {
      arrange({ lastChopWeek: 17 })
      const r = await run(19)
      expect(r).toMatchObject({ outcome: 'season_complete', week: 18, reason: 'elimination_window_ended' })
      expect(m.finish).toHaveBeenCalledWith({ seasonId: 's1', guillotineSeasonId: 'g1' })
      expect(m.runElimination).not.toHaveBeenCalled()
    })
  })

  it('completes the season when one team is left', async () => {
    arrange({ active: [SEASON_ROSTERS[0]!] })
    expect((await run()).outcome).toBe('season_complete')
    expect(m.finish).toHaveBeenCalledWith({ seasonId: 's1', guillotineSeasonId: 'g1' })
    expect(m.runElimination).not.toHaveBeenCalled()
  })
})

describe('isPastCorrectionCutoff — custom cutoff', () => {
  // Cutoff: Wednesday (3) at 12:00 UTC, after a period that ended Tuesday 00:15 UTC.
  const base = {
    correctionWindow: 'custom_cutoff',
    periodEndedAt: new Date(LAST_KICKOFF),
    statCorrectionHours: null,
    customCutoffDayOfWeek: 3,
    customCutoffTimeUtc: '12:00',
  }
  it('is not past before the first cutoff after the period ended', () => {
    expect(isPastCorrectionCutoff({ ...base, now: new Date('2026-09-30T11:59:00Z') })).toBe(false)
  })
  it('is past once that cutoff arrives (it used to count from now, so it never could)', () => {
    expect(isPastCorrectionCutoff({ ...base, now: new Date('2026-09-30T12:00:00Z') })).toBe(true)
    expect(isPastCorrectionCutoff({ ...base, now: new Date('2026-10-02T12:00:00Z') })).toBe(true)
  })
})
