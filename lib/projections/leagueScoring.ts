/**
 * League-specific projected points, computed exactly from component stats.
 *
 * The whole reason this is possible: Sleeper's weekly projection payload is keyed
 * by the SAME stat names as a Sleeper league's `scoring_settings` — `rec`,
 * `rec_yd`, `pass_td`, `bonus_rec_te`, `fgm_40_49`, `pts_allow`, and so on. So a
 * league's own projected points are a dot product, not an approximation:
 *
 *     points = Σ  projection[stat] × scoring_settings[stat]
 *
 * A TE-premium league, a 6-point-passing-TD league and an IDP league each get a
 * different, CORRECT number from one ingested row. Nothing is inferred, scaled or
 * guessed — which is the only reason it is safe to put a projection in front of
 * someone at all.
 *
 * ⚠ NEVER DERIVE THIS FROM `pts_ppr`. A total has already collapsed the league's
 * scoring into someone else's rules; you cannot recover TE premium or 6-pt passing
 * TDs from it. Scaling a PPR total to "approximate" another format is exactly the
 * kind of invented number this module exists to avoid.
 */

import {
  ESPN_TEAM_DEFENSE_STAT_IDS,
  ESPN_TEAM_DEFENSE_SUMS,
  parsePointsAllowedRangeKey,
  resolveProviderScoringStatKey,
  type YahooCapturedStatCategory,
} from '@/lib/scoring-defaults/ScoringKeyAliasResolver'
import { fantraxScoringRules } from '@/lib/league-import/fantrax/fantraxScoring'
import type { FantraxLeagueInfo } from '@/lib/league-import/fantrax/fantraxApi'

/**
 * IDP naming variants — the same stat under two names.
 *
 * ⚠ THIS MAP IS LOAD-BEARING, NOT A TIDY-UP. Sleeper PROJECTS idp-prefixed keys
 * (`idp_sack`, `idp_int`) while leagues CONFIGURE the bare names (`sack`, `int`).
 *
 * Measured, not assumed: 54 of 120 production leagues score `sack`, `int`, `ff`
 * and `fum_rec` at non-zero weights. Without these aliases every one of those keys
 * resolves to null for every defensive player, contributing ZERO while the
 * projection still looks perfectly healthy — a silent, uniform undercount across
 * nearly half the leagues in the product.
 *
 * (`tkl` is aliased for the same reason, though in the leagues checked it happens
 * to be weighted 0 — which the zero-weight skip below handles correctly.)
 */
