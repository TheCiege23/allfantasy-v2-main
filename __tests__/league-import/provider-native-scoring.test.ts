// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { importedNflScoring } from '@/lib/league-creation/canonical/importedNflScoring'
import { importedNflSettings } from '@/lib/league-creation/canonical/importedScoringSettings'
import { resolveLeagueScoringRules } from '@/lib/redraft/leagueScoringRules'
import { normalizeNflWeeklyStats, normalizeNflTeamDefenseWeeklyStats } from '@/lib/scoring-runtime/nflStatNormalization'
import { scoreStatsWithCategories } from '@/lib/scoring-runtime/categoryMath'
import { calculateNflRedraftFantasyPoints, resolveNflRedraftScoringSettings } from '@/lib/scoring-runtime/canonicalNflRedraftScoringRuntime'
import { normalizeFleaflickerScoringRules } from '@/lib/league-import/fleaflicker/fleaflickerScoringRules'
import { parseMflScoringRules } from '@/lib/league-import/mfl/mflScoringRules'
import { checkedReview, prepareSwitchReview, reviewedScoring } from '@/lib/league/nativeSwitchReview'
import { addNflPointPlays, nflPointPlays } from '@/lib/live/nflPointPlays'
import { parsePlayByPlay } from '@/lib/live/rollingInsightsPlayByPlay'
import fixture from '../../contracts/fleaflicker/fixtures/rules.NFL.json'
vi.mock('@/lib/league-sync-core', () => ({ getDecryptedAuth: vi.fn() }))

const flea = {
  settings: { fleaflicker: {} },
  scoringSettings: { rulesDetail: normalizeFleaflickerScoringRules(fixture).map(r => ({
    statKey: r.stat_key, pointsValue: r.points_value, statName: r.stat_name, positions: r.positions,
    conditional: r.conditional, lower: r.lower, upper: r.upper, once: r.once,
  })) },
}

function compile(settings: unknown) {
  const scoring = importedNflScoring(settings)!
  expect(scoring.notScored).toEqual([])
  expect(scoring.approximated).toEqual([])
  const stored = importedNflSettings({}, scoring, 'host')
  const leagueScoring = resolveLeagueScoringRules({ sport: 'NFL', settings: JSON.parse(JSON.stringify(stored)) })!
  const live = resolveNflRedraftScoringSettings({ rules: { scoring: {} } as never, leagueScoring })
  return (input: object, position = 'QB') => {
    const normalize = position === 'DEF' ? normalizeNflTeamDefenseWeeklyStats : normalizeNflWeeklyStats
    const stats = normalize(input)
    expect(normalize(stats)).toEqual(stats)
    const weekly = scoreStatsWithCategories(leagueScoring.categories, stats, leagueScoring.overrides, position)
    const result = calculateNflRedraftFantasyPoints({ stats, position, settings: live })
    expect(result.points).toBeCloseTo(weekly, 2)
    return result.points
  }
}

