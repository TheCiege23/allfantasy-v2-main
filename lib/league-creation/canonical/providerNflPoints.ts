import type { NflPointRule } from '@/lib/nfl-scoring/nflPointRules'
import { resolveProviderScoringStatKey } from '@/lib/scoring-defaults/ScoringKeyAliasResolver'
import { extractYahooStatCategories, providerScoringRulesInSleeperKeys } from '@/lib/projections/leagueScoring'

type Row = Record<string, unknown>
const obj = (v: unknown): Row => v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {}
const num = (v: unknown) => typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN

const names: Record<string, string> = {
  'passing yards': 'pass_yds', 'pass yds': 'pass_yds', 'passing touchdowns': 'pass_td', 'pass td': 'pass_td',
  'passing td': 'pass_td', 'interceptions thrown': 'pass_int', completions: 'pass_cmp', incompletions: 'pass_inc',
  'passing attempts': 'pass_att', 'passing first downs': 'pass_fd', 'sacks taken': 'pass_sack',
  'passing interceptions': 'pass_int', 'passer rating': 'pass_rtg', 'qb rating': 'pass_rtg',
  'rushing yards': 'rush_yds', 'rush yds': 'rush_yds', 'rushing touchdowns': 'rush_td', 'rush td': 'rush_td',
  'rushing td': 'rush_td', 'rushing attempts': 'rush_att', 'rushing first downs': 'rush_fd',
  receptions: 'rec', catches: 'rec', 'receiving yards': 'rec_yds', 'rec yds': 'rec_yds',
  'receiving touchdowns': 'rec_td', 'receiving td': 'rec_td', 'rec td': 'rec_td', 'receiving first downs': 'rec_fd',
  'receiving targets': 'rec_tgt', '2 point conversions': 'two_pt', 'two point conversions': 'two_pt',
  '2 pt conversions': 'two_pt', 'passing 2 point conversions': 'pass_2pt', 'rushing 2 point conversions': 'rush_2pt',
  'receiving 2 point conversions': 'rec_2pt', fumbles: 'fum', 'fumbles lost': 'fum_lost',
  'offensive fumble return td': 'fumble_td', 'offensive fumble recovery td': 'fumble_td',
  'field goals made': 'fgm', 'field goals missed': 'fgmiss', 'field goal made': 'fgm', 'field goal missed': 'fgmiss',
  'extra points made': 'xp_made', 'extra points missed': 'xpmiss', 'pat made': 'xp_made', 'pat missed': 'xpmiss',
  'field goals total yards': 'fgm_yds', 'field goals made yards': 'fgm_yds',
  'points allowed': 'def_points_allowed', 'yards allowed': 'def_yds_allowed', 'total yards allowed': 'def_yds_allowed',
  'kickoff return yards': 'kr_yd', 'kick return yards': 'kr_yd', 'punt return yards': 'pr_yd',
  'return touchdowns': 'st_td', 'return yards': 'return_yards', 'kickoff return touchdowns': 'kr_td',
  'punt return touchdowns': 'pr_td', 'touchdown': 'def_td', 'touchdowns': 'def_td',
  'kickoff and punt return touchdowns': 'def_st_td',
  'kickoff and punt return touchdown': 'def_st_td', 'kickoff and punt return tds': 'def_st_td',
  'kickoff and punt return yards': 'return_yards', 'kickoff and punt return td': 'def_st_td',
  'kickoff and punt return touchdowns dst': 'def_st_td', 'kickoff and punt return touchdowns d st': 'def_st_td',
  'extra point returned': 'def_2pt', 'extra point returned for touchdown': 'def_2pt',
  'tackle solo': 'idp_solo', 'tackle assist': 'idp_assist', 'solo tackles': 'idp_solo', 'assisted tackles': 'idp_assist',
  'passes defended': 'idp_pd', 'pass defended': 'idp_pd', 'tackles for loss': 'idp_tfl', 'qb hits': 'idp_qb_hit',
}
const defense: Record<string, [string, string]> = {
  sack: ['def_sack', 'idp_sack'], interception: ['def_int', 'idp_int'], safety: ['def_safety', 'idp_safety'],
  'fumble recovery': ['def_fr', 'idp_fr'], 'fumble recovered': ['def_fr', 'idp_fr'],
  'forced fumble': ['def_ff', 'idp_ff'], 'fumble forced': ['def_ff', 'idp_ff'],
  'block kick': ['def_blk_kick', 'idp_blk_kick'], 'blocked kick': ['def_blk_kick', 'idp_blk_kick'],
  'defensive touchdown': ['def_td', 'idp_td'],
}
function namedStat(name: string, type: string, positions: string[]): string | undefined {
  const side = type.toUpperCase()
  const idp = side === 'DP' || positions.some(p => /^(DL|DE|DT|LB|CB|S|DB|IDP)$/.test(p))
  if (/^(interceptions?|int)$/.test(name)) {
    if (side === 'O' || positions.includes('QB')) return 'pass_int'
    if (!idp && side !== 'DT' && !positions.some(p => ['DEF', 'DST', 'D/ST'].includes(p))) return
  }
  const singular = name.replace(/ies$/, 'y').replace(/s$/, '')
  const pair = defense[singular] ?? defense[name]
  if (pair) return pair[idp ? 1 : 0]
  if (idp && /^touchdowns?$/.test(name)) return 'idp_td'
  return Object.hasOwn(names, name) ? names[name] : undefined
}