const STAT_ALIASES: Record<string, string[]> = {
  /*
   * ⚠ EVERY OFFENSIVE STAT LINE IN THE DATABASE WAS UNSCOREABLE UNTIL THESE EXISTED, AND THE
   * SYMPTOM LOOKED LIKE MISSING DATA RATHER THAN A NAMING MISMATCH.
   *
   * Leagues state scoring in Sleeper's vocabulary — `rec`, `rec_yd`, `rec_td`, `rush_yd`,
   * `pass_td`. The stat ingest writes nflverse's — `receptions`, `receiving_yards`,
   * `receiving_td`, `rushing_yards`, `passing_td`. Measured across 8,000 rows of the 2025
   * season: the seven Sleeper keys appear ZERO times each, while `receptions` appears 790 times
   * and `receiving_yards` 782. Nothing bridged them, so `computeLeagueProjectedPoints` matched
   * no key and returned null — which every caller correctly reported as "could not be projected",
   * and which read as a coverage gap in the feed rather than a vocabulary gap in this map.
   *
   * The IDP block below was written first and is exactly the same problem solved once already:
   * Sleeper PROJECTS `idp_sack` while leagues CONFIGURE `sack`. Offence simply never got the
   * same treatment, so defenders scored and skill players did not.
   */
  /*
   * ⚠ AND TWO MORE VOCABULARIES ARRIVED AFTER THAT, WITH THE SAME SYMPTOM. Measured on staging
   * 2026-09-16:
   *
   *   - Rolling Insights, in `AFProjectionSnapshot.adjustmentFactors.perGameRates` for every NFL
   *     row: `receiving_touchdowns`, `rushing_touchdowns`, `passing_touchdowns`,
   *     `passing_interceptions`, `fumbles`, `fumbles_lost`, `two_point_conversion_*_succeeded`.
   *     Scored before these existed, touchdowns, interceptions, fumbles and two-point
   *     conversions all landed in `unusedProjectedStats`: Josh Allen's rates read 14.19 per game
   *     in a real full-PPR league against AF's own 23.26.
   *   - CFBD, in the same field for every NCAAF row, which is what `lookupNcaafProjections` hands
   *     to college surfaces as `componentStats`: `receiving.REC`, `passing.TD`, `fumbles.LOST`, …
   *     NOT ONE of those matched any league key, so every college line returned null.
   *
   * The dotted CFBD names are namespaced by category, which is what makes `passing.INT` safe to
   * bridge here when a bare `interceptions` is not (see `int` below).
   *
   * 🛑 `interception` (SINGULAR) IS DELIBERATELY ABSENT. `lib/schedule-stats/StatNormalizationService`
   * renames BOTH `pass_int` and `int` to it, so in `player_game_stats.normalized_stat_map` one
   * name holds a quarterback's thrown interceptions and a defender's caught ones (2025: 380 on
   * 281 passer rows, 380 on 273 others). It is not a spelling of either stat, and aliasing it to
   * one would score the other with the wrong sign. The fix belongs in that normalizer.
   *
   * ⚠ RI's `sacks` IS ABSENT FOR THE SAME REASON: on a quarterback's row it is sacks TAKEN.
   */
  rec: ['receptions', 'receiving.REC'],
  rec_yd: ['receiving_yards', 'receiving.YDS'],
  rec_td: ['receiving_td', 'receiving_touchdowns', 'receiving.TD'],
  rush_yd: ['rushing_yards', 'rushing.YDS'],
  rush_td: ['rushing_td', 'rushing_touchdowns', 'rushing.TD'],
  rush_att: ['rushing_attempts', 'rushing.CAR'],
  pass_yd: ['passing_yards', 'passing.YDS'],
  pass_td: ['passing_td', 'passing_touchdowns', 'passing.TD'],
  pass_att: ['passing_attempts', 'passing.ATT'],
  pass_cmp: ['completions', 'passing.COMPLETIONS'],
  /*
   * Thrown interceptions only. RI prefixes them (`passing_interceptions`) and CFBD files them under
   * `passing.`; both are unambiguous. RI's bare `interceptions` is the DEFENSIVE stat, nflverse's is
   * the thrown one — the same spelling with opposite meanings, so it is bridged in neither direction.
   */
  pass_int: ['passing_interceptions', 'passing.INT'],
  fum: ['fumbles', 'fumbles.FUM'],
  fum_lost: ['fumbles_lost', 'fumbles.LOST'],
  pass_2pt: ['two_point_conversion_pass_succeeded'],
  rush_2pt: ['two_point_conversion_rush_succeeded'],
  rec_2pt: ['two_point_conversion_reception_succeeded'],

  /*
   * ⚠ `int` IS NOT ALIASED TO `interceptions` AND MUST NOT BE. In a league's scoring `int` is a
   * DEFENDER catching one; in an offensive feed `interceptions` is a quarterback throwing one.
   * Bridging them would pay a QB defensive points for his own turnovers. The defensive key keeps
   * its `idp_int` alias and the offensive one is spelled `pass_int`, which the data carries
   * natively where it carries it at all.
   */
  tkl: ['idp_tkl'],
  tkl_ast: ['idp_tkl_ast'],
  tkl_solo: ['idp_tkl_solo'],
  tkl_loss: ['idp_tkl_loss'],
  sack: ['idp_sack'],
  sack_yd: ['idp_sack_yd'],
  // `dst_interception` is a TEAM DEFENSE's pick as `player_game_stats` stores it since the
  // normalizer stopped folding it into `interception` (see StatNormalizationService).
  int: ['idp_int', 'dst_interception'],
  ff: ['idp_ff'],
  fum_rec: ['idp_fum_rec'],
  pass_def: ['idp_pass_def'],
  qb_hit: ['idp_qb_hit'],
  safe: ['idp_safe'],
  int_ret_yd: ['idp_int_ret_yd'],
  fum_ret_yd: ['idp_fum_ret_yd'],

  /*
   * ⚠ THE SAME VOCABULARY GAP AGAIN, AND FOR KICKERS IT HITS THE BIGGEST KEYS THEY HAVE.
   *
   * Measured on production 2026-08-29 over 4,482 kicker game rows (2019-2025) and the
   * scoring settings of all 115 leagues. Leagues configure Sleeper's spelling; the stat
   * ingest writes a different one for exactly three keys, and the two NEVER co-occur:
   *
   *   scoring key   leagues   normalized map carries   rows   both spellings
   *   xpm             68        pat_made               3296        0
   *   xpmiss          67        pat_missed              421        0
   *   fgm_40_49       62        fg_40_49               1353        0
   *
   * Unaliased, all three matched nothing and contributed ZERO — so in ~60% of leagues a
   * kicker's extra points (2-3 per game, his single largest component) and his most common
   * field-goal bucket were silently absent while the projection reported itself healthy.
   *
   * ⚠ ONLY THESE THREE. The vocabulary is MIXED rather than uniformly wrong: `fgm_0_19`
   * (26 rows), `fgm_20_29`, `fgm_30_39`, `fgm_50p` (842) and `fgmiss` are already written in
   * Sleeper's spelling and need nothing. Aliasing them anyway would be harmless today and a
   * trap tomorrow — it would assert a rename that the data does not perform.
   *
   * ⚠ `fgm_50_59` IS NOT ALIASED TO `fgm_50p` even though it looks like a finer bucket of it.
   * An alias picks an ALTERNATIVE SPELLING, not a subset to sum: a row carrying both would
   * double-count the same kick. `fgm_50p` is already present natively where it applies.
   */
  xpm: ['pat_made', 'kicking.XPM'],
  xpmiss: ['pat_missed'],
  fgm_40_49: ['fg_40_49'],
  // CFBD carries only a college kicker's totals, no distance buckets; a league scoring flat `fgm` can use them.
  fgm: ['kicking.FGM'],
}

