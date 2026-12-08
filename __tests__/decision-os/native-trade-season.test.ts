import { describe, expect, it, vi } from 'vitest'
import { resolveCategoryMatchup, type CategoryDefinition } from '@/lib/category-scoring'
import { nativeCategoryScoringContext } from '@/lib/category-scoring/nativeCategoryScoringContext'
import { buildNflRedraftPlayoffRuntimeState } from '@/lib/playoff-runtime/canonicalNflRedraftPlayoffRuntime'
import { playInFor } from '@/lib/playoff-brackets/playIn'
import { nativeForecastRounds, simulateNativeTradeSeason, tradeSeasonMatchup, type SettledSeasonGame } from '@/lib/decision-os/trade/nativeTradeSeasonSim'
import { loadNativeTradeForecast, readSettledTradeGame } from '@/lib/decision-os/trade/nativeTradeSeason'
import { simulateDailyTradeWindow } from '@/lib/decision-os/trade/dailyTradeSchedule'
import { simulateC2CDivision } from '@/lib/decision-os/trade/c2cSeasonSim'
import { splitC2CFinalScore } from '@/lib/decision-os/trade/loadC2CTradeSeason'

const sources = vi.hoisted(() => ({ season: vi.fn(), rows: vi.fn(), canonical: vi.fn(), runtime: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { redraftSeason: { findUnique: sources.season }, redraftMatchup: { findMany: sources.rows } } }))
vi.mock('@/lib/league-runtime', () => ({ resolveCanonicalLeagueRules: sources.canonical }))
vi.mock('@/lib/playoff-runtime/resolveNflRedraftPlayoffRuntime', () => ({ resolveNflRedraftPlayoffRuntime: sources.runtime }))

const stat = (key: string, direction: 'higher' | 'lower' = 'higher'): CategoryDefinition =>
  ({ id: key, label: key, direction, computation: { kind: 'sum', statKey: key } })
const cats = [stat('p'), stat('r'), stat('to', 'lower')]
const high = { p: 8, r: 12, to: 4 }
const low = { p: 2, r: 6, to: 10 }

function state(ids: string[], playoffs: Parameters<typeof buildNflRedraftPlayoffRuntimeState>[0]['rules']['playoffs']) {
  return buildNflRedraftPlayoffRuntimeState({
    leagueId: 'league', seasonId: 'season', season: 2026, week: 1,
    teams: ids.map((rosterId) => ({ rosterId })),
    rules: { playoffs: { startWeek: 5, ...playoffs }, schedule: { regularSeasonLength: 4 } },
  })
}
const pool = <T,>(...values: T[]) => values
const game = (week: number, homeRosterId: string, awayRosterId: string, home: SettledSeasonGame['home'], away: SettledSeasonGame['away']): SettledSeasonGame =>
  ({ week, homeRosterId, awayRosterId, home, away })

