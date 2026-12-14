// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { scoreNbaSurvivorOneGameRoster, scoreNbaSurvivorAllGamesRoster } from '@/lib/survivor/survivorNbaWeeklyScoring'
import { loadNbaSurvivorBoxes } from '@/lib/survivor/nbaSurvivorBoxes'
import { finalizeSurvivorWeek } from '@/lib/survivor/finalizeSurvivorWeek'

const db = vi.hoisted(() => ({
  league: { findUnique: vi.fn() }, roster: { findFirst: vi.fn() },
  survivorCommissionerAction: { findMany: vi.fn() }, redraftRosterPlayer: { findMany: vi.fn() },
  playerWeeklyScore: { findUnique: vi.fn() },
  playerIdentityMap: { findMany: vi.fn() }, playerGameStat: { findMany: vi.fn() },
  redraftSeason: { findFirst: vi.fn() }, redraftMatchup: { count: vi.fn() }, $queryRaw: vi.fn(),
}))
const weekGames = vi.hoisted(() => vi.fn())
vi.mock('@/lib/redraft/weekGames', () => ({ readWeekGames: weekGames }))
vi.mock('@/lib/redraft/weekLineupSlots', () => ({ loadWeekLineups: async () => new Map(), weekSlotType: () => 'PG' }))
vi.mock('@/lib/survivor/survivorForcedBench', () => ({ loadForcedBench: async () => new Set() }))
const finalize = vi.hoisted(() => vi.fn())
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/redraft/weekFinalizer', () => ({ finalizeWeekWithRefresh: finalize }))
vi.mock('@/lib/redraft/playerWeeklyScoreService', () => ({ syncPlayerWeeklyScoresForRedraftSeason: vi.fn() }))

const start = new Date('2026-11-24T00:00:00Z')
const end = new Date('2026-12-01T00:00:00Z')
const source = 'rolling_insights_live'
const athlete = { id: 'uuid', rollingInsightsId: '100', canonicalName: 'Sample Guard' }
const row = { playerId: 'uuid', gameId: 'game', team: 'DAL', opponent: 'MEM', gameDate: start,
  normalizedStatMap: { group: 'all', stats: { points: 22, assists: 4 } }, source }
const proof = { sport: 'NBA', season: 2026, identitySpace: 'canonical', periodId: 'game', source, kind: 'game',
  startTime: new Date('2026-11-25T02:00:00Z'), endTime: new Date('2026-11-25T02:00:00Z'),
  gameKeys: ['key'], teams: ['DAL', 'MEM'], participantIds: ['uuid'],
  firstFinalObservedAt: new Date('2026-11-25T06:00:00Z'), recordedAt: new Date('2026-11-26T06:00:00Z') }
async function lookup(platform = 'manual') {
  const read = await loadNbaSurvivorBoxes([{ playerId: '100', playerName: athlete.canonicalName }],
    platform, 2026, 6, start, end)
  return read?.('100', start, 'DAL', 'MEM')
}