export type LeagueScoringResult = {
  /** Projected points under this league's own scoring. */
  points: number
  /** Stat keys that contributed, with their point contribution. */
  contributions: Record<string, number>
  /**
   * How much of the league's scoring rulebook this projection could actually
   * speak to — see `coverage` below for why this is reported rather than hidden.
   */
  coverage: {
    scoredKeys: number
    matchedKeys: number
    /**
     * Scoring keys with no projected stat behind them.
     *
     * ⚠ MOSTLY BENIGN — DO NOT READ THIS AS AN ERROR RATE. A wide receiver has no
     * projected `pass_td`, `fgm_40_49` or `idp_sack`, so a WR in a 128-key IDP
     * league legitimately matches ~9 keys. Low match counts are the normal case,
     * not a defect. `unusedProjectedStats` below is the field that actually
     * indicates something is wrong.
     */
    unmatched: string[]
    /**
     * Projected stats with a real non-zero value that NO scoring key consumed.
     *
     * ⚠ THIS IS THE ALIAS-GAP DETECTOR, AND THE ONLY COVERAGE SIGNAL WORTH
     * ALERTING ON. If a player is projected for 6.2 tackles and the league scores
     * `tkl`, but nothing consumed `idp_tkl`, those points vanish silently and the
     * projection still looks perfectly healthy. Anything appearing here is either a
     * naming variant needing an alias, or a stat this league genuinely does not
     * score — and the two are worth telling apart.
     */
    unusedProjectedStats: string[]
  }
}

/** Stats that are never scoring inputs — totals, ranks and metadata. */
const NON_SCORING_STATS = new Set([
  'adp_dd_ppr',
  'pos_adp_dd_ppr',
  'pts_ppr',
  'pts_half_ppr',
  'pts_std',
  'gp',
  'gms_active',
  'cmp_pct',
  'pos_rank_ppr',
  'pos_rank_std',
  'pos_rank_half_ppr',
  // Another vendor's already-scored total, carried beside the components in AF's `perGameRates`.
  'DK_fantasy_points',
  'DK_fantasy_points_per_game',
])

function readNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/**
 * Resolve a league scoring key to the projection value behind it, following
 * aliases when the direct name is absent.
 *
 * 🛑 AN ALIAS THE RULEBOOK SCORES UNDER ITS OWN NAME IS NOT AN ALIAS FOR THIS LEAGUE. In a Sleeper
 * rulebook `sack` / `int` / `ff` / `fum_rec` / `safe` are TEAM-defense rules and `idp_sack` /
 * `idp_int` / … are the individual-defender ones. The bare → `idp_*` bridge exists for rulebooks
 * that carry only the bare key; when the rulebook carries the twin as well, following the bridge
 * pays one individual stat twice — the D/ST weight here and the IDP weight under its own key.
 * Measured on staging 2026-09-16: 26 of 43 IDP leagues weight both, and a real rulebook
 * (sack 1, idp_sack 3) scored one IDP sack as 4.
 *
 * Presence, not weight, decides: a rulebook that writes `idp_sack: 0` has said individual sacks
 * are worth nothing, and the D/ST weight must not bring them back. A direct key is never affected
 * — a team-defense line carries `sack` itself and scores through it as before.
 */
function projectedValueFor(
  scoringKey: string,
  projection: Record<string, unknown>,
  scoringSettings: Record<string, unknown>
): number | null {
  const direct = readNumber(projection[scoringKey])
  if (direct != null) return direct
  /*
   * A points-allowed RANGE (an ESPN bucket — see `ESPN_TEAM_DEFENSE_STAT_ID_TO_SLEEPER_KEY`) is 1 when
   * the projected points allowed fall in it, else 0. Integer edges read as half-open on the reals,
   * [lo, hi + 1), so a projected 17.5 is in 14–17 and 18.0 is in 18–21: every value lands in exactly
   * one bucket. No raw `pts_allow` on the line (anyone who is not a defence) means unmatched, not 0.
   */
  const range = parsePointsAllowedRangeKey(scoringKey)
  if (range) {
    const allowed = readNumber(projection.pts_allow)
    if (allowed == null) return null
    return allowed >= range.lo && (range.hi == null || allowed < range.hi + 1) ? 1 : 0
  }
  for (const alias of STAT_ALIASES[scoringKey] ?? []) {
    if (Object.prototype.hasOwnProperty.call(scoringSettings, alias)) continue
    const v = readNumber(projection[alias])
    if (v != null) return v
  }
  return null
}

