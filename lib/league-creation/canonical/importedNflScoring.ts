import { NFL_STAT_KEYS, NFL_STAT_LABELS } from '@/lib/nfl-scoring/NflScoringPresets'
import { bridgeScoringKey } from '@/lib/nfl-scoring/scoringKeyBridge'
import { pointRule, providerNflPoints } from './providerNflPoints'
import type { NflPointRule } from '@/lib/nfl-scoring/nflPointRules'

/**
 * Imported NFL scoring → the native league's scoring store, AS CLOSELY AS IT CAN BE SCORED.
 *
 * Owner decision 2026-10-25: convert imported scoring as closely as we can, rather than refuse or
 * drop it. So, unlike `importedMlbScoring`, this is best-effort and never throws:
 *   - every source rule with an AllFantasy equivalent carries its exact value;
 *   - every AllFantasy rule the source does not award scores 0 (an import is the whole rule set);
 *   - a source rule with no equivalent is listed in `notScored` for the commissioner;
 *   - where several source rules share one AllFantasy rule (2-pt conversions, missed FGs, the 450+
 *     yards-allowed tiers) and their values differ, the rule is listed in `approximated`.
 *
 * The output is the commissioner panel's own store (`nfl_scoring_config.rules`, UI keys), which the
 * live scorer bridges to engine keys — so the panel shows exactly what will be scored and a later
 * edit there still wins.
 *
 * Source keys are Sleeper's vocabulary. Sleeper and Fantrax rules already use it; ESPN, Yahoo and
 * MFL rules are translated into it by `providerScoringRulesInSleeperKeys`. The table below was built
 * from the keys stored on all 493 imported Sleeper NFL leagues in production (2026-10-25).
 */