describe('NFL scoring after a provider switch', () => {
  it('scores the captured Fleaflicker tiers, including stacked penalties, exact distances and split blocks', () => {
    const score = compile(flea)
    const [sacks] = normalizeFleaflickerScoringRules({ groups: [{ scoringRules: [
      { category: { id: 85 }, points: { value: 4 }, forEvery: 2 },
    ] }] })
    expect(sacks?.points_value).toBe(2)
    expect(score({ pass_rtg: 39 })).toBe(-6)
    expect(score({ pass_rtg: 49 })).toBe(-5)
    expect(score({ pass_rtg: 99.9 })).toBe(0)
    expect(score({ pass_rtg: 100 })).toBe(10)
    expect(score({ pass_rtg: 100 }, 'WR')).toBe(0)
    expect(score({ pass_att: 0, pass_rtg: 0 })).toBe(0)
    expect(score({ fgm: 4, fgm_30_39: 1, fgm_40_49: 1, fgm_50_59: 1, fgm_60p: 1, fgm_50p: 2 }, 'K')).toBe(18)
    expect(score({ fgmiss: 3, fgmiss_distances: [39, 40, 41] }, 'K')).toBe(-4)
    expect(score({ idp_blk_fg: 1, idp_blk_xp: 1, idp_blk_kick: 2 }, 'DE')).toBe(10)
    expect(score({ idp_int_ret_yd: 25, idp_fum_ret_yd: 12 }, 'CB')).toBe(3.7)
  })

  it('scores each conversion once even when passing, rushing and receiving have distinct eligibility', () => {
    const score = compile({ settings: flea.settings, scoringSettings: { rulesDetail: [
      { statKey: '4', pointsValue: 1, positions: ['QB'] },
      { statKey: '23', pointsValue: 2 },
      { statKey: '43', pointsValue: 3, positions: ['WR', 'QB'] },
    ] } })
    expect(score({ pass_2pt: 1 })).toBe(1)
    expect(score({ rush_2pt: 1 })).toBe(2)
    expect(score({ pass_2pt: 1, rush_2pt: 1, rec_2pt: 1 })).toBe(6)
    expect(score({ pass_2pt: 1, rec_2pt: 1 }, 'WR')).toBe(3)
  })

  it('scores ESPN shutouts, custom PA and yard boundaries without overlapping defaults', () => {
    const score = compile({ scoringSettings: { rules: {
      espn_stat_3: 0.04, espn_stat_63: 6, espn_stat_80: 3, espn_stat_77: 4, espn_stat_198: 5,
      espn_stat_201: 6, espn_stat_85: -1, espn_stat_89: 5, espn_stat_92: 1, espn_stat_121: 2,
      espn_stat_124: -3, espn_stat_125: -5, espn_stat_134: -5, espn_stat_135: -6, espn_stat_136: -7, espn_stat_209: 1,
    } } })
    expect(score({}, 'DEF')).toBe(0)
    expect(score({ pts_allow: 0 }, 'DEF')).toBe(5)
    expect(score({ pts_allow: 17, yds_allow: 499 }, 'DEF')).toBe(-4)
    expect(score({ pts_allow: 18, yds_allow: 500 }, 'DEF')).toBe(-4)
    expect(score({ pts_allow: 45, yds_allow: 549 }, 'DEF')).toBe(-9)
    expect(score({ pts_allow: 46, yds_allow: 550, def_1pt: 1 }, 'DEF')).toBe(-11)
    expect(score({ fgm_20_29: 1, fgm_40_49: 1, fgm_50p: 2, fgm_50_59: 1, fgm_60p: 1, fgmiss: 1 }, 'K')).toBe(17)
    expect(score({ fum_rec_td: 1 }, 'RB')).toBe(6)
  })

  it('splits made and missed 50+ kicks only when the feed identifies the other band', () => {
    const score = compile({ scoringSettings: { rules: {
      espn_stat_3: 0.04, espn_stat_198: 5, espn_stat_201: 6, espn_stat_200: -2, espn_stat_203: -3,
    } } })
    expect(score({ fgm_50p: 2, fgm_50_59: 1 }, 'K')).toBe(11)
    expect(score({ fgm_50p: 2, fgm_60p: 1 }, 'K')).toBe(11)
    expect(score({ fgmiss_50p: 2, fgmiss_50_59: 1 }, 'K')).toBe(-5)
    expect(score({ fgmiss_50p: 2, fgmiss_60p: 1 }, 'K')).toBe(-5)
    expect(score({ fgm_50p: 2 }, 'K')).toBe(0)
    expect(score({ fgm_50p: 2, fgm_60p: 0 }, 'K')).toBe(10)
  })

  it('uses Yahoo category names and position type, including a pasted rulebook', () => {
    const score = compile({ scoringSettings: { rulesDetail: [
      { statKey: 'yahoo_stat_paste_1', statName: 'Passing Touchdowns', pointsValue: 4 },
      { statKey: 'yahoo_stat_paste_2', statName: 'Points Allowed 14-20', pointsValue: 3 },
      { statKey: 'yahoo_stat_paste_3', statName: 'Field Goals Made 50+', pointsValue: 5 },
      { statKey: 'yahoo_stat_paste_4', statName: 'Interceptions', positionType: 'DT', pointsValue: 2 },
      { statKey: 'yahoo_stat_paste_5', statName: 'Interceptions', positionType: 'O', pointsValue: -2 },
    ] } })
    expect(score({ pass_int: 1, pass_td: 2 })).toBe(6)
    expect(score({ int: 1, pts_allow: 20 }, 'DEF')).toBe(5)
    expect(score({ pts_allow: 21 }, 'DEF')).toBe(0)
    expect(score({ fgm_50p: 2, fgm_60p: 1 }, 'K')).toBe(10)
  })

  it('preserves the position and unit of each MFL rule and separates flat bonuses from rates', () => {
    const rows = parseMflScoringRules({ rules: { positionRules: [
      { positions: 'QB', rule: [{ event: 'PY', range: '0-999', points: '1/25' }, { event: 'PY', range: '300-999', points: '3' }] },
      { positions: 'WR|RB', rule: { event: 'CC', range: '1-99', points: '0.5*' } },
      { positions: 'TE', rule: { event: 'CC', range: '1-99', points: '1.5*' } },
      { positions: 'PK', rule: { event: 'FG', range: '40-49', points: '4' } },
    ] } })
    expect(rows).toHaveLength(5)
    const score = compile({ scoringSettings: { rulesDetail: rows.map(r => ({
      ...r, statKey: 'mfl_stat_' + r.code, pointsValue: r.points,
    })) } })
    expect(score({ pass_yd: 299 })).toBe(11.96)
    expect(score({ pass_yd: 300 })).toBe(15)
    expect(score({ rec: 4 }, 'WR')).toBe(2)
    expect(score({ rec: 4 }, 'TE')).toBe(6)
    expect(score({ rec: 4 }, 'RB')).toBe(2)
    expect(score({ fgm_40_49: 2, fgm_50p: 1 }, 'K')).toBe(8)
  })

  it('derives MFL combined yardage at scoring time without changing the feed line', () => {
    const score = compile({ scoringSettings: { rulesDetail: [
      { statKey: 'mfl_stat_RCY', positionRule: true, positions: ['RB'], pointsValue: 3, once: true, lower: 100 },
      { statKey: 'mfl_stat_PRY', positionRule: true, positions: ['QB'], pointsValue: 0.1, perUnit: true },
    ] } })
    expect(normalizeNflWeeklyStats({ rush_yd: 50 })).toEqual({ rush_yds: 50 })
    expect(normalizeNflWeeklyStats({ rec: 1, rec_yd: 21 })).toEqual({ rec: 1, rec_yds: 21 })
    expect(score({ rush_yd: 55, rec_yd: 45 }, 'RB')).toBe(3)
    expect(score({ rec_yd: 100 }, 'RB')).toBe(3)
    expect(score({ rush_yd: 55, rec_yd: 45, rush_rec_yd: 0 }, 'RB')).toBe(0)
    expect(score({ pass_yd: 200, rush_yd: -5 }, 'QB')).toBe(19.5)
    expect(score({ pass_yd: 200, pass_rush_yd: 175 }, 'QB')).toBe(17.5)
  })

  it('uses game detail for a 40-yard miss only on a unique player match and a complete game', async () => {
    const kick = { sequence: 1, possession: 'Test', event: 'field_goal', description: '40 yard field goal is no good',
      success: false, players: [{ id: 12, name: 'Test Kicker', role: 'kicker', action: 'kick' }] }
    const [game] = parsePlayByPlay({ data: { NFL: [{ game_ID: '1', awayTeamName: 'A', homeTeamName: 'B',
      plays: [kick, kick, { ...kick, sequence: 2, isReversed: true }] }] } })
    const data = nflPointPlays(game!)
    expect(data).toEqual({ '12': { fgmiss_at_40: 1 } })
    const ids = [{ rollingInsightsId: '12', sleeperId: '7' }]
    const db = { sportsDataCache: { findMany: async () => [{ data }] }, playerIdentityMap: { findMany: async () => ids } }
    const totals = new Map([['7', { fg_miss: 2 }]])
    await addNflPointPlays(db as never, 2026, 5, totals)
    expect(totals.get('7')).toEqual({ fg_miss: 2 })
    totals.set('7', { fg_miss: 1 })
    await addNflPointPlays(db as never, 2026, 5, totals)
    expect(compile(flea)(totals.get('7')!, 'K')).toBe(-2)
    totals.set('7', { fg_miss: 1 })
    ids.push({ rollingInsightsId: '12', sleeperId: '8' })
    await addNflPointPlays(db as never, 2026, 5, totals)
    expect(totals.get('7')).toEqual({ fg_miss: 1 })
  })

  it('allows a commissioner to change one tier and keeps the other thresholds intact', async () => {
    const scoring = importedNflScoring(flea)!
    const current = (await prepareSwitchReview({} as never, {
      leagueId: 'league', platform: 'fleaflicker', season: 2025, settings: flea, scoring, sourceIds: [],
      describe: () => { throw Error() }, translated: { ambiguous: [], collisions: [] } as never,
    }))!
    const category = current.scoring!.categories.find(r => r.label.includes('40–49'))!
    const input = { version: current.version, matches: [], scoring: { adjustments: { [category.key]: 3 }, accepted: true } }
    expect(checkedReview(input, current, 'user').scoring).toEqual(input.scoring)
    category.points = 3
    current.scoring!.accepted = true
    const saved = reviewedScoring(scoring, current.scoring)!
    expect(saved.pointRules!.find(r => r.stat === 'fgm' && r.min === 40)?.points).toBe(3)
    expect(saved.pointRules!.find(r => r.stat === 'fgm' && r.min === 50)?.points).toBe(2)
    expect(saved.rules.passing_td).toBe(6)
  })
})