describe('trade simulations using the league’s season rules', () => {
  it('profiles category stat lines and recognizes lower-is-better categories and ratios', () => {
    const ratio: CategoryDefinition = { id: 'fg', label: 'Field goal %', direction: 'higher',
      computation: { kind: 'ratio', numeratorStatKey: 'fgm', denominatorStatKey: 'fga' } }
    const score = tradeSeasonMatchup([{ fgm: 1, fga: 1, to: 4 }, { fgm: 10, fga: 50, to: 2 }],
      [{ fgm: 5, fga: 10, to: 4 }, { fgm: 15, fga: 20, to: 5 }], { categories: [ratio, stat('to', 'lower')], recordMode: 'each' })
    expect(score).toEqual({ home: 1, away: 1, ties: 0 })
    const row = { week: 1, homeRosterId: 'a', awayRosterId: 'b', isMedianMatchup: false,
      homeScore: 3, awayScore: 0, status: 'final', lineupSnapshots: { categoryRecordMode: 'each',
        categoryMatchup: { ties: 0, categories: cats.map(({ id }) => ({ categoryId: id })) },
        redraftScoring: { home: { statTotals: high }, away: { statTotals: low } } } }
    expect(readSettledTradeGame(row, { categories: cats, recordMode: 'each' })).toMatchObject({ home: high, away: low })
    expect(readSettledTradeGame(row, { categories: cats, recordMode: 'most' })).toBeNull()
    expect(readSettledTradeGame({ ...row, homeScore: 2 }, { categories: cats, recordMode: 'each' })).toBeNull()
  })

  it('uses the native category settings and actual zero-score placeholders on the stored schedule', async () => {
    const settings = { scoring_mode: 'h2h_category', category_preset_id: 'nba_9cat', category_record_mode: 'each' }
    const categories = nativeCategoryScoringContext(settings, 'NBA')!.categories
    const home = { pts: 105, reb: 50, ast: 40, blk: 10, stl: 9, to: 4, fgm: 30, fga: 50, ftm: 10, fta: 12, threes: 12 }
    const away = { ...home, pts: 90, reb: 39, ast: 29, blk: 8, to: 9 }
    const actual = resolveCategoryMatchup(home, away, categories)
    const row = { homeRosterId: 'a', awayRosterId: 'b', type: 'regular', isMedianMatchup: false }
    const played = [1, 2, 3].map((week) => ({ ...row, week, status: 'final', homeScore: actual.aWins, awayScore: actual.bWins,
      lineupSnapshots: { categoryRecordMode: 'each', categoryMatchup: actual,
        redraftScoring: { home: { statTotals: home }, away: { statTotals: away } } } }))
    sources.season.mockResolvedValue({ id: 'season', currentWeek: 4, playoffStartWeek: 5, medianGame: false, status: 'active' })
    sources.canonical.mockResolvedValue({ playoffs: { teamCount: 2, startWeek: 5 } })
    sources.runtime.mockResolvedValue({ ok: true, state: state(['a', 'b'], { teamCount: 2 }) })
    sources.rows.mockResolvedValue([...played, { ...row, week: 4, status: 'scheduled', homeScore: 0, awayScore: 0, lineupSnapshots: null }])
    const project = vi.fn(async () => new Map([['a', { ast: -15 }], ['b', { ast: 15 }]]))
    const league = { id: 'league', season: 2026, sport: 'NBA', settings, playoffWeeksPerRound: 1, medianGame: false }
    const forecast = await loadNativeTradeForecast({ league, categoryMode: true, project })
    expect(project).toHaveBeenCalledWith(4, { categories, recordMode: 'each' })
    expect(forecast?.basis).toContain('Each category counts in the standings.')
    expect(forecast?.odds.get('a')).toMatchObject({ currentPlayoffPct: 100, offerPlayoffPct: 100 })
    sources.rows.mockResolvedValue(played)
    expect(await loadNativeTradeForecast({ league, categoryMode: true, project })).toBeNull()
  })

  it('distinguishes one win per category from one win per matchup at the playoff cut', () => {
    const initial = state(['a', 'b', 'c'], { teamCount: 2 })
    const closeWin = { p: 9, r: 13, to: 12 }
    const history = [game(1, 'a', 'b', closeWin, high), game(2, 'a', 'b', closeWin, high),
      game(3, 'a', 'b', low, high), game(4, 'c', 'a', high, low), game(4, 'c', 'b', high, low)]
    const samples = new Map([['a', pool(high, high, high)], ['b', pool(high, high, high)], ['c', pool(high, high, high)]])
    const args = { state: initial, history, samples, schedule: [], shift: null, rounds: nativeForecastRounds(initial, 1, null), iterations: 16 }
    expect(simulateNativeTradeSeason({ ...args, scoring: { categories: cats, recordMode: 'most' } })?.get('a')?.currentPlayoffPct).toBe(100)
    expect(simulateNativeTradeSeason({ ...args, scoring: { categories: cats, recordMode: 'each' } })?.get('a')?.currentPlayoffPct).toBe(0)
  })

  it('replays a category trade in the scheduled matchup using the same draws', () => {
    const initial = state(['a', 'b', 'c'], { teamCount: 2 })
    const samples = new Map([['a', pool(low, low, low)], ['b', pool(high, high, high)], ['c', pool(high, high, high)]])
    const result = simulateNativeTradeSeason({ state: initial, scoring: { categories: cats, recordMode: 'each' },
      history: [game(1, 'a', 'c', low, high), game(2, 'b', 'c', low, high)],
      schedule: [{ week: 4, homeRosterId: 'a', awayRosterId: 'b' }], samples, rounds: nativeForecastRounds(initial, 1, null),
      shift: { week: 4, byRoster: new Map([['a', { p: 30, r: 30, to: -10 }]]) }, iterations: 12 })
    expect(result?.get('a')).toMatchObject({ currentPlayoffPct: 0, offerPlayoffPct: 100 })
    expect(result).toEqual(simulateNativeTradeSeason({ state: initial, scoring: { categories: cats, recordMode: 'each' },
      history: [game(1, 'a', 'c', low, high), game(2, 'b', 'c', low, high)],
      schedule: [{ week: 4, homeRosterId: 'a', awayRosterId: 'b' }], samples, rounds: nativeForecastRounds(initial, 1, null),
      shift: { week: 4, byRoster: new Map([['a', { p: 30, r: 30, to: -10 }]]) }, iterations: 12 }))
  })

  it('uses points-only qualification when it is the league’s saved rule', () => {
    const history = [game(1, 'a', 'b', 51, 50), game(2, 'a', 'c', 20, 19), game(3, 'b', 'c', 100, 99)]
    const samples = new Map([['a', [50, 50, 50]], ['b', [50, 50, 50]], ['c', [50, 50, 50]]])
    const play = (seedingRules: string) => {
      const initial = state(['a', 'b', 'c'], { teamCount: 2, seedingRules })
      return simulateNativeTradeSeason({ state: initial, history, samples, schedule: [], scoring: null, shift: null,
        rounds: nativeForecastRounds(initial, 1, null), iterations: 2 })?.get('a')?.currentPlayoffPct
    }
    expect(play('standings')).toBe(100)
    expect(play('points_only')).toBe(0)
  })

  it('uses the same starters all week for a weekly lock, with daily substitutions only in daily leagues', () => {
    const games = [
      { gameId: 'one', day: '2026-11-04', startTime: null, status: 'scheduled', seasonType: 'regular' as const,
        eventName: null, replacedBy: null, homeTeam: 'BOS', awayTeam: 'ATL' },
      { gameId: 'two', day: '2026-11-05', startTime: null, status: 'scheduled', seasonType: 'regular' as const,
        eventName: null, replacedBy: null, homeTeam: 'NYK', awayTeam: 'ATL' },
    ]
    const args = { sport: 'NBA' as const, games, start: games[0]!.day, teamsByPlayer: new Map([['a', 'BOS'], ['b', 'NYK']]),
      slots: ['PG'], eligibility: { PG: ['PG'] }, players: [{ playerId: 'a', position: 'PG', projectedPoints: 22 },
        { playerId: 'b', position: 'PG', projectedPoints: 20 }] }
    expect(simulateDailyTradeWindow(args)?.points).toBe(42)
    expect(simulateDailyTradeWindow({ ...args, lockLineupForWindow: true })?.points).toBe(22)
  })

  it('uses best-of series wins and a cumulative round’s configured length', () => {
    const series = state(['a', 'b'], { teamCount: 2, seriesLengths: [3] })
    const cumulative = state(['a', 'b'], { teamCount: 2 })
    const samples = new Map([['a', [0, 30, 30]], ['b', [21, 21, 21]]])
    const args = { history: [game(1, 'a', 'b', 40, 20)], schedule: [], samples, scoring: null, shift: null, iterations: 300 }
    expect(nativeForecastRounds(series, 1, 2)).toEqual([[5, 6, 7]])
    expect(nativeForecastRounds(cumulative, 1, 3)).toEqual([[5, 6, 7]])
    const seriesTitle = simulateNativeTradeSeason({ ...args, state: series, rounds: nativeForecastRounds(series, 1, 2) })?.get('a')?.currentTitlePct
    const pointsTitle = simulateNativeTradeSeason({ ...args, state: cumulative, rounds: nativeForecastRounds(cumulative, 1, 3) })?.get('a')?.currentTitlePct
    expect(seriesTitle).toBeGreaterThan(60)
    expect(pointsTitle).toBeLessThan(50)
  })

  it('counts only teams winning their saved play-in among the playoff field', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
    const plan = playInFor(6, 1)!
    const initial = state(ids, { teamCount: plan.seeds, byePlan: plan.plan })
    const samples = new Map(ids.map((id, i) => [id, Array(3).fill(100 - i * 10)]))
    const result = simulateNativeTradeSeason({ state: initial, history: [], schedule: [], samples, scoring: null, shift: null,
      rounds: nativeForecastRounds(initial, 1, null), iterations: 12 })
    expect([...result!.values()].reduce((sum, row) => sum + row.currentPlayoffPct, 0)).toBe(600)
    expect([...result!.values()].reduce((sum, row) => sum + row.currentTitlePct!, 0)).toBe(100)
  })
})

