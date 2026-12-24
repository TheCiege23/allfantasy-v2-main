import { espnDailyPointKey } from '@/lib/league-import/espn/EspnDailyScoring'
import { fantraxScoringRules } from '@/lib/league-import/fantrax/fantraxScoring'
import { categoryRecord } from './importedCategoryRules'
import { yahooImportSettings } from './importedPlayoffRules'

const statName = (value: unknown) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
const items = (input: unknown) => Array.isArray(input) ? input : Object.entries(categoryRecord(input))
  .filter(([key]) => /^\d+$/.test(key)).map(([, row]) => row)
const node = (input: unknown) => Array.isArray(input) ? Object.assign({}, ...input.map(categoryRecord)) as Record<string, unknown>
  : categoryRecord(input)

const yahooKeys: Record<string, Record<string, string>> = {
  NBA: {
    pts: 'pts', pointsscored: 'pts', reb: 'reb', totalrebounds: 'reb', ast: 'ast', assists: 'ast',
    st: 'stl', stl: 'stl', steals: 'stl', blk: 'blk', blockedshots: 'blk', to: 'to', turnovers: 'to',
    '3ptm': 'threes', '3pm': 'threes', threepointersmade: 'threes', fgm: 'fgm', fga: 'fga', ftm: 'ftm', fta: 'fta',
    dd: 'dbl_dbl', doubledoubles: 'dbl_dbl', td: 'trpl_dbl', tripledoubles: 'trpl_dbl',
  },
  NHL: {
    g: 'g', goals: 'g', a: 'a', assists: 'a', pim: 'pim', penaltyminutes: 'pim', pm: 'plusminus', plusminus: 'plusminus',
    ppp: 'ppp', powerplaypoints: 'ppp', shp: 'shp', shorthandedpoints: 'shp', sog: 'sog', shotsongoal: 'sog',
    hit: 'hits', hits: 'hits', blk: 'blks', blocks: 'blks', blockedshots: 'blks', w: 'g_win', wins: 'g_win',
    ga: 'g_ga', goalsagainst: 'g_ga', sv: 'g_sv', saves: 'g_sv', sho: 'g_so', so: 'g_so', shutouts: 'g_so',
    gwg: 'gwg', gamewinninggoals: 'gwg',
  },
  MLB: {
    '1b': 'single', singles: 'single', '2b': 'double', doubles: 'double', '3b': 'triple', triples: 'triple',
    hr: 'hr', homeruns: 'hr', r: 'r', runs: 'r', rbi: 'rbi', runsbattedin: 'rbi', sb: 'sb', stolenbases: 'sb',
    w: 'w', wins: 'w', sv: 'sv', saves: 'sv', out: 'outs', o: 'outs', outs: 'outs', ip: 'ip',
    er: 'er', earnedruns: 'er', hld: 'hld', holds: 'hld', qs: 'qs', qualitystarts: 'qs', tb: 'tb', totalbases: 'tb',
    cag: 'cg', cg: 'cg', cs: 'cs', l: 'l', losses: 'l', hitsallowed: 'p_h', walksallowed: 'p_bb', hitbatters: 'p_hbp',
  },
}

function yahooKey(sport: string, raw: Record<string, unknown>) {
  const label = statName(raw.name)
  const short = statName(raw.display_name || raw.name)
  if (sport === 'MLB') {
    const positions = new Set(items(raw.stat_position_types).map((value) => {
      const wrapper = node(value)
      return String(node(wrapper.stat_position_type ?? value).position_type ?? '').toUpperCase()
    }).filter((value) => value === 'B' || value === 'P'))
    const position = String(raw.position_type ?? (positions.size === 1 ? [...positions][0] : '')).toUpperCase()
    for (const [aliases, batter, pitcher] of [
      [['h', 'hits'], 'h', 'p_h'], [['bb', 'walks', 'baseonballs'], 'bb', 'p_bb'],
      [['hbp', 'hitbypitch'], 'hbp', 'p_hbp'], [['k', 'so', 'strikeouts'], 'bat_so', 'so'],
    ] as const) {
      if ((aliases as readonly string[]).includes(label) || (aliases as readonly string[]).includes(short)) {
        if (label === 'hitbatters') return 'p_hbp'
        return position === 'B' ? batter : position === 'P' ? pitcher : undefined
      }
    }
  }
  return yahooKeys[sport]?.[label] ?? yahooKeys[sport]?.[short]
}

