/**
 * An imported basketball, baseball or hockey league is scored by the rules of the site it came from.
 *
 * Those rules sit under the host's own key in `settings`, which the AllFantasy scoring stores never hold. Readers that
 * resolved scoring from the sport and settings alone showed AllFantasy's default points as the league's own, on the
 * player card, the comparison, the Player Finder and in Chimmy, and gave points to leagues that score categories.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { scoreImportedPoints } from '@/lib/decision-os/trade/importedPointsScoring'
import { hostProScoring, isHostCategoryLeague, isHostScoredProLeague } from '@/lib/redraft/importedProScoring'
import { resolveLeagueScoringRules } from '@/lib/redraft/leagueScoringRules'
import { buildLeagueStatScorer } from '@/lib/redraft/scoringEngine'
import { tryGetSportConfig } from '@/lib/sportConfig'

type Stats = Array<[name: string, value: number]>
const yahoo = (stats: Stats, scoring_type = 'headpoint') => ({
  yahoo_settings: {
    scoring_type,
    stat_categories: { stats: stats.map(([name], i) => ({ stat: { stat_id: i + 1, name } })) },
    stat_modifiers: { stats: stats.map(([, value], i) => ({ stat: { stat_id: i + 1, value: String(value) } })) },
  },
})
const espn = (items: Array<[statId: number, points: number]>, scoringType = 'H2H_POINTS') => ({
  espn_settings: { scoringSettings: { scoringType, scoringItems: items.map(([statId, points]) => ({ statId, points })) } },
})
const fantrax = (rules: Array<[code: string, points: number]>, type = 'HEAD_TO_HEAD_POINTS_BASED', group = 'BASKETBALL_PLAYER') => ({
  fantrax_settings: { scoringSystem: { type, scoringCategorySettings: [{ group: { code: group },
    configs: rules.map(([code, points]) => ({ scoringCategory: { code }, position: { code: 'DEFAULT' }, cumulative: true, points })) }] } },
})

const NBA_LINE = { pts: 20, reb: 10, ast: 5, stl: 2, blk: 1, to: 3, threes: 2, fgm: 8, fga: 15, ftm: 2, fta: 2, dbl_dbl: 1 }
const hoops: Stats = [['Points Scored', 1], ['Total Rebounds', 1], ['Assists', 2], ['Steals', 4], ['Blocked Shots', 4], ['Turnovers', -2]]
const OWN = 20 + 10 + 5 * 2 + 2 * 4 + 4 - 3 * 2

const score = (league: Parameters<typeof buildLeagueStatScorer>[0], line: Record<string, number>) => buildLeagueStatScorer(league)?.(line) ?? null
const byDefault = (sport: string, line: Record<string, number>) => score({ sport, settings: null }, line)

describe('a points league hosted elsewhere', () => {
  it.each([
    ['yahoo', 'NBA', yahoo(hoops), NBA_LINE, OWN],
    ['fantrax', 'NBA', fantrax([['INDIVIDUAL_POINTS', 1], ['INDIVIDUAL_REBOUNDS', 1.25], ['INDIVIDUAL_ASSISTS', 1.5]]), NBA_LINE, 20 + 12.5 + 7.5],
    ['espn', 'NBA', espn([[0, 2]]), NBA_LINE, 40],
    ['yahoo', 'MLB', yahoo([['Home Runs', 10], ['Runs', 2]]), { hr: 1, r: 2, rbi: 3, h: 2 }, 14],
    ['yahoo', 'NHL', yahoo([['Goals', 6], ['Shots on Goal', 1]]), { g: 1, a: 2, sog: 5 }, 11],
  ])('%s %s scores by its own rules', (platform, sport, settings, line, expected) => {
    const league = { sport, settings, platform }
    expect(score(league, line)).toBeCloseTo(expected, 6)
    expect(score(league, line)).not.toBeCloseTo(byDefault(sport, line)!, 6)
    // The one number every screen shows: My Team, trades and waivers score the same line this way.
    const { overrides } = hostProScoring(league, tryGetSportConfig(sport)!.scoringCategories)!
    expect(score(league, line)).toBeCloseTo(scoreImportedPoints(overrides, line), 6)
  })

  it('scores nothing the host does not score', () => {
    const rules = resolveLeagueScoringRules({ sport: 'NBA', settings: yahoo(hoops), platform: 'yahoo' })!
    expect(rules.categories.map((c) => c.key).sort()).toEqual(['ast', 'blk', 'pts', 'reb', 'stl', 'to'])
    // AllFantasy's default pays a double-double. This league does not.
    expect(score({ sport: 'NBA', settings: yahoo(hoops), platform: 'yahoo' }, { dbl_dbl: 1 })).toBe(0)
  })

  it('is case and space blind about who hosts it', () => {
    expect(score({ sport: 'nba', settings: yahoo(hoops), platform: ' Yahoo ' }, NBA_LINE)).toBeCloseTo(OWN, 6)
  })
})

describe('a league with no points total for anybody', () => {
  it.each([
    ['yahoo', yahoo(hoops, 'head')],
    ['yahoo', yahoo(hoops, 'headone')],
    ['yahoo', yahoo(hoops, 'roto')],
    ['fantrax', fantrax([['INDIVIDUAL_POINTS', 1]], 'HEAD_TO_HEAD_ROTI_SINGLE_WIN')],
    ['espn', espn([[0, 1]], 'H2H_CATEGORY')],
  ])('%s: a category or roto league has no scorer', (platform, settings) => {
    const league = { sport: 'NBA', settings, platform }
    expect(isHostCategoryLeague(league)).toBe(true)
    expect(buildLeagueStatScorer(league)).toBeNull()
  })

  it('🛑 refuses a league with a rule our box scores do not carry, rather than leave it out unsaid', () => {
    expect(buildLeagueStatScorer({ sport: 'NBA', platform: 'yahoo', settings: yahoo([...hoops, ['Technical Fouls', -3]]) })).toBeNull()
    // Read from the host, but no daily line has it.
    expect(buildLeagueStatScorer({ sport: 'NHL', platform: 'yahoo', settings: yahoo([['Goals', 3], ['Game-Winning Goals', 5]]) })).toBeNull()
    expect(buildLeagueStatScorer({ sport: 'NBA', platform: 'yahoo', settings: {} })).toBeNull()
  })
})

describe('everything else is scored as before', () => {
  it('🛑 the native engine, which names no platform, never reads a host’s rules', () => {
    expect(score({ sport: 'NBA', settings: yahoo(hoops) }, NBA_LINE)).toBe(byDefault('NBA', NBA_LINE))
  })

  it('a league played here, a football league and a sport the hosts’ rules are not read for', () => {
    for (const platform of ['manual', 'allfantasy', null, undefined]) {
      expect(score({ sport: 'NBA', settings: { scoring_settings: {} }, platform }, NBA_LINE)).toBe(byDefault('NBA', NBA_LINE))
    }
    const football = { scoring_settings: { rec: 1, rec_yd: 0.1 } }
    const line = { rec: 5, rec_yd: 50 }
    expect(score({ sport: 'NFL', settings: football, platform: 'yahoo' }, line)).toBe(score({ sport: 'NFL', settings: football }, line))
    expect([['NBA', 'yahoo'], ['MLB', 'espn'], ['NHL', 'fantrax'], ['NBA', 'sleeper'], ['NFL', 'yahoo'], ['NCAAB', 'fantrax'], ['NBA', null], [null, 'yahoo']]
      .map(([sport, platform]) => isHostScoredProLeague({ sport: sport!, platform }))).toEqual([true, true, true, false, false, false, false, false])
  })
})