// Verified against MFL's public 2025 TYPE=allRules catalog. Only apply
// abbreviations to MFL positionRules, never generic IDs or other sports.
const mflStats: Record<string, string> = {
  '#P': 'pass_td', PS: 'pass_td', PY: 'pass_yds', PA: 'pass_att', PC: 'pass_cmp', INC: 'pass_inc',
  IN: 'pass_int', '#IT': 'pass_int_td', TSK: 'pass_sack', RATE: 'pass_rtg', P40: 'pass_cmp_40p', P2: 'pass_2pt',
  '#R': 'rush_td', RS: 'rush_td', RY: 'rush_yds', RA: 'rush_att', R40: 'rush_40p', R2: 'rush_2pt',
  '#C': 'rec_td', RC: 'rec_td', CY: 'rec_yds', CC: 'rec', TGT: 'rec_tgt', C40: 'rec_40p', C2: 'rec_2pt',
  '#F': 'fgm', FG: 'fgm', '#M': 'fg_miss', MG: 'fgmiss', '#A': 'fga', EP: 'xp_made', EM: 'xpmiss', EA: 'xpa',
  '#UT': 'pr_td', PR: 'pr_td', UY: 'pr_yd', '#KT': 'kr_td', KO: 'kr_td', KY: 'kr_yd',
  FU: 'fum', FL: 'fum_lost', '#FR': 'fumble_td', FR: 'fumble_td', BLF: 'idp_blk_fg', BLE: 'idp_blk_xp', BLP: 'idp_blk_punt',
  '1P': 'pass_fd', '1R': 'rush_fd', '1C': 'rec_fd', TPA: 'def_points_allowed', TYA: 'def_yds_allowed',
  SF1: 'def_1pt', D2: 'def_2pt', M2: 'two_pt', RCY: 'rush_rec_yd', PRY: 'pass_rush_yd',
}
const mflDefense: Record<string, [string, string]> = {
  SK: ['def_sack','idp_sack'], IC: ['def_int','idp_int'], PD: ['def_pass_def','idp_pd'], ICY: ['def_int_ret_yd','idp_int_ret_yd'],
  FC: ['def_fr','idp_fr'], FCY: ['def_fum_ret_yd','idp_fum_ret_yd'], FF: ['def_ff','idp_ff'],
  TK: ['def_tkl_solo','idp_solo'], AS: ['def_tkl_ast','idp_assist'], TKL: ['def_tkl_loss','idp_tfl'],
  SF: ['def_safety','idp_safety'], SKY: ['def_sack_yd','idp_sack_yd'], QH: ['def_qb_hit','idp_qb_hit'],
  '#D': ['def_td','idp_td'], DD: ['def_td','idp_td'],
}
const distanceCodes = new Set(['FG', 'MG', 'PS', 'RS', 'RC', 'PR', 'KO', 'FR', 'DD'])