/**
 * Sleeper's basketball rules (2026-12-24), each as the box-score stats it counts. A missed shot is a two or a three;
 * a three attempted is one made or missed. Rules that share a stat add up, so `reb` with `oreb` pays both, as Sleeper does.
 */
const sleeperNbaKeys: Record<string, readonly string[]> = {
  pts: ['pts'], reb: ['reb'], oreb: ['oreb'], dreb: ['dreb'], ast: ['ast'], stl: ['stl'], blk: ['blk'], to: ['to'], pf: ['pf'],
  fgm: ['fgm'], fga: ['fga'], fgmi: ['fg2_miss', 'fg3_miss'], ftm: ['ftm'], fta: ['fta'], ftmi: ['ft_miss'],
  tpm: ['threes'], tpa: ['threes', 'fg3_miss'], tpmi: ['fg3_miss'], dd: ['dbl_dbl'], td: ['trpl_dbl'],
  bonus_pt_40p: ['pts_40'], bonus_pt_50p: ['pts_50'], bonus_ast_15p: ['ast_15'], bonus_reb_20p: ['reb_20'],
}
/** Rules our game lines cannot count: few or none of them carry these stats (measured 2026-12-24). */
const sleeperNbaUncounted: Record<string, string> = { tf: 'technical fouls', ff: 'flagrant fouls', plus_minus: 'plus/minus' }

/**
 * Unlike the other hosts, a rule we cannot count is named in `leftOut` rather than refusing the league: every Sleeper NBA
 * league on file weighs technical and flagrant fouls, so refusing would price none of them.
 */
function readSleeperNbaWeights(settings: Record<string, unknown>): ImportedPointsWeights {
  const weights: Record<string, number> = {}
  const leftOut: string[] = []
  for (const [rule, points] of Object.entries(categoryRecord(settings.scoring_settings))) {
    const weight = typeof points === 'string' && points.trim() ? Number(points) : points
    if (weight === 0 || weight == null) continue
    const stats = Object.hasOwn(sleeperNbaKeys, rule) ? sleeperNbaKeys[rule] : undefined
    if (!stats || typeof weight !== 'number' || !Number.isFinite(weight)) {
      leftOut.push(sleeperNbaUncounted[rule] ?? rule)
      continue
    }
    for (const stat of stats) weights[stat] = (weights[stat] ?? 0) + weight
  }
  for (const stat of Object.keys(weights)) if (weights[stat] === 0) delete weights[stat]
  return Object.keys(weights).length ? { weights, leftOut } : { missing: leftOut }
}

const fantraxCanonical: Record<string, string> = {
  goals: 'g', assists: 'a', shots_on_goal: 'sog', power_play_points: 'ppp', short_handed_goals: 'shg',
  blocked_shots: 'blks', penalty_minutes: 'pim', goalie_wins: 'g_win', saves: 'g_sv', goals_against: 'g_ga', shutouts: 'g_so',
}
const espnNhlStats: Record<number, { key: string; label: string }> = {
  22: { key: 'gwg', label: 'Game-winning goals' },
  33: { key: 'defense_points', label: 'Defensemen points' },
}

export type NhlTimeOnIceTier = { interval: number; end: number; points: number }

function readFantraxNhlTimeOnIceTier(scoringSystem: Record<string, unknown>) {
  if (!Array.isArray(scoringSystem.scoringCategorySettings)) return null
  const groups = scoringSystem.scoringCategorySettings.map(node)
  const configs = groups.flatMap((group) => items(group.configs).map((config) => ({ group, config: node(config) })))
    .filter(({ config }) => node(config.scoringCategory).code === 'INDIVIDUAL_TIME_ON_ICE_SKATERS_PER_GAME')
  if (configs.length !== 1) return null
  const { group, config } = configs[0]!
  const position = node(config.position)
  if (node(group.group).code !== 'HOCKEY_SKATING' || position.code !== 'DEFAULT' || config.rangeType !== 'PER_GAME' ||
    config.cumulative !== true || config.points !== 0 || !Array.isArray(config.ranges) || config.ranges.length !== 1) return null
  const rate = node(config.ranges[0])
  const { start, end } = node(rate.range)
  const { interval, points } = rate
  if (start !== 0 || typeof end !== 'number' || !Number.isFinite(end) || end > 65 || typeof interval !== 'number' ||
    !Number.isFinite(interval) || interval < 1 || interval > end || typeof points !== 'number' || !Number.isFinite(points)) return null
  const tier = { interval, end, points }
  return { tier, scoringSystem: { ...scoringSystem, scoringCategorySettings: groups.map((item) =>
    item === group ? { ...item, configs: items(item.configs).filter((entry) => entry !== config) } : item) } }
}

