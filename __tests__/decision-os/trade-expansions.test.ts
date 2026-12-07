import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ScheduleGame } from '@/lib/sports-data/riScheduleCache'
import type { SimInput } from '@/lib/core-app/outlookSim'
import { parseMlbProbablePitchers, parseNhlBoxscoreStarts, parseSportsDataGoalies, startsForFixture } from '@/lib/decision-os/trade/liveTradeStarts'
import { fetchTradeStarts } from '@/lib/sports-data/tradeStartsSync'
import { fetchFantasyProsRankings } from '@/lib/sports-data/fantasyProsRankingsSync'
import { matchFantasyProsRank, parseFantasyProsRankings } from '@/lib/decision-os/trade/fantasyProsMarket'
import { simulateDailyTradeWindow } from '@/lib/decision-os/trade/dailyTradeSchedule'
import { loadTradeChopScenario, simulateChopChange } from '@/lib/decision-os/trade/tradeChopScenario'
import { loadCollegeFootballTradeWeek } from '@/lib/decision-os/trade/collegeTradeWeek'
import { estimateTradePlayoffChange } from '@/lib/decision-os/trade/tradeSeasonOutlook'
import { tradeAdviceFor, type TradeAdviceTeam } from '@/lib/decision-os/trade/tradeAdvice'

const sources = vi.hoisted(() => ({
  identities: vi.fn(), collegeSchedule: vi.fn(), guillotineConfig: vi.fn(), guillotineSeason: vi.fn(), chopHistory: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: { playerIdentityMap: { findMany: sources.identities },
  guillotineSeason: { findFirst: sources.guillotineSeason }, guillotinePeriodScore: { findMany: sources.chopHistory } } }))
vi.mock('@/lib/redraft/weekGames', () => ({ readWeekGames: sources.collegeSchedule }))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ getGuillotineConfig: sources.guillotineConfig }))
afterEach(() => vi.unstubAllEnvs())

const day = '2026-06-10'
const fixture = (gameId: string, homeTeam: string, awayTeam: string, startTime: string): ScheduleGame => ({
  gameId, homeTeam, awayTeam, startTime, day, status: 'scheduled', seasonType: 'regular', eventName: null, replacedBy: null,
})