const espnKicks: Record<string, [string, number, number]> = {
  80: ['fgm', 0, 39], 77: ['fgm', 40, 49], 74: ['fgm', 50, 100], 198: ['fgm', 50, 59], 201: ['fgm', 60, 100],
  82: ['fgmiss', 0, 39], 79: ['fgmiss', 40, 49], 76: ['fgmiss', 50, 100], 200: ['fgmiss', 50, 59], 203: ['fgmiss', 60, 100],
}
const espnStats: Record<string, [string, string]> = {
  63: ['fumble_td', 'Fumble recovery TD'], 209: ['def_1pt', 'One-point safety'],
  58: ['rec_tgt', 'Targets'], 62: ['two_pt', 'Two-point conversions'], 84: ['fga', 'Field goal attempts'],
  87: ['xpa', 'Extra point attempts'], 93: ['def_block_td', 'Blocked kick return TD'],
  101: ['def_kr_td', 'Kickoff return TD'], 102: ['def_pr_td', 'Punt return TD'],
  103: ['def_int_td', 'Interception return TD'], 104: ['def_fum_td', 'Fumble return TD'],
  106: ['def_ff', 'Forced fumble'], 107: ['def_tkl_ast', 'Assisted tackle'], 108: ['def_tkl_solo', 'Solo tackle'],
  109: ['def_tkl', 'Total tackles'], 113: ['def_pass_def', 'Passes defended'], 115: ['pr_yd', 'Punt return yards'],
  120: ['def_points_allowed', 'Points allowed'], 127: ['def_yds_allowed', 'Yards allowed'],
  18: ['pass_yds', '400+ passing yards'], 38: ['rush_yds', '200+ rushing yards'], 57: ['rec_yds', '200+ receiving yards'],
}

function range(label: string): [string, number, number?] | null {
  const match = /^(points allowed|(?:total )?yards allowed|field goals? made|field goals? missed)\s*\(?\s*(\d+)\s*(?:[-–]\s*(\d+)|(\+))(?:\s*(?:yards?|yds?))?\s*\)?$/i.exec(label)
  if (!match) return null
  return [names[match[1]!.toLowerCase()]!, Number(match[2]), match[3] ? Number(match[3]) : undefined]
}

export function pointRule(stat: string, label: string, points: number, mode: NflPointRule['mode'],
  min?: number, max?: number, positions?: string[]): NflPointRule {
  const bounds = min != null && max != null ? min + '–' + max : min != null ? min + '+' : max != null ? '≤' + max : ''
  const note = positions?.length ? ' (' + positions.join(', ') + ')' : ''
  const needsDetail = mode === 'yards' || ['idp_blk_fg', 'idp_blk_xp', 'idp_blk_punt', 'def_block_td', 'def_1pt', 'def_int_td', 'def_fum_td'].includes(stat)
    || (mode === 'play' && (stat === 'fgm' || stat === 'fgmiss'
      ? ![0, 20, 30, 40, 50, 60].includes(min ?? 0) || ![19, 29, 39, 49, 59, 100].includes(max ?? 100)
      : !['pass_td', 'rush_td', 'rec_td'].includes(stat) || ![40, 50].includes(min ?? 0) || (max != null && max < 99 && !(min === 40 && max === 49))))
  return { stat, label: label + (bounds ? ' ' + bounds : '') + note, mode, points,
    ...(min != null ? { min } : {}), ...(max != null ? { max } : {}),
    ...(positions?.length ? { positions } : {}), ...(needsDetail ? { needsDetail: true } : {}) }
}