/** Sleeper rule key → NFL scoring panel key(s). Several entries may write one panel key. */
const SLEEPER_TO_PANEL: Readonly<Record<string, readonly string[]>> = {
  pass_yd: ['passing_yards'],
  pass_td: ['passing_td'],
  pass_fd: ['passing_first_down'],
  pass_2pt: ['passing_2pt'],
  pass_int: ['interception_thrown'],
  pass_int_td: ['pick_6_thrown'],
  pass_cmp: ['completion'],
  pass_inc: ['incomplete_pass'],
  pass_att: ['passing_attempt'],
  pass_sack: ['qb_sacked'],
  pass_cmp_40p: ['forty_yd_completion_bonus'],
  pass_td_40p: ['forty_yd_pass_td_bonus'],
  pass_td_50p: ['fifty_yd_pass_td_bonus'],
  bonus_pass_cmp_25: ['twenty_five_completions_bonus'],
  bonus_fd_qb: ['first_down_bonus_qb'],
  bonus_pass_yd_300: ['three_hundred_yd_pass_bonus'],
  bonus_pass_yd_400: ['four_hundred_yd_pass_bonus'],
  rush_yd: ['rushing_yards'],
  rush_td: ['rushing_td'],
  rush_fd: ['rushing_first_down'],
  rush_2pt: ['rushing_2pt'],
  rush_att: ['rush_attempt'],
  rush_40p: ['forty_yd_rush_bonus'],
  rush_td_40p: ['forty_yd_rush_td_bonus'],
  rush_td_50p: ['fifty_yd_rush_td_bonus'],
  bonus_rush_att_20: ['twenty_carries_bonus'],
  bonus_rush_rec_yd_100: ['one_hundred_combined_bonus'],
  bonus_rush_rec_yd_200: ['two_hundred_combined_bonus'],
  bonus_fd_rb: ['first_down_bonus_rb'],
  bonus_rush_yd_100: ['one_hundred_yd_rush_bonus'],
  bonus_rush_yd_200: ['two_hundred_yd_rush_bonus'],
  rec: ['reception'],
  rec_yd: ['receiving_yards'],
  rec_td: ['receiving_td'],
  rec_fd: ['receiving_first_down'],
  rec_2pt: ['receiving_2pt'],
  rec_tgt: ['target'],
  rec_40p: ['forty_yd_reception_bonus'],
  rec_td_40p: ['forty_yd_rec_td_bonus'],
  rec_td_50p: ['fifty_yd_rec_td_bonus'],
  rec_0_4: ['rec_0_4_bonus'],
  rec_5_9: ['rec_5_9_bonus'],
  rec_10_19: ['rec_10_19_bonus'],
  rec_20_29: ['rec_20_29_bonus'],
  rec_30_39: ['rec_30_39_bonus'],
  bonus_rec_rb: ['rec_bonus_rb'],
  bonus_rec_wr: ['rec_bonus_wr'],
  bonus_fd_wr: ['first_down_bonus_wr'],
  bonus_fd_te: ['first_down_bonus_te'],
  bonus_rec_yd_100: ['one_hundred_yd_rec_bonus'],
  bonus_rec_yd_200: ['two_hundred_yd_rec_bonus'],
  bonus_rec_te: ['te_premium'],
  fum: ['fumble'],
  fum_lost: ['fumble_lost'],
  fum_rec_td: ['off_fumble_recovery_td'],
  xpm: ['pat_made'],
  xpmiss: ['pat_missed'],
  fgm_0_19: ['fg_0_19'],
  fgm_20_29: ['fg_20_29'],
  fgm_30_39: ['fg_30_39'],
  fgm_40_49: ['fg_40_49'],
  fgm_50p: ['fg_50_plus'],
  fgm_50_59: ['fg_50_59'],
  fgm_60p: ['fg_60_plus'],
  fgmiss_0_19: ['fg_missed_0_19'],
  fgmiss_20_29: ['fg_missed_20_29'],
  fgmiss_30_39: ['fg_missed_30_39'],
  fgmiss_40_49: ['fg_missed_40_49'],
  fgmiss_50p: ['fg_missed_50_plus'],
  fgmiss_50_59: ['fg_missed_50_59'],
  fgmiss_60p: ['fg_missed_60_plus'],
  st_td: ['st_player_td'],
  st_ff: ['st_player_forced_fumble'],
  st_fum_rec: ['st_player_fumble_recovery'],
  kr_yd: ['st_player_kick_return_yards'],
  pr_yd: ['st_player_punt_return_yards'],
  def_st_ff: ['st_forced_fumble'],
  def_st_fum_rec: ['st_fumble_recovery'],
  def_st_tkl_solo: ['st_solo_tackle'],
  st_tkl_solo: ['st_player_solo_tackle'],
  kr_td: ['st_player_kick_return_td'],
  pr_td: ['st_player_punt_return_td'],
  bonus_rush_td_qb: ['rush_td_bonus_qb'],
  fgm: ['fg_made'],
  fgm_yds: ['fg_per_yard'],
  fgm_yds_over_30: ['fg_per_yard_over_30'],
  ff: ['dst_forced_fumble'],
  tkl_loss: ['dst_tackle_for_loss'],
  qb_hit: ['dst_qb_hit'],
  tkl: ['dst_tackle'],
  tkl_solo: ['dst_solo_tackle'],
  tkl_ast: ['dst_assisted_tackle'],
  sack_yd: ['dst_sack_yards'],
  int_ret_yd: ['dst_int_return_yards'],
  fum_ret_yd: ['dst_fumble_return_yards'],
  fg_ret_yd: ['dst_missed_fg_return_yards'],
  blk_kick_ret_yd: ['dst_blocked_kick_return_yards'],
  def_pass_def: ['dst_pass_defended'],
  def_forced_punts: ['dst_forced_punt'],
  def_3_and_out: ['dst_three_and_out'],
  def_4_and_stop: ['dst_fourth_down_stop'],
  pts_allow: ['dst_pts_per_pa'],
  yds_allow: ['dst_pts_per_ya'],
  idp_int_ret_yd: ['idp_int_return_yards'],
  idp_fum_ret_yd: ['idp_fumble_return_yards'],
  idp_sack_yd: ['idp_sack_yards'],
  bonus_sack_2p: ['idp_two_sack_bonus'],
  bonus_tkl_10p: ['idp_ten_tackle_bonus'],
  idp_pass_def_3p: ['idp_three_pass_defended_bonus'],
  bonus_def_int_td_50p: ['idp_fifty_yd_int_return_td_bonus'],
  bonus_def_fum_td_50p: ['idp_fifty_yd_fum_return_td_bonus'],
  sack: ['dst_sack'],
  int: ['dst_interception'],
  fum_rec: ['dst_fumble_recovery'],
  safe: ['dst_safety'],
  def_td: ['dst_td'],
  blk_kick: ['dst_blocked_kick'],
  def_st_td: ['dst_kick_return_td', 'dst_punt_return_td'],
  def_2pt: ['dst_2pt_return'],
  def_kr_yd: ['dst_kick_return_yards'],
  def_pr_yd: ['dst_punt_return_yards'],
  pts_allow_0: ['dst_pa_0'],
  pts_allow_1_6: ['dst_pa_1_6'],
  pts_allow_7_13: ['dst_pa_7_13'],
  pts_allow_14_20: ['dst_pa_14_20'],
  pts_allow_21_27: ['dst_pa_21_27'],
  pts_allow_28_34: ['dst_pa_28_34'],
  pts_allow_35p: ['dst_pa_35_plus'],
  yds_allow_0_100: ['dst_ya_0_99'],
  yds_allow_100_199: ['dst_ya_100_199'],
  yds_allow_200_299: ['dst_ya_200_299'],
  yds_allow_300_349: ['dst_ya_300_349'],
  yds_allow_350_399: ['dst_ya_350_399'],
  yds_allow_400_449: ['dst_ya_400_449'],
  yds_allow_450_499: ['dst_ya_450_499'],
  yds_allow_500_549: ['dst_ya_500_549'],
  yds_allow_550p: ['dst_ya_550_plus'],
  idp_tkl: ['idp_tackle'],
  idp_tkl_solo: ['idp_solo_tackle'],
  idp_tkl_ast: ['idp_assisted_tackle'],
  idp_tkl_loss: ['idp_tackle_for_loss'],
  idp_sack: ['idp_sack'],
  idp_qb_hit: ['idp_qb_hit'],
  idp_pass_def: ['idp_pass_defended'],
  idp_int: ['idp_interception'],
  idp_ff: ['idp_fumble_forced'],
  idp_fum_rec: ['idp_fumble_recovery'],
  idp_def_td: ['idp_td'],
  idp_safe: ['idp_safety'],
  idp_blk_kick: ['idp_blocked_kick'],
}