describe('Campus and Canton season simulations', () => {
  it('reads the settled split and treats an inactive Campus calendar as zero evidence only there', () => {
    expect(splitC2CFinalScore({ total: 182, side: 'home', campusPlays: true,
      snapshot: { redraftScoring: { campus: { home: { points: 57 } } } } })).toEqual({ Campus: 57, Canton: 125 })
    expect(splitC2CFinalScore({ total: 125, side: 'home', campusPlays: false, snapshot: null })).toEqual({ Campus: 0, Canton: 125 })
    expect(splitC2CFinalScore({ total: 125, side: 'home', campusPlays: true, snapshot: null })).toBeNull()
  })

  it('uses each division’s remaining weeks and applies the trade to just its verified period', () => {
    const ids = ['a', 'b']
    const played = [2, 3, 4]
    const history = ids.flatMap((rosterId, i) => played.map((week) => ({ rosterId, week, points: 20 + i * 2 })))
    const args = { leagueId: 'league', rosterIds: ids, history, playedWeeks: played, iterations: 25 }
    const campus = simulateC2CDivision({ ...args, remainingWeeks: [5], shift: { week: 5, deltas: new Map([['a', 15]]) } })
    const canton = simulateC2CDivision({ ...args, remainingWeeks: [5, 6, 7], shift: null })
    expect(campus?.get('a')).toMatchObject({ beforePoints: 80, afterPoints: 95, beforeRank: 2, afterRank: 1 })
    expect(canton?.get('a')).toMatchObject({ beforePoints: 120, afterPoints: null, beforeRank: 2 })
    expect(simulateC2CDivision({ ...args, remainingWeeks: [6], shift: { week: 5, deltas: new Map([['a', 15]]) } })).toBeNull()
  })
})