export function providerNflPoints(settings: Row, scoring: Row, extras: NflPointRule[], gaps: string[]) {
  const raw = obj(scoring.rules)
  const details = Array.isArray(scoring.rulesDetail) ? scoring.rulesDetail.map(obj) : []
  const bridged = providerScoringRulesInSleeperKeys(settings) ?? raw
  const keys = Object.keys(raw)
  const result: Row = {}
  if (keys.some(k => k.startsWith('espn_stat_'))) {
    // Keep the evidence-backed ESPN sums (e.g. shared return touchdowns). Use
    // separate counters only where the provider did not combine those rules.
    const split = new Set(['pass_2pt', 'rush_2pt', 'rec_2pt'].map(k => num(bridged[k] ?? 0))).size > 1
    for (const [key, value] of Object.entries(bridged)) {
      const points = num(value)
      if (!Number.isFinite(points) || !points) continue
      const band = /^(pts_allow_range|yds_allow)_(\d+)(?:_(\d+|up)|p)$/.exec(key)
      const id = key === 'misc_td' ? '93' : key.replace(/^espn_stat_/, '')
      const kick = espnKicks[id] ?? ({ fgm_40_49: espnKicks[77], fgm_50p: espnKicks[74],
        fgm_50_59: espnKicks[198], fgmiss_50p: espnKicks[76], fgmiss_50_59: espnKicks[200] } as Record<string, typeof espnKicks[string]>)[key]
      if (band) {
        const pa = band[1] === 'pts_allow_range'
        const hi = key === 'yds_allow_0_100' ? 99 : band[3] && band[3] !== 'up' ? Number(band[3]) : undefined
        extras.push(pointRule(pa ? 'def_points_allowed' : 'def_yds_allowed', pa ? 'Points allowed' : 'Yards allowed', points, 'once', Number(band[2]), hi))
      } else if (kick) {
        extras.push(pointRule(kick[0], kick[0] === 'fgm' ? 'Field goal made' : 'Field goal missed', points, 'play', kick[1], kick[2]))
      } else if (espnStats[id]) {
        const [stat, name] = espnStats[id]!
        const min = id === '18' ? 400 : id === '38' || id === '57' ? 200 : undefined
        extras.push(pointRule(stat, name, points, min ? 'once' : 'each', min))
      } else if (split && /^(pass|rush|rec)_2pt$/.test(key)) {
        extras.push(pointRule(key, key.replace('_', ' '), points, 'each'))
      } else result[key] = points
    }
    return result
  }
  if (!keys.some(k => /^(yahoo|mfl)_stat_/.test(k)) && !details.some(r => /^(yahoo|mfl)_stat_/.test(String(r.statKey)))) return bridged

  const yahoo = extractYahooStatCategories(settings.yahoo_settings)
  const rows = [...details]
  const seen = new Set(rows.map(r => String(r.statKey)))
  for (const [key, pointsValue] of Object.entries(raw)) {
    const [statKey, pos] = key.split('@')
    if (!seen.has(statKey!)) rows.push({ statKey, pointsValue, positions: pos ? [pos] : [] })
  }
  for (const row of rows) {
    const points = num(row.pointsValue)
    if (!Number.isFinite(points) || !points) continue
    const key = String(row.statKey)
    const cat = yahoo.get(key.replace(/^yahoo_stat_/, ''))
    const label = String(row.statName || cat?.name || cat?.displayName || key).trim()
    const name = label.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    const positions = Array.isArray(row.positions) ? row.positions.map(p => String(p).toUpperCase()) : []
    const type = String(row.positionType || cat?.positionType || '')
    const tier = range(label)
    const mfl = row.positionRule && key.startsWith('mfl_stat_') ? key.slice(9) : ''
    const team = positions.some(p => ['DEF', 'DST', 'D/ST'].includes(p))
    const stat = (mfl && (mflStats[mfl] || mflDefense[mfl]?.[team ? 0 : 1])) || tier?.[0] || namedStat(name, type, positions)
    const min = tier?.[1] ?? (typeof row.lower === 'number' ? row.lower : undefined)
    const max = tier?.[2] ?? (typeof row.upper === 'number' ? row.upper : undefined)
    if (row.conditional && min == null && max == null) { gaps.push(label); continue }
    const simple = resolveProviderScoringStatKey(key, { yahooStatCategoriesById: yahoo, mflStatName: label })
      ?? (stat && ['pass_yds','pass_td','rush_yds','rush_td','rec','rec_yds','rec_td','fum_lost'].includes(stat) ? stat.replace(/_yds$/, '_yd') : null)
    if (simple && min == null && max == null && !row.once && !positions.length && !(simple in result)) {
      result[simple] = points
      continue
    }
    if (!stat) { gaps.push(label); continue }
    const bounded = min != null || max != null
    const play = mfl ? distanceCodes.has(mfl) : !row.once && bounded && ['fgm', 'fgmiss', 'rush_td', 'pass_td', 'rec_td', 'fumble_td', 'idp_td'].includes(stat)
    const mode = play ? row.perUnit ? 'yards' : 'play' : row.once || tier || (bounded && /^def_/.test(stat) && !row.perUnit) ? 'once' : 'each'
    const title = mfl && !row.statName ? stat.replace(/_/g, ' ') : tier ? label.replace(/\s*\(?\s*\d+.*$/, '') : label
    if (stat === 'return_yards') {
      for (const part of ['kr_yd', 'pr_yd']) extras.push(pointRule(part, part === 'kr_yd' ? 'Kick return yards' : 'Punt return yards', points, mode, min, max, positions))
    } else extras.push(pointRule(stat === 'fgmiss' && !play ? 'fg_miss' : stat, title, points, mode, min, max, positions))
  }
  return result
}