/**
 * Compute a league's projected points from component stats.
 *
 * ⚠ AN UNMATCHED KEY CONTRIBUTES ZERO, AND THAT IS USUALLY CORRECT — but not
 * always, which is why `coverage` comes back with the number instead of being
 * swallowed. Most unmatched keys are events nobody projects because their expected
 * value really is ~0 (`st_ff`, `def_st_td`, `fum_rec_td`, `pts_allow_0`); treating
 * those as 0 is right. But an unmatched key can also mean a naming variant we have
 * not aliased, and that would quietly suppress real points. The caller can see the
 * difference; a bare number could not.
 */
export function computeLeagueProjectedPoints(
  projection: Record<string, unknown> | null | undefined,
  scoringSettings: Record<string, unknown> | null | undefined
): LeagueScoringResult | null {
  if (!projection || typeof projection !== 'object') return null
  if (!scoringSettings || typeof scoringSettings !== 'object') return null

  const contributions: Record<string, number> = {}
  const unmatched: string[] = []
  const consumed = new Set<string>()
  let points = 0
  let matchedKeys = 0
  let scoredKeys = 0

  for (const [key, rawWeight] of Object.entries(scoringSettings)) {
    const weight = readNumber(rawWeight)
    // A zero weight is not a gap — the league scores that stat at nothing on
    // purpose, so it belongs in neither the matched nor the unmatched count.
    if (weight == null || weight === 0) continue
    scoredKeys++

    const value = projectedValueFor(key, projection, scoringSettings)
    if (value == null) {
      unmatched.push(key)
      continue
    }

    matchedKeys++
    consumed.add(key)
    for (const alias of STAT_ALIASES[key] ?? []) consumed.add(alias)
    const contribution = value * weight
    if (contribution !== 0) contributions[key] = contribution
    points += contribution
  }

  /*
   * ⚠ ZERO MATCHED KEYS IS NOT A ZERO-POINT PROJECTION — IT IS NO PROJECTION.
   * Caught on real data: a production league carried only two non-zero scoring
   * keys, matched none of them, and this function happily returned 0.00 points —
   * which renders as a confident "this player will score nothing" rather than as
   * "we cannot score this league". Returning null forces the caller to say the
   * latter.
   */
  if (matchedKeys === 0) return null

  /*
   * 🛑 A TEAM DEFENCE WITH AN UNTRANSLATED ESPN DEFENCE RULE IS REFUSED, NOT PRICED LOW.
   * Everywhere else an unmatched key contributes zero and that is usually right (see above). For a
   * D/ST it is not: an ESPN league that scores, say, fumble recoveries under unequal weights we could
   * not translate would price the defence with those points silently missing — a confident number
   * that is simply wrong. Only ESPN ids actually seen on D/ST rows count (an offence-only rule left
   * untranslated says nothing about a defence), and only on a defensive line (raw points or yards
   * allowed present). Owner's call, 2026-11-17: refuse a D/ST rather than under-price it.
   */
  const isDefenseLine = readNumber(projection.pts_allow) != null || readNumber(projection.yds_allow) != null
  if (
    isDefenseLine &&
    unmatched.some((key) => {
      const m = /^espn_stat_(\d+)$/.exec(key)
      return m != null && ESPN_TEAM_DEFENSE_STAT_IDS.has(m[1])
    })
  ) {
    return null
  }

  const unusedProjectedStats = Object.entries(projection)
    .filter(([k, v]) => {
      if (consumed.has(k) || NON_SCORING_STATS.has(k)) return false
      const n = readNumber(v)
      return n != null && n !== 0
    })
    .map(([k]) => k)

  return {
    // Two decimals: the inputs are themselves projections carrying far more
    // precision than they earn, and printing 17.482913 implies a certainty the
    // underlying model does not have.
    points: Math.round(points * 100) / 100,
    contributions,
    coverage: { scoredKeys, matchedKeys, unmatched, unusedProjectedStats },
  }
}

/** Yahoo JSON collections arrive as arrays OR `{0:…,1:…,count}` objects; yield the items either way. */
function yahooCollectionItems(source: unknown): unknown[] {
  if (Array.isArray(source)) return source
  if (source && typeof source === 'object') {
    return Object.entries(source as Record<string, unknown>)
      .filter(([k]) => k !== 'count')
      .map(([, v]) => v)
  }
  return []
}

/** Merge a Yahoo entity that may be a plain object or an array of fragment objects. */
function mergeYahooFragments(entity: unknown): Record<string, unknown> {
  if (Array.isArray(entity)) {
    const fragments = Array.isArray(entity[0]) ? entity[0] : entity
    const merged: Record<string, unknown> = {}
    for (const fragment of fragments) {
      if (fragment && typeof fragment === 'object' && !Array.isArray(fragment)) {
        Object.assign(merged, fragment)
      }
    }
    return merged
  }
  if (entity && typeof entity === 'object') return { ...(entity as Record<string, unknown>) }
  return {}
}