/**
 * Sleeper rules that FILL IN for a missing specific rule rather than map on their own: a league
 * that scores every missed FG the same uses `fgmiss`. It applies only to panel keys no specific
 * rule set.
 */
const FALLBACKS: Readonly<Record<string, readonly string[]>> = {
  fgmiss: ['fg_missed_0_19', 'fg_missed_20_29', 'fg_missed_30_39', 'fg_missed_40_49', 'fg_missed_50_plus'],
}

/** The stats that make a rule set recognisably NFL points scoring. Without one, convert nothing. */
const CORE_PANEL_KEYS = ['passing_yards', 'passing_td', 'rushing_yards', 'rushing_td', 'reception', 'receiving_yards', 'receiving_td']

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

const finite = (value: unknown): number | null => {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}

/** Readable name for a rule the commissioner is told about. */
function ruleLabel(key: string): string {
  return NFL_STAT_LABELS[key] ?? key.replace(/@/g, ' for ').replace(/_/g, ' ')
}

// Fleaflicker NFL category ids observed in contracts/fleaflicker/fixtures/rules.NFL.json.
// The same label can name different stats (e.g. interceptions thrown and caught).
const FLEA_NFL_KEYS: Record<string, string> = {
  3: 'pass_yd', 4: 'pass_2pt', 5: 'pass_td', 7: 'pass_int',
  22: 'rush_yd', 23: 'rush_2pt', 24: 'rush_td', 132: 'rush_fd',
  41: 'rec', 42: 'rec_yd', 43: 'rec_2pt', 44: 'rec_td', 131: 'rec_fd',
  26: 'fum', 27: 'fum_lost', 104: 'xpm', 105: 'xpmiss', 106: 'fgmiss',
  62: 'kr_yd', 63: 'kr_td', 66: 'pr_yd', 67: 'pr_td', 82: 'idp_tkl_ast', 83: 'idp_tkl_solo',
  124: 'idp_tkl_loss', 84: 'idp_int', 85: 'idp_sack', 86: 'idp_ff',
  87: 'idp_fum_rec', 88: 'idp_safe', 89: 'idp_def_td', 96: 'idp_pass_def',
}

