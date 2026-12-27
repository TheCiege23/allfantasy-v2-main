import { describe, expect, it, vi } from 'vitest'
import { weeklyFormat } from '@/lib/core-app/weeklyCapabilities'
import type { MatchupRow } from '@/lib/core-app/weekBoard'
import { readImportedPlayoffRules, importedTradeProjectionPeriod, expandImportedTradeSlots } from '@/lib/decision-os/trade/importedPlayoffRules'
import { loadImportedTradeForecast, pairImportedTradeGames } from '@/lib/decision-os/trade/importedTradeSeason'
import { rankNflRedraftTeamsByTiebreakers } from '@/lib/playoff-runtime/canonicalNflRedraftPlayoffRuntime'
import { SleeperLeagueMapper } from '@/lib/league-import/adapters/sleeper/SleeperLeagueMapper'

const fixtures = vi.hoisted(() => ({ history: vi.fn(), collision: vi.fn() }))
vi.mock('@/lib/core-app/weekBoard', () => ({ readWeeklyHistory: fixtures.history }))
vi.mock('@/lib/prisma', () => ({ prisma: { league: { findFirst: fixtures.collision } } }))

const ids = ['a', 'b', 'c', 'd']
const settings = { playoff_start_week: 5, playoff_teams: 2, playoff_round_type: 1, playoff_seed_type: 0, league_average_match: 0 }
const league = { id: 'af', platform: 'sleeper', platformLeagueId: 'host', sport: 'NFL', season: 2026, status: 'in_season', settings }

function week(week: number, final: boolean, pairs = [['a', 'b'], ['c', 'd']]): MatchupRow[] {
  return pairs.flatMap(([first, second], matchupId) => [first!, second!].map((rosterId, side) => ({
    leagueId: 'sleeper:host', seasonYear: 2026, week, rosterId, matchupId: matchupId + 1,
    pointsFor: final ? side === 0 ? 100 : 80 : 0, pointsAgainst: final ? side === 0 ? 80 : 100 : 0,
    finalized: final, scored: final, win: final && side === 0 ? 1 : 0,
  })))
}