/**
 * Pull `stat_id → {name, displayName, positionType}` out of the RAW Yahoo
 * settings the import persisted at `settings.yahoo_settings` (see
 * YahooAdapter). Absent or foreign shapes yield an empty map — the bridge then
 * simply translates nothing for Yahoo, and the rulebook stays honestly
 * uncomputable rather than wrong.
 */
export function extractYahooStatCategories(yahooSettings: unknown): Map<string, YahooCapturedStatCategory> {
  const out = new Map<string, YahooCapturedStatCategory>()
  const root = Array.isArray(yahooSettings)
    ? (yahooSettings as unknown[]).find(
        (f) => f && typeof f === 'object' && 'stat_categories' in (f as Record<string, unknown>)
      )
    : yahooSettings
  if (!root || typeof root !== 'object') return out
  const categories = (root as Record<string, unknown>).stat_categories
  const stats =
    categories && typeof categories === 'object'
      ? (categories as Record<string, unknown>).stats
      : null
  for (const wrapper of yahooCollectionItems(stats)) {
    const stat = mergeYahooFragments(
      wrapper && typeof wrapper === 'object' && 'stat' in (wrapper as Record<string, unknown>)
        ? (wrapper as Record<string, unknown>).stat
        : wrapper
    )
    const statId = stat.stat_id != null ? String(stat.stat_id) : ''
    if (!statId) continue
    out.set(statId, {
      name: typeof stat.name === 'string' ? stat.name : null,
      displayName: typeof stat.display_name === 'string' ? stat.display_name : null,
      positionType: typeof stat.position_type === 'string' ? stat.position_type : null,
    })
  }
  return out
}

/**
 * ESPN/Yahoo rulebooks are captured at import under provider-namespaced keys
 * (`espn_stat_<id>` / `yahoo_stat_<id>`) inside the settings snapshot
 * (`settings.scoringSettings.rules` — see canonicalImportNormalizer), which no
 * projection could ever consume: none of those keys matches a projected stat.
 * This bridge translates the VERIFIABLE ones to Sleeper projection keys.
 * Untranslatable non-null rules are KEPT under their provider key on purpose —
 * `computeLeagueProjectedPoints` then reports them in `coverage.unmatched`
 * instead of silently pretending the league scores fewer stats than it does.
 * Returns null when nothing translated (no invented rulebook; Sleeper-keyed
 * and native snapshots fall through to the legacy path unchanged).
 */
/**
 * `statKey -> statName` from the canonical normalizer's `rulesDetail` list.
 *
 * ⚠ A POSITION-QUALIFIED KEY (`rec@TE`) IS ALSO INDEXED UNDER ITS BARE STAT KEY, because the flat
 * `rules` map this feeds is keyed on whichever form the normalizer wrote. Losing the name for a
 * position-dependent rule would leave exactly the MFL leagues that motivated `positions` — the
 * ones pricing a reception differently per position — as the ones still untranslated.
 */
function extractProviderStatNames(scoringSettings: unknown): Map<string, string> {
  const out = new Map<string, string>()
  if (!scoringSettings || typeof scoringSettings !== 'object' || Array.isArray(scoringSettings)) return out
  const detail = (scoringSettings as Record<string, unknown>).rulesDetail
  if (!Array.isArray(detail)) return out

  for (const entry of detail) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const row = entry as Record<string, unknown>
    const key = typeof row.statKey === 'string' ? row.statKey.trim() : ''
    const name = typeof row.statName === 'string' ? row.statName.trim() : ''
    if (!key || !name) continue
    if (!out.has(key)) out.set(key, name)
    const positions = Array.isArray(row.positions) ? row.positions : []
    for (const p of positions) {
      const qualified = `${key}@${String(p).trim().toUpperCase()}`
      if (!out.has(qualified)) out.set(qualified, name)
    }
  }
  return out
}

/**
 * A provider-captured rulebook (ESPN / Yahoo / MFL) translated into Sleeper's key vocabulary, or
 * null when nothing translated (Sleeper and Fantrax rules already use that vocabulary). Exported for
 * the native-league scoring carry-over (`importedNflScoring`).
 */
export function providerScoringRulesInSleeperKeys(s: Record<string, unknown>): Record<string, unknown> | null {
  return bridgeProviderScoringRules(s)
}