describe('NBA game evidence', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.playerIdentityMap.findMany.mockResolvedValue([athlete])
    db.playerGameStat.findMany.mockResolvedValue([row])
    db.$queryRaw.mockResolvedValue([proof])
  })
  it('scores nested stats by canonical id and Eastern date', async () => {
    expect(await lookup()).toMatchObject({ verified: true, stats: { pts: 22, ast: 4 } })
    expect(db.playerIdentityMap.findMany.mock.calls[0][0].where).toEqual({ sport: 'NBA', rollingInsightsId: { in: ['100'] } })
    expect(db.playerGameStat.findMany.mock.calls[0][0].where.playerId).toEqual({ in: ['uuid'] })
    expect(await lookup('sleeper')).toBeUndefined()
  })
  it('prices only verified games in each weekly mode and waits for the weekly seal', async () => {
    const input = { leagueId: 'L', legacyRosterId: 'R', season: 2026, week: 6 }
    db.league.findUnique.mockResolvedValue({ sport: 'NBA', season: 2026, platform: 'manual', survivorMode: true, settings: {} })
    db.roster.findFirst.mockResolvedValue({ redraftRosterId: 'redraft', platformUserId: 'user' })
    db.redraftRosterPlayer.findMany.mockResolvedValue([{ playerId: '100', playerName: athlete.canonicalName,
      position: 'PG', team: 'DAL', addedAt: new Date('2026-10-01') }])
    db.survivorCommissionerAction.findMany.mockResolvedValue([])
    const game = { homeTeam: 'DAL', awayTeam: 'MEM', startTime: proof.startTime }
    weekGames.mockResolvedValue([game, { ...game, startTime: new Date('2026-11-27T01:00:00Z') }])
    db.playerWeeklyScore.findUnique.mockResolvedValueOnce({ isFinalized: false }).mockResolvedValue({ isFinalized: true })
    expect(await scoreNbaSurvivorOneGameRoster(input)).toEqual({ pts: 0, allFinalized: false })
    const single = await scoreNbaSurvivorOneGameRoster(input)
    expect(single.allFinalized).toBe(true)
    expect(single.pts).toBeGreaterThanOrEqual(22)
    expect(await scoreNbaSurvivorAllGamesRoster(input)).toEqual({ pts: 0, allFinalized: false })
    weekGames.mockResolvedValue([{ ...game, homeTeam: 'NYK' }])
    expect(await scoreNbaSurvivorOneGameRoster(input)).toEqual({ pts: 0, allFinalized: false })
  })

  it('refuses duplicate, unverified and contradictory identities', async () => {
    db.playerIdentityMap.findMany.mockResolvedValueOnce([athlete, { ...athlete, id: 'second' }])
    expect(await lookup()).toBeNull()
    db.playerIdentityMap.findMany.mockResolvedValueOnce([{ ...athlete, canonicalName: 'Different Guard' }])
    expect(await lookup()).toBeNull()
    db.playerGameStat.findMany.mockResolvedValueOnce([row, row])
    expect(await lookup()).toBeNull()
    db.playerGameStat.findMany.mockResolvedValueOnce([{ ...row, playerId: '100' }])
    expect(await lookup()).toBeNull()
  })
  it('does not treat missing, early or mismatched data as final', async () => {
    db.$queryRaw.mockResolvedValueOnce([{ ...proof, recordedAt: proof.firstFinalObservedAt }])
    expect(await lookup()).toMatchObject({ verified: false })
    db.$queryRaw.mockResolvedValueOnce([{ ...proof, periodId: 'wrong' }])
    expect(await lookup()).toMatchObject({ verified: false })
    db.playerGameStat.findMany.mockResolvedValue([])
    expect(await lookup()).toBeNull()
    db.$queryRaw.mockResolvedValueOnce([{ ...proof, participantIds: ['someone-else'] }])
    expect(await lookup()).toEqual({ verified: true, stats: null })
  })
})

describe('Survivor without matchups', () => {
  afterEach(() => { vi.useRealTimers() })
  const game = { currentWeek: 6, pausedSnapshot: null, activeCouncilId: null, weekScoringFinalAt: null }
  const season = { season: 2026, currentWeek: 6, league: { platform: 'manual', season: 2026, survivorGameState: game } }
  beforeEach(() => {
    vi.clearAllMocks()
    vi.setSystemTime(new Date('2026-12-10T12:00:00Z'))
    db.redraftSeason.findFirst.mockResolvedValue(season)
    db.redraftMatchup.count.mockResolvedValue(0)
    finalize.mockResolvedValue({ refusal: 'games_not_final', finalized: false })
  })
  it('sends the active week through all common finalization checks', async () => {
    expect(await finalizeSurvivorWeek('L', 'S', 8)).toBe('games_not_final')
    expect(finalize.mock.calls[0][0]).toEqual({ seasonId: 'S', week: 6, coverageFloor: 1 })
  })
  it('leaves head-to-head, paused, future and mismatched weeks alone', async () => {
    db.redraftMatchup.count.mockResolvedValueOnce(1)
    expect(await finalizeSurvivorWeek('L', 'S', 8)).toBe('matchup_sweep')
    db.redraftSeason.findFirst.mockResolvedValueOnce({ ...season, league: { ...season.league,
      survivorGameState: { ...game, pausedSnapshot: {} } } })
    expect(await finalizeSurvivorWeek('L', 'S', 8)).toBe('inactive')
    expect(await finalizeSurvivorWeek('L', 'S', 5)).toBe('week_mismatch')
    vi.setSystemTime(new Date('2026-11-25T12:00:00Z'))
    expect(await finalizeSurvivorWeek('L', 'S', 6)).toBe('week_open')
    expect(finalize).not.toHaveBeenCalled()
  })
})