describe('reported starting pitchers and goalies', () => {
  it('assigns MLB probable starters to the correct doubleheader game and excludes cancelled games', () => {
    const games = [fixture('first', 'NYY', 'BOS', day + 'T17:10:00Z'), fixture('second', 'NYY', 'BOS', day + 'T23:05:00Z')]
    const game = (gamePk: number, gameDate: string | null, fullName: string, detailedState = 'Scheduled') => ({
      gamePk, gameDate, officialDate: day, gameType: 'R', status: { detailedState },
      teams: { home: { team: { abbreviation: 'NYY' }, probablePitcher: { id: gamePk, fullName } },
        away: { team: { abbreviation: 'BOS' } } },
    })
    const reports = parseMlbProbablePitchers({ dates: [{ games: [
      game(12, games[0]!.startTime, 'First Pitcher'), game(34, games[1]!.startTime, 'Second Pitcher'),
      game(56, games[1]!.startTime, 'Cancelled Pitcher', 'Postponed'),
    ] }] })
    expect(reports).toHaveLength(2)
    expect(startsForFixture('MLB', games[1]!, games, reports))
      .toMatchObject([{ name: 'Second Pitcher', status: 'probable' }])
    expect(startsForFixture('MLB', { ...games[1]!, startTime: null }, games, reports)).toEqual([])
  })

  it('replaces an earlier MLB probable assignment with the documented starter from the live box score', async () => {
    const game = { officialDate: day, gamePk: 12, gameDate: day + 'T17:10:00Z', gameType: 'R',
      status: { detailedState: 'In Progress', abstractGameState: 'Live' },
      teams: { home: { team: { abbreviation: 'NYY' }, probablePitcher: { id: 456, fullName: 'Probable Pitcher' } },
        away: { team: { abbreviation: 'BOS' } } } }
    const players = { ID123: { person: { id: 123, fullName: 'Actual Pitcher' }, stats: { pitching: { gamesStarted: 1 } } },
      ID456: { person: { id: 456, fullName: 'Probable Pitcher' }, stats: { pitching: { gamesStarted: 0 } } } }
    const fetcher = vi.fn(async (url: string | URL) => Response.json(String(url).endsWith('/boxscore')
      ? { teams: { home: { team: { abbreviation: 'NYY' }, pitchers: [123, 456], players } } }
      : { dates: [{ games: [game] }] }))
    const starts = await fetchTradeStarts('MLB', day, day, day, fetcher as typeof fetch)
    expect(starts).toMatchObject([{ name: 'Actual Pitcher', status: 'confirmed', source: 'MLB' }])
  })

  it('keeps published projections apart from provider confirmations and verified box-score starters', () => {
    const report = { GameID: 12, SeasonType: 1, Day: day, HomeTeam: 'BOS', AwayTeam: 'NYR',
      HomeGoaltender: { PlayerID: 123, FirstName: 'Home', LastName: 'Starter', Team: 'BOS', Confirmed: false },
      AwayGoaltender: { PlayerID: 234, FirstName: 'Away', LastName: 'Starter', Team: 'NYR', Confirmed: true } }
    expect(parseSportsDataGoalies([report], day)).toMatchObject([
      { status: 'projected', source: 'SportsDataIO' }, { status: 'confirmed', source: 'SportsDataIO' },
    ])
    const home = { abbrev: 'BOS' }, away = { abbrev: 'NYR' }
    const payload = { id: 12, gameType: 2, gameDate: day, gameState: 'LIVE', homeTeam: home, awayTeam: away,
      playerByGameStats: { homeTeam: { goalies: [{ playerId: 123, starter: true, name: { default: 'H. Starter' } },
        { playerId: 124, starter: false, firstName: { default: 'Backup' }, lastName: { default: 'Goalie' } }] } } }
    expect(parseNhlBoxscoreStarts(payload, '12', day)).toEqual([])
    const names = new Map([['123', 'Home Starter']])
    expect(parseNhlBoxscoreStarts(payload, '12', day, names)).toMatchObject([{ name: 'Home Starter', status: 'confirmed', source: 'NHL' }])
    expect(parseNhlBoxscoreStarts({ ...payload, gameState: 'PRE' }, '12', day, names)).toEqual([])
  })

  it('reallocates an NHL start across rostered goalies but keeps estimates for unnamed or ambiguous ones', () => {
    const starter = { playerId: 'first', name: 'Jamie Starter', position: 'G', projectedPoints: 8, appearanceShare: 0.5 }
    const other = { playerId: 'second', name: 'Taylor Backup', position: 'G', projectedPoints: 5, appearanceShare: 0.5 }
    const game = fixture('first-game', 'BOS', 'NYR', day + 'T23:00:00Z')
    const args = { sport: 'NHL' as const, games: [game], start: day,
      teamsByPlayer: new Map([['first', 'BOS'], ['second', 'BOS'], ['duplicate', 'BOS']]),
      players: [starter, other], slots: ['G'], eligibility: { G: ['G'] },
      starts: [{ name: 'Taylor Backup', team: 'BOS', opponent: 'NYR', day, gameId: 'nhl-1', startTime: null,
        status: 'confirmed' as const, source: 'SportsDataIO' as const }] }
    expect(simulateDailyTradeWindow(args)).toMatchObject({ points: 10, goalieAppearances: 1 })
    expect(simulateDailyTradeWindow({ ...args, pointsQualification: { stat: 'goalieAppearances', count: 2 } }))
      .toMatchObject({ points: 0, goalieAppearances: 1, meetsPointsMinimum: false })
    expect(simulateDailyTradeWindow({ ...args, knownPlayers: [starter, other, { ...other, playerId: 'duplicate' }] }))
      .toMatchObject({ points: 8, goalieAppearances: 0.5 })
    expect(simulateDailyTradeWindow({ ...args, asOf: new Date(day + 'T23:05:00Z') })).toBeNull()
  })

  it.each([
    ['MLB', 'NYY', 'BOS', 'OF'], ['NHL', 'BOS', 'NYR', 'C'], ['NBA', 'BOS', 'NYK', 'PG'],
    ['NCAAB', 'Duke University', 'University of North Carolina', 'G'],
    ['SOCCER', 'Arsenal', 'Chelsea', 'F'],
  ] as const)('projects a %s daily lineup over an eligible fixture', (sport, home, away, position) => {
    const game = { ...fixture('one', home, away, day + 'T23:00:00Z'), competition: 'EPL' }
    expect(simulateDailyTradeWindow({ sport, games: [game], start: day, players: [{ playerId: 'p', position, projectedPoints: 4 }],
      teamsByPlayer: new Map([['p', sport === 'NCAAB' ? 'duke university' : sport === 'SOCCER' ? 'ARS' : home]]),
      slots: [position], eligibility: { [position]: [position] } })).toMatchObject({ points: 4, starterGames: 1 })
  })
})