function bridgeProviderScoringRules(s: Record<string, unknown>): Record<string, unknown> | null {
  const snapshot = s.scoringSettings
  const rules =
    snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
      ? (snapshot as Record<string, unknown>).rules
      : null
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) return null

  const yahooStatCategoriesById = extractYahooStatCategories(s.yahoo_settings)
  /*
   * 🛑 MFL RULES ARE RESOLVABLE ONLY BY NAME, AND THE NAME IS NOT IN `rules`.
   * `resolveProviderScoringStatKey` refuses to translate an `mfl_stat_<code>` from the code —
   * deliberately, because no evidence base for an MFL code table exists and a guessed key
   * "silently mis-scores every player in the league". It takes the name instead, and this
   * function never passed one, so every MFL league fell through untranslated while the map
   * written for it sat unreachable.
   *
   * The flat `rules` map cannot carry the name (it is `stat_key -> points` by construction), so
   * it comes off `rulesDetail`, the typed list the canonical normalizer keeps alongside it for
   * exactly this reason.
   *
   * ⚠ ABSENT STAYS UNRESOLVED. A rule with no name passes `null` and keeps its provider key, so
   * it surfaces in `coverage.unmatched` rather than being guessed at — same bar as before, now
   * reachable.
   */
  const mflStatNamesByKey = extractProviderStatNames(s.scoringSettings)
  const ruleMap = rules as Record<string, unknown>
  const bridged: Record<string, unknown> = {}
  let translated = 0

  /*
   * ESPN D/ST ids that are SUMS of Sleeper keys (`ESPN_TEAM_DEFENSE_SUMS`), applied before single ids.
   * Only when every id in the sum carries the SAME non-zero weight is scoring the Sleeper key(s) at
   * that weight the same thing as scoring the ESPN ids; partial or unequal weights cannot be split
   * back apart, so they stay untranslated and the defence is refused downstream.
   */
  const consumedBySum = new Set<string>()
  const keysFromSums = new Set<string>()
  for (const sum of ESPN_TEAM_DEFENSE_SUMS) {
    const weights = sum.espn.map((id) => readNumber(ruleMap[`espn_stat_${id}`]))
    const scored = weights.filter((w): w is number => w != null && w !== 0)
    if (scored.length === 0) continue
    if (scored.length !== sum.espn.length || scored.some((w) => w !== scored[0])) continue
    for (const key of sum.sleeper) {
      bridged[key] = scored[0]
      keysFromSums.add(key)
    }
    for (const id of sum.espn) consumedBySum.add(`espn_stat_${id}`)
    translated++
  }

  for (const [key, value] of Object.entries(ruleMap)) {
    if (consumedBySum.has(key)) continue
    const weight = readNumber(value)
    if (weight == null) continue
    const canonical = resolveProviderScoringStatKey(key, {
      yahooStatCategoriesById,
      mflStatName: mflStatNamesByKey.get(key) ?? null,
    })
    if (canonical && keysFromSums.has(canonical)) {
      /* A single id onto a key a sum already scores (ESPN 94 beside 103+104) would count those
         touchdowns twice. A zero says nothing; a real weight stays untranslated and is refused. */
      if (weight !== 0) bridged[key] = weight
      continue
    }
    if (canonical) {
      translated++
      /* Two ids can name one key (41 and 53 are both receptions; 89 and 188 one bucket). A zero
         must not erase the other's real weight just by coming later in the object. */
      if (weight === 0 && readNumber(bridged[canonical]) != null && readNumber(bridged[canonical]) !== 0) continue
      bridged[canonical] = weight
    } else {
      bridged[key] = weight
    }
  }
  return translated > 0 ? bridged : null
}

/**
 * Why a league-scored projection cannot be shown. One sentence for every surface that refuses
 * for this reason, so two tabs of one league cannot explain the same gap differently.
 */
export const NO_LEAGUE_SCORING_REASON =
  'we hold no scoring settings for this league, and a generic projection would not be yours'

/**
 * Whether extracted settings carry at least one rule the engine can apply.
 *
 * ⚠ A TRUTHY SETTINGS OBJECT IS NOT A RULEBOOK. Eight production leagues store metadata —
 * `{rules, sport, preset, modifiers, …}` with an empty nested `rules` — which
 * `extractScoringSettings` returns as-is (see `lib/core-app/playerImpact.ts`). Every player then
 * prices to null, and a caller that checks presence alone reports "no projection" for what is
 * really "no rules". Only a finite, non-zero weight counts, matching the engine's own loop.
 */
export function hasScoringRules(scoringSettings: Record<string, unknown> | null | undefined): boolean {
  if (!scoringSettings || typeof scoringSettings !== 'object') return false
  return Object.values(scoringSettings).some((w) => {
    const n = readNumber(w)
    return n != null && n !== 0
  })
}

/**
 * Pull `scoring_settings` out of a stored `League.settings` snapshot.
 *
 * Returns null rather than an empty object when absent: an empty rulebook would
 * score every player at exactly 0.00, which renders as a real projection of zero
 * instead of as "we do not have this league's scoring".
 */