describe('separate Campus playoff qualification', () => {
  it('uses actual opponents, the field size, and league standings points to compare the offer', () => {
    const rosterIds = ['a', 'b', 'c', 'd']
    const games = [1, 2, 3, 4].flatMap((week) => [
      { week, homeRosterId: 'a', awayRosterId: 'b', homeScore: 5, awayScore: 10, status: week === 4 ? 'scheduled' : 'final', kind: 'regular' },
      { week, homeRosterId: 'c', awayRosterId: 'd', homeScore: 3, awayScore: 1, status: week === 4 ? 'scheduled' : 'final', kind: 'regular' },
    ])
    const history = games.filter((row) => row.status === 'final').flatMap((game) => [
      { rosterId: game.homeRosterId, week: game.week, points: game.homeScore },
      { rosterId: game.awayRosterId, week: game.week, points: game.awayScore },
    ])
    const result = simulateC2CDivision({ leagueId: 'separate', rosterIds, history, playedWeeks: [1, 2, 3], remainingWeeks: [4],
      shift: { week: 4, deltas: new Map([['a', 10]]) }, competition: { games, medianGame: false, playoffTeams: 2 }, iterations: 16 })
    expect(result?.get('a')).toMatchObject({ currentPlayoffPct: 0, offerPlayoffPct: 0, beforePoints: 20, afterPoints: 30 })
    expect(result?.get('b')).toMatchObject({ currentPlayoffPct: 100, offerPlayoffPct: 100 })
    expect(result?.get('c')).toMatchObject({ currentPlayoffPct: 100, offerPlayoffPct: 100 })
  })
})