describe('soccer competition scope', () => {
  it('uses verified La Liga and Serie A clubs while honoring a league’s configured competition', () => {
    const laliga = { ...fixture('spain', 'Real Madrid', 'Getafe CF', day + 'T17:30:00Z'), competition: 'LALIGA' }
    const seriea = { ...fixture('italy', 'Inter Milan', 'AS Roma', day + 'T19:00:00Z'), competition: 'SERIEA' }
    const args = { sport: 'SOCCER' as const, games: [laliga, seriea], start: day,
      teamsByPlayer: new Map([['one', 'real madrid'], ['two', 'inter milan']]), slots: ['F'], eligibility: { F: ['F'] } }
    const first = { playerId: 'one', position: 'F', projectedPoints: 4 }
    const second = { playerId: 'two', position: 'F', projectedPoints: 5 }
    expect(simulateDailyTradeWindow({ ...args, players: [first, second] })).toMatchObject({ points: 5 })
    expect(simulateDailyTradeWindow({ ...args, players: [first], soccerLeague: 'LALIGA' })).toMatchObject({ points: 4 })
    expect(simulateDailyTradeWindow({ ...args, players: [first], soccerLeague: 'SERIEA' })).toBeNull()
  })
})

describe('FantasyPros trade market evidence', () => {
  const players = [{ player_name: 'Sam Player', player_team_id: 'BOS', player_position_id: 'C', rank_adp: 18.5, rank_ecr: 15 },
    { player_name: 'Sam Player', player_team_id: 'NYR', player_position_id: 'C', rank_adp: 0, rank_ecr: 110 },
    { player_name: 'No rankings', rank_adp: -1, rank_ecr: null }]
  const payload = { sport: 'NHL', season: 2026, players }

  it('validates season, sport, ranks and ambiguous identities', () => {
    expect(parseFantasyProsRankings(payload, 'MLB', 2026)).toBeNull()
    expect(parseFantasyProsRankings(payload, 'NHL', 2027)).toBeNull()
    const rows = parseFantasyProsRankings(payload, 'NHL', 2026)!
    expect(rows).toHaveLength(2)
    expect(matchFantasyProsRank(rows, { name: 'Sam Player' })).toBeNull()
    expect(matchFantasyProsRank(rows, { name: 'Sam Player', team: 'BOS', position: 'C' })).toMatchObject({ adp: 18.5, consensus: 15 })
  })

  it('makes no paid feed request without the approved configuration and never requests unsupported sports', async () => {
    const fetcher = vi.fn(async () => Response.json(payload))
    vi.stubEnv('FANTASYPROS_API_KEY', 'fixture-key')
    vi.stubEnv('FANTASYPROS_COMMERCIAL_LICENSE', 'false')
    expect(await fetchFantasyProsRankings('NHL', 2026, fetcher as typeof fetch)).toEqual({ status: 'not_configured' })
    vi.stubEnv('FANTASYPROS_COMMERCIAL_LICENSE', 'true')
    expect(await fetchFantasyProsRankings('SOCCER', 2026, fetcher as typeof fetch)).toEqual({ status: 'unsupported' })
    expect(await fetchFantasyProsRankings('NCAAB', 2026, fetcher as typeof fetch)).toEqual({ status: 'unsupported' })
    expect(fetcher).not.toHaveBeenCalled()
    expect(await fetchFantasyProsRankings('NHL', 2026, fetcher as typeof fetch)).toMatchObject({ status: 'available' })
    expect(fetcher).toHaveBeenCalledWith(expect.objectContaining({ hostname: 'api.fantasypros.com', pathname: '/public/v2/json/nhl/2026/rankings', search: '?rankstats=true' }),
      expect.objectContaining({ headers: expect.objectContaining({ 'x-api-key': 'fixture-key' }) }))
  })
})