describe('verified imported playoff forecasts', () => {
  it('reads Sleeper settings, including late starts and playoff championship length', () => {
    const result = readImportedPlayoffRules({ ...league, settings: { ...settings, start_week: 2, league_average_match: 1 } }, ids)
    expect(result.value).toMatchObject({ firstWeek: 2, median: true, roundLengths: [2], rules: { playoffs: {
      teamCount: 2, startWeek: 5, standingsTiebreakers: ['points_for', 'higher_points_against', 'coin_flip'],
    } } })
    expect(readImportedPlayoffRules({ ...league, settings: { playoff_start_week: 5, playoff_teams: 0 } }, ids).gaps?.[0]).toContain('no championship')
    const mapped = SleeperLeagueMapper.map({ league: { league_id: 'test', season: '2026', total_rosters: 4, name: 'Sample', sport: 'nfl', settings: {
      playoff_round_type: 1, playoff_seed_type: 0, divisions: 2,
    } } })
    expect(mapped).toMatchObject({ playoff_round_type: 1, playoff_seed_type: 0, division_count: 2 })
  })

  it('keeps ESPN source matchup boundaries and the saved playoff seeding order', () => {
    const settings = { espn_settings: { scheduleSettings: { matchupPeriodCount: 3, playoffTeamCount: 4,
      playoffSeedingRule: 'H2H_RECORD', playoffReseeding: false, playoffMatchupTieRule: 'HIGHER_SEED',
      matchupPeriods: { 1: [1], 2: [2], 3: [3], 4: [4, 5], 5: [6, 7] } },
      scoringSettings: { scoringType: 'H2H_POINTS' } } }
    const espn = { ...league, platform: 'espn', settings }
    const result = readImportedPlayoffRules(espn, ids)
    expect(result.value?.roundLengths).toEqual([2, 2])
    expect(result.value?.rules.playoffs.standingsTiebreakers?.slice(0, 2)).toEqual(['head_to_head_balanced', 'points_for'])
    expect(importedTradeProjectionPeriod(espn, 3)).toBe(true)
    expect(importedTradeProjectionPeriod(espn, 4)).toBe(false)
  })

  it('preserves custom ESPN qualification while accepting confirmed missing bracket rules', () => {
    const scheduleSettings = { matchupPeriodCount: 3, playoffTeamCount: 4, playoffSeedingRule: 'H2H_RECORD',
      matchupPeriods: { 1: [1], 2: [2], 3: [3], 4: [4], 5: [5, 6] } }
    const scoringSettings = { scoringType: 'H2H_POINTS', playoffMatchupTieRule: 'NONE' }
    const espn = { ...league, platform: 'espn', sport: 'NHL', settings: { espn_settings: { isPublic: true, isCustomizable: true,
      scheduleSettings, scoringSettings } } }
    const confirmation = { reseed: false, tiebreaker: 'higher_seed' } as const
    expect(readImportedPlayoffRules(espn, ids).value?.titleTie).toBeNull()
    expect(readImportedPlayoffRules(espn, ids, null, confirmation).value).toMatchObject({
      usesConfirmedEspnRules: true, titleTie: 'higher_seed', roundLengths: [1, 2], reseed: false,
    })
    const conflicting = { ...espn, settings: { espn_settings: { scoringSettings, scheduleSettings: { ...scheduleSettings, playoffReseed: true } } } }
    expect(readImportedPlayoffRules(conflicting, ids, null, confirmation).value?.roundLengths).toBeNull()
    const standard = { ...espn, settings: { espn_settings: { ...conflicting.settings.espn_settings, isPublic: true, isCustomizable: false } } }
    expect(readImportedPlayoffRules(standard, ids).value?.titleTie).toBe('higher_seed')
  })

  it('restarts ESPN head-to-head for each seed and skips unbalanced series', () => {
    const teams = [
      { rosterId: 'a', wins: 5, losses: 5, pointsFor: 970 },
      { rosterId: 'b', wins: 5, losses: 5, pointsFor: 980 },
      { rosterId: 'c', wins: 5, losses: 5, pointsFor: 990 },
      { rosterId: 'd', wins: 5, losses: 5, pointsFor: 960 },
    ]
    const games = [['a', 'b'], ['a', 'c'], ['a', 'd'], ['b', 'c'], ['c', 'd'], ['d', 'b']]
      .map(([homeRosterId, awayRosterId]) => ({ homeRosterId, awayRosterId, homeScore: 1, awayScore: 0, type: 'regular', status: 'final', week: 1 }))
    const rank = (regularSeasonMatchups: typeof games) => rankNflRedraftTeamsByTiebreakers({
      teams, tiebreakers: ['head_to_head_balanced', 'points_for'], regularSeasonMatchups, regularSeasonEndWeek: 10, coinSeed: 'test',
    })
    expect(rank(games)).toEqual(['a', 'c', 'd', 'b'])
    expect(rank(games.slice(0, -1))[0]).toBe('c')
  })

  it('keeps Yahoo qualification when bracket fields are missing and identifies the host’s format', () => {
    const yahoo = { ...league, platform: 'yahoo', settings: { yahoo_settings: [
      { scoring_type: 'headpoint' }, { uses_playoff: 1, num_playoff_teams: 2, playoff_start_week: 5, start_week: 2 },
    ] } }
    expect(readImportedPlayoffRules(yahoo, ids).value).toMatchObject({ firstWeek: 2, roundLengths: null,
      rules: { playoffs: { standingsTiebreakers: ['points_for', 'recent_scores'] } } })
    expect(readImportedPlayoffRules({ ...yahoo, sport: 'MLB' }, ids).value?.rules.playoffs.standingsTiebreakers)
      .toEqual(['points_for', 'recent_results'])
    expect(readImportedPlayoffRules({ ...yahoo, sport: 'NHL' }, ids).value?.rules.playoffs.standingsTiebreakers)
      .toEqual(['more_wins', 'points_for', 'recent_results'])
    expect(weeklyFormat({ settings: { yahoo_settings: { scoring_type: 'headone' } } })).toBe('categories')
    // Yahoo football stores 'head' for its points leagues, so it is ranked by the same rules as 'headpoint'.
    const football = { ...yahoo, settings: { yahoo_settings: [{ scoring_type: 'head' }, yahoo.settings.yahoo_settings[1]] } }
    expect(readImportedPlayoffRules(football, ids).value?.rules.playoffs.standingsTiebreakers).toEqual(['points_for', 'recent_scores'])
    expect(weeklyFormat({ settings: { espn_settings: { scoringSettings: { scoringType: 'ROTO' } } } })).toBe('roto')
    expect(weeklyFormat({ settings: { fantrax_settings: { scoringSystem: { type: 'HEAD_TO_HEAD_ROTI_MULTI_WIN' } } } })).toBe('categories')
    expect(expandImportedTradeSlots({ roster_positions: ['QB:1', 'RB:2', 'SUPER_FLEX', 'D/ST:1', 'BN:2'] }, []))
      .toEqual(['QB', 'RB', 'RB', 'SUPER_FLEX', 'D/ST', 'BN', 'BN'])
    expect(expandImportedTradeSlots({ roster_positions: ['QB:0'] }, [])).toEqual([])
  })

  it('reports specific gaps for unsupported or incomplete Fantrax, ESPN, MFL and Fleaflicker rules', () => {
    const fantrax = { fantrax_settings: { playoffs: { numPlayoffTeams: 2, firstPlayoffPeriod: 5 },
      scoringSystem: { type: 'HEAD_TO_HEAD_POINTS_BASED' } } }
    expect(readImportedPlayoffRules({ ...league, platform: 'fantrax', settings: fantrax }, ids).gaps)
      .toEqual(['The import is missing Fantrax’s qualification or seeding tiebreakers.'])
    expect(readImportedPlayoffRules({ ...league, platform: 'espn', settings: { espn_settings: { scoringSettings: {
      scoringType: 'H2H_CATEGORY',
    } } } }, ids).gaps).toContain('The import is missing ESPN’s qualification or seeding tiebreakers.')
    for (const platform of ['mfl', 'fleaflicker']) {
      const result = readImportedPlayoffRules({ ...league, platform, settings: {} }, ids)
      expect(result.gaps?.join(' ')).toMatch(/playoff field size.*regular season.*seeding tiebreakers/)
    }
  })

  it('requires the whole paired schedule and refuses unsettled scores as training data', () => {
    const rows = [...week(1, true), ...week(2, false)]
    expect(pairImportedTradeGames(rows, ids, 1, 2)).toMatchObject({ settled: expect.any(Array), schedule: expect.any(Array) })
    expect(pairImportedTradeGames(rows.slice(1), ids, 1, 2)).toBeNull()
    expect(pairImportedTradeGames([...rows, rows[0]!], ids, 1, 2)).toBeNull()
    expect(pairImportedTradeGames(rows.map((row) => row.week === 2 && row.rosterId === 'a' ? { ...row, pointsFor: 40 } : row), ids, 1, 2)
      ?.unsettledWithScores.has(2)).toBe(true)
  })

  it('keeps points odds during a live matchup and models the next three unplayed periods', async () => {
    const host = { ...league, sport: 'NBA', platform: 'yahoo', settings: { yahoo_settings: {
      scoring_type: 'headpoint', uses_playoff: 1, num_playoff_teams: 2, playoff_start_week: 8, playoff_end_week: 8,
      uses_playoff_reseeding: 0, playoff_tiebreaker: 'higher_seed',
    } } }
    const rows = [1, 2, 3, 4, 5, 6, 7].flatMap((index) => week(index, index < 4).map((row) => ({
      ...row, leagueId: 'yahoo:host', ...(index === 4 ? { scored: true, pointsFor: 20 } : {}),
    })))
    fixtures.collision.mockResolvedValue(null)
    fixtures.history.mockResolvedValue({ rows, periodsByLeague: new Map([['yahoo:host', { season: 2026, week: 4 }]]) })
    const teams = ids.map((externalId) => ({ externalId, teamName: externalId, wins: ['a', 'c'].includes(externalId) ? 3 : 0,
      losses: ['a', 'c'].includes(externalId) ? 0 : 3, ties: 0 }))
    const project = vi.fn().mockResolvedValue({ deltas: new Map([['a', 25], ['b', -25]]) })
    const result = await loadImportedTradeForecast({ league: host, userId: 'u', teams, project })
    expect(project.mock.calls.map(([period]) => period)).toEqual([5, 6, 7])
    expect(result.odds?.get('a')).toMatchObject({ currentPlayoffPct: 100, offerPlayoffPct: 100,
      currentTitlePct: expect.any(Number), offerTitlePct: expect.any(Number) })
    expect(result.gaps.join(' ')).toContain('estimates from settled scores')
  })

  it('uses a Fantrax result credited in the standings before the lineup period closes', async () => {
    const host = { ...league, platform: 'fantrax', sport: 'NBA', settings: { fantrax_settings: {
      playoffs: { used: true, firstPlayoffPeriod: 6, numPlayoffTeams: 2 },
      scoringSystem: { type: 'HEAD_TO_HEAD_POINTS_BASED' },
      categoryRulesSummary: { standings: ['points_for'], bracket: { roundLengths: [1], reseed: false }, higherSeedWins: true },
    } } }
    const rows = [1, 2, 3, 4, 5].flatMap((index) => week(index, index <= 4).map((row) => ({
      ...row, leagueId: 'fantrax:host', ...(index === 4 ? { finalized: false } : {}),
    })))
    fixtures.collision.mockResolvedValue(null)
    fixtures.history.mockResolvedValue({ rows, periodsByLeague: new Map([['fantrax:host', { season: 2026, week: 4 }]]) })
    const teams = ids.map((externalId) => ({ externalId, teamName: externalId, wins: ['a', 'c'].includes(externalId) ? 4 : 0,
      losses: ['a', 'c'].includes(externalId) ? 0 : 4, ties: 0, pointsFor: ['a', 'c'].includes(externalId) ? 400 : 320 }))
    const project = vi.fn().mockResolvedValue({ deltas: new Map([['a', 25], ['b', -25]]) })
    expect((await loadImportedTradeForecast({ league: host, teams, userId: 'u', project })).odds?.get('a')?.currentPlayoffPct).toBe(100)
    const changed = teams.map((team) => team.externalId === 'a' ? { ...team, pointsFor: 399 } : team)
    expect((await loadImportedTradeForecast({ league: host, teams: changed, userId: 'u', project })).gaps[0]).toContain('disagree')
  })

  it('uses saved settled scores and the actual schedule, and shows baseline when offer data is missing', async () => {
    const rows = [...week(1, true), ...week(2, true), ...week(3, true), ...week(4, false, [['a', 'c'], ['b', 'd']])]
    fixtures.collision.mockResolvedValue(null)
    fixtures.history.mockResolvedValue({ rows, periodsByLeague: new Map([['sleeper:host', { season: 2026, week: 4 }]]) })
    const teams = ids.map((externalId) => ({ externalId, teamName: externalId, wins: ['a', 'c'].includes(externalId) ? 3 : 0,
      losses: ['a', 'c'].includes(externalId) ? 0 : 3, ties: 0 }))
    const project = vi.fn().mockResolvedValue({ gap: 'Starting slots missing.' })
    const result = await loadImportedTradeForecast({ league, userId: 'u', teams, project })
    expect(result.gaps).toEqual(['Starting slots missing.'])
    expect(result.odds?.get('a')).toMatchObject({ currentPlayoffPct: 100, offerPlayoffPct: null, currentTitlePct: expect.any(Number) })
    project.mockResolvedValue({ deltas: new Map([['a', 15], ['c', -15]]) })
    const shifted = await loadImportedTradeForecast({ league, userId: 'u', teams, project })
    expect(shifted.odds?.get('a')?.offerPlayoffPct).toBe(100)
    expect(shifted.gaps).toEqual([])
    expect((await loadImportedTradeForecast({ league, userId: 'u', teams: teams.map((t) => ({ ...t, ties: 1 })), project })).gaps[0])
      .toContain('schedule and standings disagree')
  })
})
