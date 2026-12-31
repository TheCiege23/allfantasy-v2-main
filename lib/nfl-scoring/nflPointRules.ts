/**
 * NFL point rules that do not fit the fixed scoring panel. Bounds are inclusive.
 * 'once' tests a weekly total, 'each' multiplies it, 'play' tests each play's
 * distance. A weekly yardage total is never a substitute for a play distance.
 */
export type NflPointRule = {
  label: string
  stat: string
  points: number
  positions?: string[]
  min?: number
  max?: number
  mode: 'each' | 'once' | 'play' | 'yards'
  needsDetail?: boolean
}

type Stats = Record<string, number>

export function readNflPointRules(config: unknown): NflPointRule[] {
  const value = (config as { pointRules?: unknown })?.pointRules
  return Array.isArray(value) ? value.filter((r): r is NflPointRule =>
    r && typeof r.label === 'string' && /^[a-z][a-z0-9_]*$/.test(r.stat) &&
    ['once', 'each', 'play', 'yards'].includes(r.mode) && Number.isFinite(r.points) &&
    (r.min == null || Number.isFinite(r.min)) && (r.max == null || Number.isFinite(r.max)) &&
    (r.positions == null || Array.isArray(r.positions) && r.positions.every((p: unknown) => typeof p === 'string'))
  ) : []
}

const aliases: Record<string, string[]> = {
  PK: ['K'], K: ['PK'], DEF: ['DST', 'D/ST', 'D'], 'D/ST': ['DEF', 'DST'], DST: ['DEF', 'D/ST'],
  EDR: ['DE', 'EDGE'], IL: ['DT', 'NT'], DL: ['DE', 'DT', 'NT', 'EDGE', 'EDR', 'IL'],
  DB: ['S', 'CB', 'SS', 'FS'], S: ['SS', 'FS'], LB: ['OLB', 'ILB', 'MLB'],
}

const playKeys = ['fgm', 'fgmiss', 'pass_td', 'rush_td', 'rec_td', 'fumble_td', 'idp_td', 'def_td', 'kr_td', 'pr_td']
const detail = /^(fgm|fgmiss|pass_td|rush_td|rec_td|fumble_td|idp_td|def_td|kr_td|pr_td)_at_(-?\d{1,3})$/
const bands = [[0, 19], [20, 29], [30, 39], [40, 49], [50, 59], [60, 100]] as const

/** Preserve split counts through ingestion, replay, and corrections. */
export function normalizePointRuleStats(source: Record<string, unknown>, out: Stats, defense: boolean) {
  const keep = (key: string, ...names: string[]) => {
    for (const name of [key, ...names]) {
      const raw = source[name]
      const value = typeof raw === 'string' && raw.trim() ? Number(raw) : raw
      if (typeof value === 'number' && Number.isFinite(value)) { out[key] = value; break }
    }
  }
  if (defense) {
    keep('def_sack_yd', 'sack_yd')
    keep('def_1pt', 'def_1pt_safety', 'one_point_safety')
    keep('def_kr_td', 'kr_td')
    keep('def_pr_td', 'pr_td')
    keep('def_int_td', 'int_td')
    keep('def_fum_td', 'fum_rec_td', 'fum_td')
    keep('def_block_td', 'blk_kick_ret_td')
  } else {
    keep('fgm_50p', 'fg_50_plus', 'fgm_50_plus')
    keep('rush_rec_yd')
    keep('pass_rush_yd')
    for (const stat of ['pass_td', 'rush_td', 'rec_td']) keep(stat + '_lng')
    keep('pass_rtg', 'passer_rating', 'qb_rating')
    keep('idp_blk_fg', 'blocked_field_goals', 'blk_fg')
    keep('idp_blk_xp', 'blocked_extra_points', 'blk_xp')
    keep('idp_blk_punt', 'blocked_punts', 'blk_punt')
    keep('idp_int_ret_yd', 'int_ret_yd')
    keep('idp_fum_ret_yd', 'fum_ret_yd')
    for (const key of ['pass_2pt', 'rush_2pt', 'rec_2pt', 'xpa', 'fga', 'fgm_lng', 'fgmiss_lng', 'fgmiss_50p']) keep(key)
    for (const [lo, hi] of bands) for (const kind of ['fgm', 'fgmiss']) keep(kind + '_' + (lo === 60 ? '60p' : lo + '_' + hi))
  }
  for (const key of Object.keys(source)) if (detail.test(key)) keep(key)
  for (const key of playKeys) {
    const lengths = source[key + '_distances']
    if (Array.isArray(lengths)) for (const length of lengths) {
      if (!Number.isInteger(length) || length < -99 || length > 109) continue
      const count = key + '_at_' + length
      if (!(count in source)) out[count] = (out[count] ?? 0) + 1
    }
  }
}