describe('season and contract decision evidence', () => {
  it('projects NCAAF only when the saved period and both college affiliations can be matched', async () => {
    const now = new Date('2026-09-08T15:00:00Z')
    sources.collegeSchedule.mockResolvedValue([{ seasonType: 'regular', startTime: new Date('2026-09-12T16:00:00Z'),
      homeTeam: 'Duke University', awayTeam: 'North Carolina State University' }])
    sources.identities.mockResolvedValue([{ rollingInsightsId: 'a', currentTeam: 'Duke University' },
      { rollingInsightsId: 'b', currentTeam: 'North Carolina State University' }])
    const a = { playerId: 'a', position: 'RB', projectedPoints: 8 }
    const b = { playerId: 'b', position: 'RB', projectedPoints: 10 }
    const args = { league: { sport: 'NCAAF', season: 2026, platform: 'native' }, week: 3,
      groups: [{ before: [a], after: [b] }, { before: [b], after: [a] }], slots: ['RB'], eligibility: { RB: ['RB'] }, now }
    expect(await loadCollegeFootballTradeWeek(args)).toEqual([{ before: 8, after: 10 }, { before: 10, after: 8 }])
    expect(await loadCollegeFootballTradeWeek({ ...args, now: new Date('2026-09-12T17:00:00Z') })).toBeNull()
  })

  it('honors a two-week Guillotine period and applies immunity before simulating the cut', async () => {
    sources.guillotineConfig.mockResolvedValue({ eliminationStartWeek: 1, eliminationEndWeek: 10, teamsPerChop: 1 })
    sources.guillotineSeason.mockResolvedValue({ currentScoringPeriod: 6, currentTeamsActive: 3, isInFinalStage: false, status: 'active' })
    const ids = ['a', 'b', 'c']
    sources.chopHistory.mockResolvedValue(ids.flatMap((rosterId, index) => [90, 95, 110].map((points, round) =>
      ({ rosterId, weekOrPeriod: (round + 1) * 2, periodPoints: points - index * 10 }))))
    const project = vi.fn(async () => new Map([['a', { before: 90, after: 90 }],
      ['b', { before: 100, after: 125 }], ['c', { before: 120, after: 95 }]]))
    const league = { id: 'league', season: 2026, settings: { guillotine_period_weeks: 2, guillotine_advanced: { immunity: 'top_scorer' } } }
    const results = await loadTradeChopScenario({ league, activeIds: ids, project })
    expect(project).toHaveBeenCalledWith([7, 8])
    expect(results?.get('a')).toMatchObject({ week: 8, protected: true, afterChopPct: 0 })
    expect(results?.get('b')?.afterChopPct).toBeLessThan(results!.get('b')!.beforeChopPct!)
    expect(await loadTradeChopScenario({ league: { ...league, settings: { ...league.settings, guillotine_advanced: { overrides: { 8: 0 } } } },
      activeIds: ids, project })).toBeNull()
  })

  it('runs the same Guillotine draws for both offers and requires at least three prior scores per team', () => {
    const scores = new Map([['a', { before: 75, after: 130 }], ['b', { before: 100, after: 100 }], ['c', { before: 120, after: 120 }]])
    const history = [...scores.keys()].flatMap((rosterId) => [90, 100, 110].map((periodPoints, week) =>
      ({ rosterId, weekOrPeriod: week + 1, periodPoints })))
    expect(simulateChopChange(scores, history.slice(0, -1), 1, 'league')).toBeNull()
    const result = simulateChopChange(scores, history, 1, 'league')
    expect(result?.get('a')?.before).toBeGreaterThan(80)
    expect(result?.get('a')?.after).toBeLessThan(10)
    expect(simulateChopChange(scores, history, 1, 'league')).toEqual(result)
  })

  it('can apply a trade after the first unplayed round without dropping that round from the forecast', () => {
    const ids = ['a', 'b', 'c', 'd']
    const sim: SimInput = {
      teams: ids.map((rosterId) => ({ rosterId, wins: 5, losses: 5, pointsFor: 1000, profile: { mu: 100, sigma: 10, n: 10 } })),
      remaining: [{ a: 'a', b: 'b', week: 11 }, { a: 'c', b: 'd', week: 11 }, { a: 'a', b: 'c', week: 12 }, { a: 'b', b: 'd', week: 12 }],
      playoffTeams: 2, byeTeams: 0,
    }
    const changes = [{ rosterId: 'a', points: 60 }, { rosterId: 'c', points: -60 }]
    const result = estimateTradePlayoffChange(sim, 51, 11, 12, changes, 12)?.get('a')
    expect(result?.offerPlayoffPct).toBeGreaterThan(result!.currentPlayoffPct)
    expect(result?.offerTitlePct).toBeGreaterThan(result!.currentTitlePct)
    expect(estimateTradePlayoffChange({ ...sim, remaining: sim.remaining.slice(2) }, 51, 11, 12, changes, 12)).toBeNull()
  })

  it('can favor an equally productive roster at a lower cap hit, while honoring a cap or floor violation', () => {
    const you: TradeAdviceTeam = { name: 'You', season: null, futureAssets: 0, rosterGap: null,
      lineup: { before: 40, after: 40, delta: 0, unit: 'fantasy points per game', period: 'League projections', starts: [], leaves: [] } }
    const contracts = { legal: true, players: [{ name: 'New player', side: 'get' as const, salary: 15, expires: 2028, annualBidGap: 10 },
      { name: 'Old player', side: 'give' as const, salary: 25, expires: 2028, annualBidGap: 0 }],
      years: [{ year: 2026, yourBefore: 100, yourAfter: 90, yourLimit: 120, yourLegal: true, theirBefore: 85, theirAfter: 95, theirLimit: 120, theirLegal: true }] }
    const grade = { graded: true, percentDiff: 1 } as Parameters<typeof tradeAdviceFor>[0]['grade']
    const advice = tradeAdviceFor({ grade, you, partner: null, canBuild: true, contracts })
    expect(advice.action).toBe('accept')
    expect(advice.reasons.join(' ')).toContain('adds $10 in annual contract surplus')
    const ungraded = { graded: false as const, reason: 'A standard trade grade needs more data.', basis: null }
    expect(tradeAdviceFor({ grade: ungraded, you, partner: null, canBuild: true, contracts, contractPlayersOnly: true }).action).toBe('accept')
    expect(tradeAdviceFor({ grade: ungraded, you, partner: null, canBuild: true, contracts }).action).toBe('review')
    expect(tradeAdviceFor({ grade, you, partner: null, canBuild: true, contracts: { ...contracts, legal: false },
      blockers: ['This offer fails the configured cap or salary floor.'] }).action).toBe('review')
  })
})