function fleaflickerRules(details: unknown[], gaps: string[], extras: NflPointRule[]): Record<string, number> {
  // The flat map keeps only the last tier of a banded rule. Use the detail list
  // for the original bands, bonus vs rate and position eligibility.
  const groups = new Map<string, Record<string, unknown>[]>()
  for (const raw of details) {
    const row = record(raw)
    const id = String(row.statKey)
    groups.set(id, [...(groups.get(id) ?? []), row])
  }
  // Only collapse these to the combined weekly counter when all three roles
  // receive the same, unconditional award. A player can score in multiple roles.
  const conversions = ['4', '23', '43'].map(id => groups.get(id))
  const sharedConversion = conversions.every(rows => rows?.length === 1 &&
    !rows[0]!.positions && !rows[0]!.conditional && rows[0]!.pointsValue === conversions[0]?.[0]?.pointsValue)
  const out: Record<string, number> = {}
  for (const [id, rows] of groups) {
    const first = rows[0]!
    const value = finite(first.pointsValue)
    const key = FLEA_NFL_KEYS[id]
    const splitConversion = key?.endsWith('_2pt') && !sharedConversion
    if (!splitConversion && rows.length === 1 && value != null && !first.conditional && !first.positions) {
      if (key) {
        out[key] = value
        continue
      }
      if (id === '101') {
        for (const band of ['0_19', '20_29', '30_39', '40_49', '50p']) out['fgm_' + band] = value
        continue
      }
    }
    if (id === '41' && rows.length === 2 && rows.every(r => !r.conditional && Array.isArray(r.positions))) {
      const rates = new Map<string, number>()
      let overlap = false
      for (const row of rows) {
        const points = finite(row.pointsValue)
        if (points == null) continue
        for (const pos of row.positions as string[]) {
          if (rates.has(pos)) overlap = true
          rates.set(pos, points)
        }
      }
      const base = rates.get('WR')
      const te = rates.get('TE')
      if (!overlap && base != null && te != null && rates.has('RB') && rates.has('QB') &&
          [...rates].every(([pos, points]) => pos === 'TE' || points === base)) {
        out.rec = base
        out.bonus_rec_te = te - base
        continue
      }
    }
    const perPlay: Record<string, string> = {
      6: 'pass_td', 25: 'rush_td', 45: 'rec_td', 90: 'idp_td', 102: 'fgm', 106: 'fgmiss', 119: 'fumble_td',
    }
    const direct: Record<string, string> = {
      11: 'pass_rtg', 91: 'idp_blk_xp', 92: 'idp_blk_fg', 101: 'fgm', 118: 'fumble_td',
      125: 'def_2pt', 128: 'idp_int_ret_yd', 129: 'idp_fum_ret_yd', 136: 'idp_qb_hit',
    }
    for (const row of rows) {
      const points = finite(row.pointsValue)
      if (!points) continue
      const label = String(row.statName || 'Fleaflicker ' + id)
      const positions = Array.isArray(row.positions) ? row.positions.map(String) : []
      const min = finite(row.lower) ?? undefined
      const max = finite(row.upper) ?? undefined
      const bounded = min != null || max != null
      // Old snapshots discarded the actual thresholds. Never turn a conditional
      // award into an unrestricted one or assume a particular league's bands.
      if (!bounded && (row.conditional || ['11', '6', '25', '45', '90', '102', '119'].includes(id))) {
        gaps.push(label)
        continue
      }
      const panel = key && SLEEPER_TO_PANEL[key]?.[0]
      const stat = splitConversion ? key : bounded && perPlay[id] || direct[id] || (panel ? bridgeScoringKey(panel) : null)
      if (!stat || (min != null && max != null && min > max)) { gaps.push(label); continue }
      const mode = bounded && perPlay[id] ? 'play' : row.once ? 'once' : 'each'
      const dst = positions.some(p => ['D/ST', 'DEF', 'DST'].includes(p))
      const teamStat: Record<string, string> = {
        idp_tfl: 'def_tkl_loss', idp_solo: 'def_tkl_solo', idp_assist: 'def_tkl_ast', idp_fr: 'def_fr',
        idp_sack: 'def_sack', idp_td: 'def_td', idp_ff: 'def_ff', idp_pd: 'def_pass_def', idp_int: 'def_int',
        idp_safety: 'def_safety', idp_qb_hit: 'def_qb_hit',
        kr_td: 'def_kr_td', pr_td: 'def_pr_td', kr_yd: 'def_kr_yd', pr_yd: 'def_pr_yd',
      }
      const individual = positions.filter(p => !['D/ST', 'DEF', 'DST'].includes(p))
      if (dst) extras.push(pointRule(teamStat[stat] ?? stat, label, points, mode, min, max, ['DEF']))
      if (!dst || individual.length) extras.push(pointRule(stat, label, points, mode, min, max, individual))
    }
  }
  return out
}