function playCount(stat: string, stats: Stats, min: number, max: number, yards: boolean): number {
  const entries = Object.keys(stats).filter(key => key.startsWith(stat + '_at_') && detail.test(key))
  if (entries.length) return entries.reduce((sum, key) => {
    const d = Number(key.slice(stat.length + 4))
    return sum + (min <= d && d <= max ? stats[key]! * (yards ? d : 1) : 0)
  }, 0)
  if (yards) return stat === 'fgm' && min <= 0 && max >= 100 ? stats.fgm_yds ?? 0 : 0
  if (stat === 'fgm' || stat === 'fgmiss') {
    // The 50+ count overlaps BOTH 50-59 and 60+. Never add it to its parts.
    if (min === 50 && max >= 100 && stats[stat + '_50p'] != null) return stats[stat + '_50p']!
    if (min <= 0 && max === 39 && stat === 'fgm' && stats.fg_0_39 != null) return stats.fg_0_39
    const total = stats[stat === 'fgm' ? 'fgm' : 'fg_miss']
    const longest = stats[stat + '_lng']
    if (total === 1 && longest != null) return Number(min <= longest && longest <= max)
    let count = 0
    const fiftyPlus = stats[stat + '_50p']
    for (const [lo, hi] of bands) {
      if (lo < min || hi > max) continue
      if (lo === 50 && max >= 100 && fiftyPlus != null) {
        count += fiftyPlus
        break
      }
      const value = stats[stat + '_' + (lo === 60 ? '60p' : lo + '_' + hi)]
      if (value != null) count += value
      else if (lo === 40 && stat === 'fgm') count += stats.fg_40_49 ?? 0
      else if ((lo === 50 || lo === 60) && fiftyPlus != null) {
        // Only a known complementary count can split an aggregate into exact bands.
        const other = stats[stat + (lo === 50 ? '_60p' : '_50_59')]
        if (other != null) count += Math.max(0, fiftyPlus - other)
      }
    }
    return count
  }
  const longest = stats[stat + '_lng']
  if (longest != null) {
    if (longest < min) return 0
    if (stats[stat] === 1) return Number(longest <= max)
    if (min === 40 && longest <= max && stats[stat + '_40p'] != null) return stats[stat + '_40p']!
    if (min > 50 && stats[stat + '_50p'] === 1) return Number(longest <= max)
    if (min === 40 && max > 50 && longest > max && stats[stat + '_50p'] === 1) return Math.max(0, (stats[stat + '_40p'] ?? 0) - 1)
  }
  // Weekly 40+ and 50+ counters are cumulative, not independent buckets.
  if (min === 40 && max === 49) return Math.max(0, (stats[stat + '_40p'] ?? 0) - (stats[stat + '_50p'] ?? 0))
  if ((min === 40 || min === 50) && max >= 99) return stats[stat + '_' + min + 'p'] ?? 0
  return 0
}

export function nflRuleUnits(rule: NflPointRule, stats: Stats, position?: string | null): number {
  const pos = position?.toUpperCase() ?? ''
  if (rule.positions?.length && !rule.positions.some(p => p === pos || aliases[p]?.includes(pos))) return 0
  const lo = rule.min ?? -Infinity
  const hi = rule.max ?? Infinity
  if (rule.mode === 'play' || rule.mode === 'yards') return playCount(rule.stat, stats, lo, hi, rule.mode === 'yards')
  // Keep the normalized line faithful to the feed. Only the rule consuming a
  // combined total needs to derive it, and an explicit zero takes precedence.
  let value = stats[rule.stat]
  if (value == null && (rule.stat === 'rush_rec_yd' || rule.stat === 'pass_rush_yd')) {
    const other = rule.stat === 'rush_rec_yd' ? stats.rec_yds : stats.pass_yds
    if (stats.rush_yds == null && other == null) return 0
    value = (stats.rush_yds ?? 0) + (other ?? 0)
  }
  // No feed value is different from an explicit shutout. A zero-attempt QB
  // has no passer rating even when a feed includes a placeholder zero.
  if (value == null || !Number.isFinite(value) || value < lo || value > hi) return 0
  if (rule.stat === 'pass_rtg' && stats.pass_att === 0) return 0
  return rule.mode === 'once' ? 1 : value
}