type Rule = { key: string | undefined; points: unknown; label: string }
type ImportedPointsWeights =
  | { missing: string[]; weights?: never; nhlTimeOnIceTier?: never; leftOut?: never }
  /** `leftOut`: rules the league scores that these weights cannot count. Sleeper NBA only; other hosts refuse instead. */
  | { weights: Record<string, number>; missing?: never; nhlTimeOnIceTier?: NhlTimeOnIceTier; leftOut?: string[] }

export function readImportedPointsWeights(league: { sport: string; platform: string; settings: unknown }): ImportedPointsWeights {
  const { sport, platform } = league
  const settings = categoryRecord(league.settings)
  if (platform === 'sleeper') return sport === 'NBA' ? readSleeperNbaWeights(settings) : { missing: [] }
  const rows: Rule[] = []
  let nhlTimeOnIceTier: NhlTimeOnIceTier | undefined
  const missing = new Set<string>()
  if (platform === 'espn') {
    const scoring = categoryRecord(categoryRecord(settings.espn_settings).scoringSettings)
    for (const raw of items(scoring.scoringItems).map(node)) {
      const nhl = sport === 'NHL' ? espnNhlStats[Number(raw.statId)] : undefined
      const key = nhl?.key ?? espnDailyPointKey(sport, Number(raw.statId))
      const label = String(raw.name ?? nhl?.label ?? key ?? ('stat ' + raw.statId))
      if (Object.values(categoryRecord(raw.pointsOverrides)).some((value) => value !== raw.points)) missing.add(label + ' by lineup slot')
      rows.push({ key, points: raw.points, label })
    }
  } else if (platform === 'yahoo') {
    const raw = yahooImportSettings(settings)
    const categories = new Map(items(categoryRecord(raw.stat_categories).stats).map((entry) => {
      const stat = node(node(entry).stat ?? entry)
      return [String(stat.stat_id), stat]
    }))
    for (const entry of items(categoryRecord(raw.stat_modifiers).stats)) {
      const stat = node(node(entry).stat ?? entry)
      const category = categories.get(String(stat.stat_id)) ?? {}
      rows.push({ key: yahooKey(sport, category), points: stat.value, label: String(category.name ?? category.display_name ?? ('stat ' + stat.stat_id)) })
    }
  } else if (platform === 'fantrax') {
    const source = categoryRecord(settings.fantrax_settings)
    const scoringSystem = categoryRecord(source.scoringSystem)
    const supportedTier = sport === 'NHL' ? readFantraxNhlTimeOnIceTier(scoringSystem) : null
    const scoring = fantraxScoringRules({ scoringSystem: supportedTier?.scoringSystem ?? scoringSystem }, { observedNbaTradeStats: sport === 'NBA' })
    nhlTimeOnIceTier = supportedTier?.tier
    if (nhlTimeOnIceTier) rows.push({ key: 'skater_toi_intervals', points: nhlTimeOnIceTier.points, label: 'Skater time-on-ice bonus' })
    for (const gap of scoring.gaps) missing.add(gap)
    for (const { stat_key, points_value } of scoring.rules) {
      rows.push({ key: fantraxCanonical[stat_key] ?? stat_key,
        points: points_value, label: stat_key })
    }
  }
  const weights: Record<string, number> = {}
  for (const { key, points, label } of rows) {
    const weight = typeof points === 'string' && points.trim() ? Number(points) : points
    if (weight === 0) continue
    if (!key || typeof weight !== 'number' || !Number.isFinite(weight)) missing.add(label)
    else if (key in weights && weights[key] !== weight) missing.add(label + ' has conflicting weights')
    else weights[key] = weight
  }
  return missing.size || !Object.keys(weights).length ? { missing: [...missing] } : { weights, ...(nhlTimeOnIceTier ? { nhlTimeOnIceTier } : {}) }
}

export function scoreImportedPoints(weights: Record<string, number>, stats: Record<string, number>) {
  let total = 0
  for (const [key, weight] of Object.entries(weights)) {
    const value = key === 'ip' ? stats.ip ?? (stats.outs ?? 0) / 3
      : key === 'shp' ? stats.shp ?? ((stats.shg ?? 0) + (stats.sha ?? 0)) : stats[key]
    total += (value ?? 0) * weight
  }
  return total
}