export function extractScoringSettings(
  leagueSettings: unknown
): Record<string, unknown> | null {
  if (!leagueSettings || typeof leagueSettings !== 'object') return null
  const s = leagueSettings as Record<string, unknown>
  const stored = storedScoringSettings(s)
  /*
   * 🛑 A FANTRAX LEAGUE WITH NO STORED RULES STILL HAS ITS RULES (2026-11-19). The import kept Fantrax's own
   * `fantrax_settings.scoringSystem` while `scoringSettings.rules` came out empty, so this returned nothing usable and
   * every projection, My Team's "0 of 16 starters priced" and the league's matchup projections with it, read as
   * unscorable on a league whose scoring was sitting in the row. Read through `fantraxScoringRules` — the converter
   * the import and the trade context already use — only when the stored rules give nothing, so a rulebook that
   * exists always wins.
   */
  if (hasScoringRules(stored)) return stored
  return fantraxStoredRules(s) ?? hostedNflPanelRules(s) ?? stored
}

/**
 * The scoring panel's key for a stat, in the vocabulary this file scores (`rec`, `pass_yd`, ...).
 * Only stats a projection can carry; kicking and team-defense buckets have no projection to price.
 * The IDP keys need no entry: the projection already carries them under the panel's own names
 * (`COMPONENT_RULE_KEYS` in lib/af-projections/idpScoring.ts).
 */
const HOSTED_NFL_PANEL_TO_RULE: Readonly<Record<string, string>> = {
  passing_yards: 'pass_yd',
  passing_td: 'pass_td',
  interception_thrown: 'pass_int',
  passing_2pt: 'pass_2pt',
  passing_attempt: 'pass_att',
  completion: 'pass_cmp',
  rushing_yards: 'rush_yd',
  rushing_td: 'rush_td',
  rushing_2pt: 'rush_2pt',
  rush_attempt: 'rush_att',
  reception: 'rec',
  receiving_yards: 'rec_yd',
  receiving_td: 'rec_td',
  receiving_2pt: 'rec_2pt',
  fumble: 'fum',
  fumble_lost: 'fum_lost',
  // Kicking. Priced from a kicker's own makes by distance (lib/af-projections/nflSpecialistRates.ts).
  fg_0_19: 'fgm_0_19',
  fg_20_29: 'fgm_20_29',
  fg_30_39: 'fgm_30_39',
  fg_40_49: 'fgm_40_49',
  fg_50_plus: 'fgm_50p',
  pat_made: 'xpm',
  pat_missed: 'xpmiss',
}

/**
 * The scoring panel's team-defense keys, in the vocabulary a team defense's rate is carried in.
 *
 * 🛑 KEPT OUT OF THE MAP ABOVE ON PURPOSE. `sack`, `int` and `fum_rec` are also what an individual
 * defender's stats alias to (`STAT_ALIASES`), so putting a team-defense weight under them in the
 * league's general rules would pay a linebacker the team defense's points on top of his own. These
 * rules are applied to a team-defense line only (`scoreTeamDefenseRate`).
 */
const HOSTED_NFL_PANEL_TO_DEFENSE_RULE: Readonly<Record<string, string>> = {
  dst_sack: 'sack',
  dst_interception: 'int',
  dst_fumble_recovery: 'fum_rec',
  dst_safety: 'safe',
  dst_blocked_kick: 'blk_kick',
  dst_td: 'def_td',
  dst_kick_return_td: 'def_st_td',
  dst_pa_0: 'pts_allow_0',
  dst_pa_1_6: 'pts_allow_1_6',
  dst_pa_7_13: 'pts_allow_7_13',
  dst_pa_14_20: 'pts_allow_14_20',
  dst_pa_21_27: 'pts_allow_21_27',
  dst_pa_28_34: 'pts_allow_28_34',
  dst_pa_35_plus: 'pts_allow_35p',
}

/** The scoring panel's team-defense rules for a league AllFantasy hosts, or null when it holds none. */
function hostedTeamDefenseRules(s: Record<string, unknown>): Record<string, unknown> | null {
  const config = s.nfl_scoring_config
  const panel = config && typeof config === 'object' && !Array.isArray(config) ? (config as Record<string, unknown>).rules : null
  if (!panel || typeof panel !== 'object' || Array.isArray(panel)) return null
  const out: Record<string, number> = {}
  for (const [key, rule] of Object.entries(HOSTED_NFL_PANEL_TO_DEFENSE_RULE)) {
    const weight = readNumber((panel as Record<string, unknown>)[key])
    if (weight != null) out[rule] = weight
  }
  return hasScoringRules(out) ? out : null
}

/**
 * A team defense's points for one week's line (`teamDefenseWeekLine`) in this league's scoring, or null when the
 * league's rules cannot price it. The rules are picked as in `scoreTeamDefenseRate`; the raw points allowed stay on the
 * line, because an ESPN range rule buckets them.
 */
export function scoreTeamDefenseLine(line: Record<string, number>, leagueSettings: unknown): number | null {
  if (!leagueSettings || typeof leagueSettings !== 'object') return null
  const rules = hostedTeamDefenseRules(leagueSettings as Record<string, unknown>) ?? extractScoringSettings(leagueSettings)
  const scored = computeLeagueProjectedPoints(line, rules)
  return scored && Number.isFinite(scored.points) ? scored.points : null
}