type ImportedNflScoring = {
  pointRules?: NflPointRule[]
  /** The full panel store: every panel key, plus `te_premium` when the source awards it. */
  rules: Record<string, number>
  /** True when the source awards a tight-end reception bonus (the engine scores it only then). */
  enableTEPremium: boolean
  /** How many source rules carried over. */
  convertedCount: number
  /** Source rules that award points but have no AllFantasy equivalent yet — readable names. */
  notScored: string[]
  /** AllFantasy rules fed by several source rules that disagree — readable names. */
  approximated: string[]
}

/**
 * The native NFL scoring for an imported league, or null when the import holds no recognisable
 * NFL points rules (a category league, or no rules at all) — the preset the creator picked then
 * stays, unchanged.
 */
export function importedNflScoring(sourceSettings: unknown): ImportedNflScoring | null {
  const settings = record(sourceSettings)
  const scoring = record(settings.scoringSettings)
  if (/categor|roti/i.test(String(scoring.format ?? ''))) return null
  const notScored: string[] = []
  const pointRules: NflPointRule[] = []
  const sourceRules = record(settings.settings).fleaflicker && Array.isArray(scoring.rulesDetail)
    ? fleaflickerRules(scoring.rulesDetail, notScored, pointRules)
    : providerNflPoints(settings, scoring, pointRules, notScored)

  const rules: Record<string, number> = Object.fromEntries(NFL_STAT_KEYS.map((key) => [key, 0]))
  const set = new Set<string>()
  let convertedCount = pointRules.length

  for (const [key, raw] of Object.entries(sourceRules)) {
    const value = finite(raw)
    if (value == null) continue
    const panelKeys = SLEEPER_TO_PANEL[key]
    if (!panelKeys) {
      if (value !== 0 && !(key in FALLBACKS)) notScored.push(ruleLabel(key))
      continue
    }
    for (const panelKey of panelKeys) {
      rules[panelKey] = value
      set.add(panelKey)
    }
    convertedCount += 1
    // Kept in the panel either way; told about only when it awards points the engine cannot score.
    if (value !== 0 && panelKeys.every((panelKey) => !bridgeScoringKey(panelKey))) notScored.push(ruleLabel(panelKeys[0]!))
  }
  for (const [key, panelKeys] of Object.entries(FALLBACKS)) {
    const value = finite(sourceRules[key])
    if (value == null) continue
    let used = false
    for (const panelKey of panelKeys) {
      if (set.has(panelKey)) continue
      rules[panelKey] = value
      set.add(panelKey)
      used = true
    }
    if (used) convertedCount += 1
  }

  if (!pointRules.length && !CORE_PANEL_KEYS.some((key) => set.has(key))) return null

  const fantraxGaps = record(settings.fantrax_settings).scoringGaps
  if (Array.isArray(fantraxGaps)) for (const gap of fantraxGaps) if (typeof gap === 'string' && gap) notScored.push(gap)

  // Several panel keys collapse to one engine rule; a disagreement there is an approximation.
  const byEngine = new Map<string, Set<number>>()
  for (const panelKey of set) {
    const engineKey = bridgeScoringKey(panelKey)
    if (!engineKey) continue
    const values = byEngine.get(engineKey) ?? new Set<number>()
    values.add(rules[panelKey]!)
    byEngine.set(engineKey, values)
  }
  const approximated = [...byEngine.entries()]
    .filter(([, values]) => values.size > 1)
    .map(([engineKey]) => ENGINE_LABELS[engineKey] ?? engineKey)
    .sort()

  const enableTEPremium = (rules.te_premium ?? 0) !== 0
  if (!enableTEPremium) delete rules.te_premium
  return { rules, ...(pointRules.length ? { pointRules } : {}), enableTEPremium, convertedCount, notScored: [...new Set(notScored)].sort(), approximated }
}

const ENGINE_LABELS: Readonly<Record<string, string>> = {
  two_pt: '2-point conversions',
  fg_0_39: 'Field goals 0–39 yards',
  fg_50_plus: 'Field goals 50+ yards',
  fg_miss: 'Missed field goals',
  def_st_td: 'Return touchdowns',
  def_ya_450_plus: 'Yards allowed 450+',
}