/**
 * A team defense's projected points from its per-game rate, in this league's scoring, or null when
 * the league's rules cannot price it.
 *
 * A league AllFantasy hosts is scored from the scoring panel's store, so that store decides when it
 * holds team-defense rules; otherwise the league's stored rulebook is used as it is (an imported
 * league's is already in this vocabulary).
 */
export function scoreTeamDefenseRate(perGame: Record<string, number>, leagueSettings: unknown): number | null {
  if (!leagueSettings || typeof leagueSettings !== 'object') return null
  const s = leagueSettings as Record<string, unknown>
  const rules = hostedTeamDefenseRules(s) ?? storedScoringSettings(s)
  // The raw points allowed is not a scoring stat here: the buckets carry it, as how often each happens.
  const { pts_allow: _raw, ...line } = perGame
  const scored = computeLeagueProjectedPoints(line, rules)
  return scored && Number.isFinite(scored.points) ? scored.points : null
}

/**
 * A league AllFantasy hosts keeps its NFL rules in `settings.nfl_scoring_config.rules`, the store
 * the commissioner's scoring panel saves and live scoring reads (lib/redraft/leagueScoringRules.ts).
 *
 * 🛑 SOME HOSTED LEAGUES HAVE THEIR RULES ONLY THERE (production, 2026-11-22: five NFL leagues, a
 * zombie league among them, with `scoringSettings: { rules: [], preset: 'fb_half_ppr', ... }`).
 * This file read `scoringSettings` alone, found no rule, and every projection in the league came
 * back empty: a dash beside every player on Team, Matchup and Players, while the same league
 * scored its games correctly. Read only when nothing else gives a rule, so a stored rulebook wins.
 */
function hostedNflPanelRules(s: Record<string, unknown>): Record<string, unknown> | null {
  const config = s.nfl_scoring_config
  const rules = config && typeof config === 'object' && !Array.isArray(config) ? (config as Record<string, unknown>).rules : null
  return projectionRulesFromNflPanelRules(rules)
}

/**
 * The scoring panel's rules (`passing_yards`, `reception`, ...) in the vocabulary projections are
 * scored in (`pass_yd`, `rec`, ...), or null when they carry no rule a projection can use. Also what
 * league creation writes into `scoringSettings.rules`, so a new league stores a rulebook where every
 * reader looks (lib/league-creation/LeagueBootstrapOrchestrator.ts).
 */
export function projectionRulesFromNflPanelRules(rules: unknown): Record<string, number> | null {
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) return null
  const out: Record<string, number> = {}
  for (const [key, raw] of Object.entries(rules as Record<string, unknown>)) {
    const weight = readNumber(raw)
    if (weight == null) continue
    const rule = HOSTED_NFL_PANEL_TO_RULE[key] ?? (key.startsWith('idp_') ? key : null)
    if (rule) out[rule] = weight
  }
  return hasScoringRules(out) ? out : null
}

/**
 * The league's rules from Fantrax's own scoring system, in Sleeper's vocabulary (`fantraxScoringRules`), or null when
 * the settings carry none. A category league converts to no rules and stays null.
 *
 * ⚠ BEST-EFFORT, AS THE IMPORT IS: a per-position rule Fantrax states (other than the tight-end reception premium)
 * has no slot here and is left out, exactly as `fantraxScoringRules` reports in its gaps.
 */
function fantraxStoredRules(s: Record<string, unknown>): Record<string, unknown> | null {
  const fantrax = s.fantrax_settings
  const system = fantrax && typeof fantrax === 'object' ? (fantrax as Record<string, unknown>).scoringSystem : null
  if (!system || typeof system !== 'object' || !Array.isArray((system as Record<string, unknown>).scoringCategorySettings)) return null
  const { rules } = fantraxScoringRules({ scoringSystem: system } as unknown as FantraxLeagueInfo)
  const out: Record<string, number> = {}
  for (const r of rules) if (typeof r.points_value === 'number' && Number.isFinite(r.points_value)) out[r.stat_key] = r.points_value
  return hasScoringRules(out) ? out : null
}

function storedScoringSettings(s: Record<string, unknown>): Record<string, unknown> | null {
  // Provider-captured rulebooks (ESPN/Yahoo) translate first; anything else
  // falls through to the original behavior untouched.
  const bridged = bridgeProviderScoringRules(s)
  if (bridged) return bridged
  const scoring = s.scoring_settings ?? s.scoringSettings
  if (!scoring || typeof scoring !== 'object') return null
  const rec = scoring as Record<string, unknown>
  // Imported Fantrax leagues store the actual stat weights under `rules` alongside
  // provider metadata. Passing the wrapper through makes a saved NBA rulebook look
  // like missing scoring to every projection and matchup reader.
  if (rec.rules && typeof rec.rules === 'object' && !Array.isArray(rec.rules)) {
    const rules = rec.rules as Record<string, unknown>
    return Object.values(rules).some((value) => readNumber(value) != null) ? rules : null
  }
  return Object.keys(rec).length > 0 ? rec : null
}
