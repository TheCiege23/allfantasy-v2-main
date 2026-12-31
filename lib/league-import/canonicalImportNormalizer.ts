/**
 * Layer 2 — maps adapter output (`NormalizedImportResult`) into canonical `SettingsSnapshot`,
 * `conceptRules`, preset fingerprint, derived flags, import metadata, and review/warning payloads.
 */

import type { LeagueSport } from '@prisma/client'
import {
  SETTINGS_SNAPSHOT_VERSION,
  buildPresetKey,
  type SettingsSnapshot,
} from '@/lib/league-contract/types'
import { resolveLeagueFormat } from '@/lib/league/format-engine'
import { buildKeeperProvenance } from '@/lib/league-contract/keeperProvenance'
import { normalizeConceptToFormat } from '@/lib/league-creation/canonical/normalizeConcept'
import { normalizeToSupportedSport } from '@/lib/sport-scope'
import { hasIdpRosterSlot } from './idpRosterSlots'
import type {
  CanonicalImportBundle,
  DerivedImportFlags,
  ImportMetadataBundle,
  ImportWarningRecord,
  NormalizedImportResult,
} from '@/lib/league-import/types'

const NORMALIZATION_VERSION = '2'

function importedReceptionPoints(normalized: NormalizedImportResult): number | null {
  if (normalizeToSupportedSport(normalized.league.sport) !== 'NFL') return null
  const reception = normalized.scoring?.rules.find((rule) => rule.stat_key === 'rec' && !rule.positions?.length)
  return reception && Number.isFinite(reception.points_value) ? reception.points_value : null
}

function inferScoringPresetId(normalized: NormalizedImportResult): string {
  const sport = normalizeToSupportedSport(normalized.league.sport)
  const fmt = String(normalized.scoring?.scoring_format ?? normalized.league.scoring ?? '').toLowerCase()
  // Non-football points leagues carry their own stat rules. A football PPR preset
  // would label an NBA/NHL/MLB import with the wrong sport and mislead valuations.
  const pointsPresetBySport: Partial<Record<LeagueSport, string>> = {
    NBA: 'nba_points', NHL: 'nhl_points', MLB: 'mlb_points',
    NCAAB: 'ncaab_points', SOCCER: 'soc_points',
  }
  const sportPointsPreset = pointsPresetBySport[sport as LeagueSport]
  if (sportPointsPreset) return sportPointsPreset
  if (fmt.includes('idp')) return 'fb_idp'
  if (fmt.includes('te') && fmt.includes('prem')) return 'fb_te_premium'
  if (fmt.includes('super')) return 'fb_superflex'
  /*
   * ⚠ ORDER MATTERS, AND SO DOES TESTING "half" BEFORE "ppr". The previous full-PPR test
   * required BOTH "full" and "ppr", so the single commonest format string in fantasy —
   * a plain `ppr` — fell past every branch and landed on the `fb_half_ppr` default.
   * A full-PPR league was labelled half-PPR in its canonical metadata.
   *
   * A "standard"/"non-ppr" check must also come after the half test, because a league
   * described as "half ppr (non-standard)" is half, not standard.
   */
  if (fmt.includes('half') || fmt.includes('0.5')) return 'fb_half_ppr'
  if (fmt.includes('std') || fmt.includes('non')) return 'fb_std'
  if (fmt.includes('ppr') || fmt.includes('reception')) return 'fb_ppr'
  const receptionPoints = importedReceptionPoints(normalized)
  if (receptionPoints != null) {
    if (receptionPoints < 0.25) return 'fb_std'
    if (receptionPoints < 0.75) return 'fb_half_ppr'
    return 'fb_ppr'
  }
  /*
   * 🛑 THE FALLBACK IS A GUESS, AND IT USED TO BE AN UNQUALIFIED ONE. Half-PPR is the
   * most common league shape, so it remains the least-wrong default — but the caller
   * needs to know this was inferred rather than read, which `inferScoringPresetId`'s
   * one return value cannot say. `buildCanonicalImportBundle` records the ambiguity as
   * an import warning instead; see `presetWasInferred` below.
   */
  return 'fb_half_ppr'
}

/**
 * True when `inferScoringPresetId` fell through to its default rather than recognising
 * the source's own format string. An unresolved rule must reduce confidence rather than
 * become an unqualified exact valuation (audit IMP-03).
 */
function scoringPresetWasInferred(normalized: NormalizedImportResult): boolean {
  const sport = normalizeToSupportedSport(normalized.league.sport)
  const fmt = String(normalized.scoring?.scoring_format ?? normalized.league.scoring ?? '').toLowerCase()
  if (sport !== 'NFL' && sport !== 'NCAAF') return !fmt.includes('points')
  if (importedReceptionPoints(normalized) != null) return false
  if (!fmt.trim()) return true
  return !(
    fmt.includes('idp') ||
    (fmt.includes('te') && fmt.includes('prem')) ||
    fmt.includes('super') ||
    fmt.includes('half') ||
    fmt.includes('0.5') ||
    fmt.includes('std') ||
    fmt.includes('non') ||
    fmt.includes('ppr') ||
    fmt.includes('reception')
  )
}

function inferDraftType(normalized: NormalizedImportResult): string {
  const raw = normalized.league as Record<string, unknown>
  const dt = raw.draft_type ?? raw.draftType ?? (raw.settings as Record<string, unknown> | undefined)?.draft_type
  const s = String(dt ?? '').toLowerCase()
  if (s.includes('auction')) return 'auction'
  if (s.includes('linear')) return 'linear'
  return 'snake'
}

function collectConceptSignals(normalized: NormalizedImportResult): string {
  const raw = normalized.league as Record<string, unknown>
  const parts: string[] = []
  parts.push(String(raw.league_type ?? raw.type ?? ''))
  parts.push(String(raw.name ?? normalized.league.name ?? ''))
  if (raw.settings && typeof raw.settings === 'object' && !Array.isArray(raw.settings)) {
    parts.push(JSON.stringify(raw.settings))
  }
  parts.push(String(normalized.league.scoring ?? ''))
  parts.push(String(normalized.scoring?.scoring_format ?? ''))
  // ⚠ A taxi squad is NOT a devy signal. This loop used to push a `taxi_devy` token, which filed every
  // dynasty league that stashes rookies on taxi as devy and gave it two phantom college slots.
  for (const r of normalized.rosters) {
    if (r.reserve_ids && r.reserve_ids.length > 0) parts.push('reserve')
  }
  return parts.join(' ').toLowerCase()
}

/** "C2C", "Campus 2 Canton", "Campus to Canton", "College to Pro" — in the name or the settings. */
const C2C_SIGNAL = /\bc2c\b|campus\s*(?:2|to)\s*canton|college\s*(?:2|to)\s*pro/
const DEVY_SIGNAL = /\bdevy\b|\bdevelopmental\b/

function heuristicConceptFromSignals(signals: string): string | null {
  if (/\bguill(?:otine|y)\b/.test(signals)) return 'guillotine'
  if (/\bsurvivor\b/.test(signals)) return 'survivor'
  if (/\bzombie\b/.test(signals)) return 'zombie'
  if (/\btournament\b/.test(signals) || /\bbracket\b/.test(signals)) return 'tournament'
  if (/\bbig[\s_]*brother\b/.test(signals) || /\bbigbrother\b/.test(signals)) return 'big_brother'
  if (C2C_SIGNAL.test(signals)) return 'c2c'
  if (DEVY_SIGNAL.test(signals)) return 'devy'
  if (/\bsalary[\s_]*cap\b|salarycap|\bcap\s*league\b/.test(signals)) return 'salary_cap'
  return null
}

function inferLeagueConceptFromNormalized(normalized: NormalizedImportResult): {
  concept: string
  leagueType: string
  /**
   * Whether the concept rests on any evidence at all.
   *
   * 🛑 FALSE MEANS "WE COULD NOT TELL", NOT "THIS IS A REDRAFT LEAGUE", AND THE
   * DIFFERENCE IS INVISIBLE IN THE COLUMN. `leagueType` is `@default("redraft")`, so the
   * fallback value and a genuine redraft classification are the same seven characters.
   * A re-import of an already-classified league must not replace what is stored with a
   * shrug — see the write sites in `ImportedLeagueCommitService` and
   * `LeagueImportToExistingService`.
   *
   * Measured on production 2026-09-20: "🪓 Elimination Station 2" is a guillotine league
   * whose name contains neither "guillotine" nor "survivor", so `heuristicConceptFromSignals`
   * returns null and it lands here. Correcting the column by hand held only until the next
   * sync overwrote it again.
   */
  conceptConfident: boolean
  reviewRequired: boolean
  reviewReasons: string[]
  warnings: ImportWarningRecord[]
} {
  const warnings: ImportWarningRecord[] = []
  const reviewReasons: string[] = []
  const raw = normalized.league as Record<string, unknown>
  const settingsObj =
    raw.settings && typeof raw.settings === 'object' && !Array.isArray(raw.settings)
      ? (raw.settings as Record<string, unknown>)
      : null
  const explicit =
    (typeof raw.league_type === 'string' && raw.league_type) ||
    (typeof raw.type === 'string' && raw.type) ||
    (settingsObj && typeof settingsObj.league_type === 'string' ? settingsObj.league_type : '')

  const signals = collectConceptSignals(normalized)
  let concept = String(explicit ?? '').trim().toLowerCase()
  let conceptConfident = true

  /*
   * 🛑 SLEEPER'S NATIVE CHOPPED TYPE IS A NUMBER, AND THE `explicit` READ ABOVE ONLY TAKES STRINGS.
   * Sleeper's `settings.type` is 0 redraft / 1 keeper / 2 dynasty / 3 Chopped (its native guillotine —
   * `lib/league-import/sleeper/survivalEvidence.ts` already reads 3 that way). The mapper stores it
   * as `sleeper_league_type`, and types 1 and 2 reach the concept through `is_keeper`/`isDynasty`;
   * 3 reached it through nothing. So a Chopped league fell to the NAME heuristic: `redraft` (and
   * unconfident, so no re-sync ever repaired it) unless the name said otherwise. Measured on
   * production 2026-11-29: 21 type-3 Sleeper leagues stored `redraft`, 2 stored `survivor`.
   *
   * ⚠ THE PLATFORM'S TYPE BEATS THE NAME, "SURVIVOR" INCLUDED. The first version of this kept a
   * survivor-named Chopped league as `survivor`. Both such leagues in production ("🪓 King Buffalo
   * Survivor", "🪓 Sole Survivor Part 2") were confirmed by the owner as plain Chopped leagues, so the
   * name was a nickname, not a format. A commissioner running real Survivor on top of Sleeper's chop
   * confirms it in League Settings, and that confirmation outranks this (`leagueTypeForUpdate`).
   */
  if (!concept && normalized.league.sleeper_league_type === 3) concept = 'guillotine'

  if (!concept) {
    if (normalized.league.isDynasty) {
      /*
       * C2C and devy are dynasty leagues, so `isDynasty` used to end the search here and a Sleeper
       * league named "Peach Bowl (C2C)" imported as plain dynasty. Sleeper has no devy or C2C type of
       * its own, so the name is the only thing that says so.
       */
      const h = heuristicConceptFromSignals(signals)
      concept = h === 'c2c' || h === 'devy' ? h : 'dynasty'
    }
    else if (String(normalized.league.scoring ?? '').toLowerCase().includes('best')) concept = 'best_ball'
    else {
      const h = heuristicConceptFromSignals(signals)
      /*
       * ⚠ THE ONE PLACE THE COLUMN GETS A VALUE NOBODY OBSERVED. Every other branch
       * rests on something: the source said so, the league is dynasty, the scoring says
       * best ball, or a name signal matched. This branch is the absence of all four.
       */
      if (h == null) conceptConfident = false
      concept = h ?? 'redraft'
    }
  }

  const sourceConceptTag = concept
  let conceptFormat = normalizeConceptToFormat(concept)
  if (!conceptFormat) {
    warnings.push({
      code: 'concept_unmapped',
      message: `Source reported "${concept}" — mapped to redraft for import; confirm in League Settings.`,
      severity: 'warn',
      metadata: { rawConcept: concept },
    })
    reviewReasons.push('concept_inferred')
    /*
     * ⚠ ALSO NOT CONFIDENT, AND EASY TO MISS BECAUSE THE SOURCE DID SPEAK. It reported a
     * concept we do not model, so `redraft` here is our shrug rather than its answer — the
     * warning above says as much ("mapped to redraft for import; confirm in League Settings").
     */
    conceptConfident = false
    concept = 'redraft'
    conceptFormat = normalizeConceptToFormat('redraft') ?? { formatId: 'redraft' as const, aliasTags: [] }
  }

  /** Risky or specialty concepts: always surface review tasks instead of silent acceptance. */
  const specialtyReview = new Set([
    'guillotine',
    'survivor',
    'big_brother',
    'zombie',
    'tournament',
    'devy',
    'c2c',
    'salary_cap',
  ])
  if (specialtyReview.has(sourceConceptTag) || specialtyReview.has(conceptFormat.formatId)) {
    if (!reviewReasons.includes('specialty_concept_external')) {
      reviewReasons.push('specialty_concept_external')
    }
    warnings.push({
      code: 'specialty_partial',
      message: `Specialty format "${conceptFormat.formatId}" may not be fully modeled by ${normalized.source.source_provider}. Confirm concept rules and automation after import.`,
      severity: 'info',
    })
  }

  if (['keeper'].includes(sourceConceptTag) || conceptFormat.formatId === 'keeper') {
    reviewReasons.push('keeper_settings_confirm')
  }

  const leagueType = conceptFormat.formatId

  return {
    concept: conceptFormat.formatId,
    leagueType,
    conceptConfident,
    reviewRequired: reviewReasons.length > 0,
    reviewReasons,
    warnings,
  }
}

function inferDerivedFlags(
  normalized: NormalizedImportResult,
  inferredConcept: string,
  scoringPresetId: string,
): DerivedImportFlags {
  const raw = normalized.league as Record<string, unknown>
  /*
   * ⚠ EXACT TOKENS, NOT SUBSTRINGS. `p.includes('S')` marked every SUPER_FLEX, DST and RES league
   * as IDP, and `includes('DE')` every DEF league. ESPN, Yahoo, MFL and Fantrax store `SLOT:COUNT`
   * pairs (`LB:2`), so the count is stripped first — the same rule as ImportedLeagueCommitService.
   */
  const hasIdpSlot = hasIdpRosterSlot(Array.isArray(raw.roster_positions) ? (raw.roster_positions as unknown[]) : [])
  const hasIdpScoring = normalized.scoring?.rules.some((rule) => rule.stat_key.startsWith('idp_')) ?? false
  const signals = collectConceptSignals(normalized)

  return {
    idp: scoringPresetId === 'fb_idp' || hasIdpSlot || hasIdpScoring,
    salaryCap: inferredConcept === 'salary_cap' || /\bsalary[\s_]*cap\b|salarycap/.test(signals),
    devy: inferredConcept === 'devy' || DEVY_SIGNAL.test(signals),
    c2c: inferredConcept === 'c2c' || C2C_SIGNAL.test(signals),
    bestBall: inferredConcept === 'best_ball' || /\bbest[\s_]*ball\b/.test(signals),
    dynasty: normalized.league.isDynasty || inferredConcept === 'dynasty',
    tournament: inferredConcept === 'tournament' || /\btournament\b|\bbracket\b/.test(signals),
  }
}

function buildImportMetadata(normalized: NormalizedImportResult): ImportMetadataBundle {
  return {
    importSource: normalized.source.source_provider,
    externalLeagueId: normalized.source.source_league_id,
    externalSeasonId: normalized.source.source_season_id ?? null,
    importBatchId: normalized.source.import_batch_id ?? null,
    normalizedAt: new Date().toISOString(),
    normalizationVersion: NORMALIZATION_VERSION,
  }
}

function inferCommissionerAndMediaSlices(normalized: NormalizedImportResult): {
  commissionerSettings?: SettingsSnapshot['commissionerSettings']
  mediaSettings?: SettingsSnapshot['mediaSettings']
  visualTheme?: SettingsSnapshot['visualTheme']
} {
  const raw = normalized.league as Record<string, unknown>
  const settingsObj =
    raw.settings && typeof raw.settings === 'object' && !Array.isArray(raw.settings)
      ? (raw.settings as Record<string, unknown>)
      : null
  const tradeReview =
    (settingsObj && typeof settingsObj.trade_review_mode === 'string' && settingsObj.trade_review_mode) ||
    (typeof raw.trade_review_mode === 'string' && raw.trade_review_mode) ||
    undefined
  const veto = settingsObj && typeof settingsObj.veto_votes_required === 'number' ? settingsObj.veto_votes_required : undefined

  const commissionerSettings =
    tradeReview || veto != null
      ? {
          ...(tradeReview ? { tradeReviewMode: tradeReview } : {}),
          ...(veto != null ? { vetoVotesRequired: veto } : {}),
        }
      : undefined

  const logoUrl = normalized.league_branding?.avatar_url ?? (typeof raw.avatar === 'string' ? raw.avatar : null)
  const visualTheme = logoUrl ? { logoUrl } : undefined
  const mediaSettings = logoUrl ? { logoUrl } : undefined

  return { commissionerSettings, mediaSettings, visualTheme }
}

function buildConceptRulesBlock(
  inferredConcept: string,
  normalized: NormalizedImportResult,
  aliasTags: string[],
): NonNullable<SettingsSnapshot['conceptRules']> {
  const nc = normalizeConceptToFormat(inferredConcept)
  const meta = buildImportMetadata(normalized)

  /*
   * 🛑 KEEPER PROVENANCE IS WRITTEN FROM `is_keeper`, NEVER FROM `max_keepers`.
   * The measurement is in `lib/league-import/types.ts`: Sleeper's `max_keepers`
   * is >= 1 on 225/225 imported leagues, dynasty and guillotine included, so
   * "the payload contained a keeper count" marks every league confirmed and is
   * worthless. `settings.type` (0 redraft / 1 keeper / 2 dynasty) is the only
   * provider signal that discriminates, and it arrives here as `is_keeper`.
   *
   * ⚠ ONLY WRITTEN WHEN THE PROVIDER ACTUALLY REPORTED ITS TYPE. An adapter
   * that does not populate `is_keeper` leaves the block absent, which reads as
   * "nobody established anything" rather than as a confirmed redraft league —
   * a distinction `keeperSettingsConfirmedFrom` preserves deliberately.
   *
   * ⚠ THIS RUNS ON REFRESH TOO. `applySleeperLeagueSync` rebuilds the bundle
   * through this same function, so a re-sync re-derives provenance from the
   * provider's current type rather than leaving a stale one in place.
   */
  const providerIsKeeper = normalized.league.is_keeper
  const keeperProvenance =
    typeof providerIsKeeper === 'boolean'
      ? buildKeeperProvenance({
          source: 'provider',
          isKeeper: providerIsKeeper,
          providerSuppliedMaxKeepers: typeof normalized.league.max_keepers === 'number',
        })
      : undefined

  return {
    concept: inferredConcept,
    version: 1,
    extensions: {
      importSource: normalized.source.source_provider,
      sourceLeagueId: normalized.source.source_league_id,
      aliasTags: [...(nc?.aliasTags ?? []), ...aliasTags],
      ...(keeperProvenance ? { keeperProvenance } : {}),
      importMetadata: {
        externalLeagueId: meta.externalLeagueId,
        externalSeasonId: meta.externalSeasonId,
        normalizationVersion: meta.normalizationVersion,
      },
    },
  }
}

export function buildCanonicalImportBundle(normalized: NormalizedImportResult): CanonicalImportBundle {
  const sport = normalizeToSupportedSport(normalized.league.sport) as LeagueSport
  const scoringPresetId = inferScoringPresetId(normalized)
  const draftType = inferDraftType(normalized)
  const teamCount = normalized.league.leagueSize

  const inferred = inferLeagueConceptFromNormalized(normalized)
  const derivedFlags = inferDerivedFlags(normalized, inferred.concept, scoringPresetId)
  const importMetadata = buildImportMetadata(normalized)

  const aliasTagsFromIdp: string[] = []
  if (derivedFlags.idp) aliasTagsFromIdp.push('idp')

  const formatResolution = resolveLeagueFormat({
    sport,
    leagueType: inferred.concept,
    draftType: draftType as 'snake' | 'auction' | 'linear',
    requestedModifiers: [],
  })

  const playoffTeams =
    typeof normalized.league.playoff_team_count === 'number'
      ? normalized.league.playoff_team_count
      : formatResolution.playoffDefaults?.playoff_team_count ?? 6

  const { commissionerSettings: baseCommissionerSettings, mediaSettings, visualTheme } =
    inferCommissionerAndMediaSlices(normalized)

  // Tier 0 (Block B) — bench = roster total minus actual starter count from the
  // imported `roster_positions` array. Previously hardcoded to `rosterSize - 9`,
  // which broke every SUPER_FLEX league where starters = 10.
  //
  // Phase 38: real, code-verified provider-shape bug fix. Sleeper's roster_positions is a
  // flat array (one entry per slot: 'QB','RB','BN','BN',...) — the exact-match filter below
  // was written for that shape. ESPN/Yahoo/MFL adapters instead build AGGREGATED "SLOT:count"
  // strings (e.g. 'BE:6', 'IR:2') — confirmed via direct read of
  // lib/league-import/adapters/{espn,yahoo,mfl}/*.ts. An exact match against 'BN'/'IR'/'TAXI'
  // can never match a "SLOT:count" string, so every ESPN/Yahoo/MFL import silently
  // miscounted bench slots (counting reserve slots as starters). Fixed by parsing the
  // optional ":count" suffix (defaulting to 1 when absent, preserving Sleeper's flat-array
  // behavior exactly) and widening the reserve-label set to the real, code-confirmed labels
  // each provider actually emits: Sleeper (BN/IR/TAXI), ESPN (BE/IR), Yahoo
  // (BN/BE/IR/IL/NA/DL, per YahooLeagueFetchService.ts's own YAHOO_RESERVE_POSITIONS), MFL
  // (TAXI, appended by MflLeagueFetchService.ts).
  //
  // 🛑 `DL` MEANS TWO DIFFERENT THINGS AND THE SPORT IS WHAT SEPARATES THEM. In Yahoo
  // baseball/hockey it is the DISABLED LIST — a reserve slot, which is why it was added
  // here. In NFL it is the DEFENSIVE LINE, an IDP STARTER position, and this same file
  // already lists 'DL' among its `idpPositions`. Counting an NFL starter as reserve
  // inflated the bench by one slot for every IDP league: a five-slot roster of
  // QB/DL/BN/BN/BN computed four bench slots instead of three, which then feeds roster
  // capacity and every downstream lineup/valuation consumer.
  const RESERVE_SLOT_LABELS = new Set(['BN', 'BE', 'IR', 'IL', 'NA', 'TAXI'])
  const sportForSlots = normalizeToSupportedSport(normalized.league.sport)
  if (sportForSlots !== 'NFL') RESERVE_SLOT_LABELS.add('DL')
  const rosterPositionsRaw = Array.isArray((normalized.league as Record<string, unknown>).roster_positions)
    ? ((normalized.league as Record<string, unknown>).roster_positions as unknown[]).map((p) => String(p).toUpperCase())
    : []
  const nonBenchSlotCount = rosterPositionsRaw.reduce((sum, entry) => {
    const [label, countRaw] = entry.split(':')
    if (RESERVE_SLOT_LABELS.has(label)) return sum
    const count = countRaw != null ? Number(countRaw) : 1
    return sum + (Number.isFinite(count) && count > 0 ? count : 1)
  }, 0)
  const computedBenchSlots =
    typeof normalized.league.rosterSize === 'number' && teamCount > 0
      ? Math.max(0, normalized.league.rosterSize - (nonBenchSlotCount || 9))
      : undefined

  // Tier 0 (Block B) — respect imported taxi/reserve slot counts when the source
  // provides them. Previously hardcoded to 4 whenever the derived-devy flag was
  // true, which silently overrode Sleeper's real values (e.g. 6 for L1's audit).
  const importedTaxiSlots =
    typeof normalized.league.taxi_slots === 'number' ? normalized.league.taxi_slots : undefined
  const importedIrSlots =
    typeof normalized.league.reserve_slots === 'number' ? normalized.league.reserve_slots : undefined

  const rosterSettings: SettingsSnapshot['rosterSettings'] = {
    starterSlots: undefined,
    benchSlots: computedBenchSlots,
    irSlots: importedIrSlots,
    taxiSlots: importedTaxiSlots ?? (derivedFlags.devy ? 4 : undefined),
    devyCollegeSlots: derivedFlags.devy ? 2 : undefined,
  }

  // Tier 0 (Block B) — fold imported tradeDeadlineWeek into commissionerSettings so
  // the persistence layer has a single canonical source when writing the League row.
  const importedTradeDeadlineWeek =
    typeof normalized.league.trade_deadline_week === 'number'
      ? normalized.league.trade_deadline_week
      : undefined
  const commissionerSettings =
    importedTradeDeadlineWeek != null
      ? { ...(baseCommissionerSettings ?? {}), tradeDeadlineWeek: importedTradeDeadlineWeek }
      : baseCommissionerSettings

  /*
   * 🛑 A FLAT `stat_key -> points` MAP CANNOT HOLD A POSITION-DEPENDENT RULE, AND THE
   * COLLAPSE WAS SILENT. MFL prices a reception differently by position; three rules for
   * `rec` (RB 0.5, WR 1.0, TE 1.5) all wrote the same key, so the LAST one won and every
   * RB and WR reception was silently repriced at the TE value. Nothing failed — the
   * league simply meant something else afterwards.
   *
   * Rules that name positions are now qualified as `stat_key@POS`, one entry per
   * position, so no rule can overwrite another. An UNQUALIFIED rule keeps its bare
   * `stat_key`, which preserves the existing shape for every league that has no
   * position-dependent scoring — the overwhelming majority, and every existing reader.
   *
   * ⚠ `scoringRulesDetail` carries the same rules as a typed LIST alongside the map.
   * The map is lossy by construction (it cannot express a range, threshold or unit) and
   * consumers that need exact rule semantics must read the list; the map remains only
   * so existing readers are not broken by this repair.
   */
  const scoringRules: Record<string, unknown> = {}
  const scoringRulesDetail: Array<Record<string, unknown>> = []
  const collidedStatKeys = new Set<string>()

  if (normalized.scoring?.rules?.length) {
    for (const r of normalized.scoring.rules) {
      const rule = r as Record<string, unknown>
      const positions = Array.isArray(rule.positions)
        ? (rule.positions as unknown[]).map((p) => String(p).trim().toUpperCase()).filter(Boolean)
        : []

      /*
       * ⚠ `statName` RIDES ON THE DETAIL LIST, NOT THE MAP, AND IT HAS TO. The flat
       * `scoringRules` map is `stat_key -> points` by construction and cannot carry a third
       * value — which is precisely why the detail list exists ("the map is lossy by
       * construction", above). MFL rules are resolvable ONLY by name, so a consumer that needs
       * to translate them must read this list; `bridgeProviderScoringRules` now does.
       */
      const statName = typeof rule.stat_name === 'string' ? rule.stat_name.trim() : ''
      scoringRulesDetail.push({
        statKey: r.stat_key,
        pointsValue: r.points_value,
        ...(rule.conditional === true ? { conditional: true } : {}),
        ...(typeof rule.lower === 'number' ? { lower: rule.lower } : {}),
        ...(typeof rule.upper === 'number' ? { upper: rule.upper } : {}),
        ...(rule.positionRule === true ? { positionRule: true } : {}),
        ...(rule.perUnit === true ? { perUnit: true } : {}),
        ...(rule.once === true ? { once: true } : {}),
        ...(typeof rule.position_type === 'string' ? { positionType: rule.position_type } : {}),
        ...(positions.length > 0 ? { positions } : {}),
        ...(statName ? { statName } : {}),
      })

      if (positions.length === 0) {
        if (Object.prototype.hasOwnProperty.call(scoringRules, r.stat_key)) {
          collidedStatKeys.add(String(r.stat_key))
        }
        scoringRules[r.stat_key] = r.points_value
        continue
      }

      for (const pos of positions) {
        scoringRules[`${r.stat_key}@${pos}`] = r.points_value
      }
    }
  }

  const settingsSnapshot: SettingsSnapshot = {
    snapshotVersion: SETTINGS_SNAPSHOT_VERSION,
    rosterSettings,
    scoringSettings: {
      format: normalized.scoring?.scoring_format ?? String(normalized.league.scoring ?? 'standard'),
      scoringTemplateId: scoringPresetId,
      rules: scoringRules,
      /*
       * The typed rule list — sport, native stat key, points, and position eligibility
       * where the source supplied it. `rules` above cannot express eligibility without
       * collapsing, so a consumer needing exact semantics reads this instead.
       */
      rulesDetail: scoringRulesDetail,
      /* False means the preset was READ from the source; true means it was guessed. */
      templateInferred: scoringPresetWasInferred(normalized),
      source: normalized.source.source_provider,
    } as SettingsSnapshot['scoringSettings'],
    draftSettings: {
      draftType,
      rounds:
        typeof (normalized.league as Record<string, unknown>).num_rounds === 'number'
          ? Number((normalized.league as Record<string, unknown>).num_rounds)
          : undefined,
      auctionBudgetPerTeam: derivedFlags.salaryCap
        ? typeof (normalized.league as Record<string, unknown>).faab_budget === 'number'
          ? Number((normalized.league as Record<string, unknown>).faab_budget)
          : undefined
        : undefined,
    },
    waiverSettings: {
      waiverType: normalized.league.waiver_type ?? 'rolling',
      faabBudget: normalized.league.faab_budget ?? undefined,
    },
    playoffSettings: {
      playoffTeams,
      playoffStartWeek:
        typeof (normalized.league as Record<string, unknown>).playoff_start_week === 'number'
          ? Number((normalized.league as Record<string, unknown>).playoff_start_week)
          : undefined,
    },
    commissionerSettings,
    mediaSettings,
    visualTheme,
    conceptRules: buildConceptRulesBlock(inferred.concept, normalized, aliasTagsFromIdp),
    metadata: {
      importNormalizationVersion: NORMALIZATION_VERSION,
      createdFromFlow: 'external_import',
      importMetadata: {
        provider: importMetadata.importSource,
        externalLeagueId: importMetadata.externalLeagueId,
        externalSeasonId: importMetadata.externalSeasonId,
        importBatchId: importMetadata.importBatchId,
        normalizedAt: importMetadata.normalizedAt,
      },
    },
  }

  let presetKey: string | null = null
  try {
    presetKey = buildPresetKey({
      concept: inferred.concept,
      sport,
      scoringPresetId,
      draftType,
      teamCount,
    })
  } catch {
    presetKey = null
  }

  const coverageWarnings: ImportWarningRecord[] = []
  for (const key of Object.keys(normalized.coverage) as Array<keyof typeof normalized.coverage>) {
    const bucket = normalized.coverage[key]
    if (bucket.state === 'missing' || bucket.state === 'partial') {
      coverageWarnings.push({
        code: `coverage_${key}`,
        message: `${key}: ${bucket.state}${bucket.note ? ` — ${bucket.note}` : ''}`,
        severity: 'info',
      })
    }
  }

  // Phase 2.4 (§5) — surface non-fatal source-fetch failures (e.g. a Sleeper matchup
  // week that failed after retries) as persisted import warnings, so an incomplete
  // import is never silently presented as complete.
  const fetchWarnings: ImportWarningRecord[] = (normalized.fetchWarnings ?? []).map((message) => ({
    code: 'source_fetch_incomplete',
    message,
    severity: 'warn',
  }))
  /*
   * IMP-03 — an unresolved rule must reduce confidence rather than silently become an
   * exact valuation. Both cases below are recorded rather than repaired, because only
   * the league's owner can say what the source actually meant.
   */
  const scoringAmbiguityWarnings: ImportWarningRecord[] = []
  if (scoringPresetWasInferred(normalized)) {
    scoringAmbiguityWarnings.push({
      code: 'scoring_preset_inferred',
      message: `Source reported scoring format "${
        normalized.scoring?.scoring_format ?? normalized.league.scoring ?? '(none)'
      }", which did not match a known preset — used ${scoringPresetId} as a fallback. Confirm in League Settings before trusting valuations.`,
      severity: 'warn',
      metadata: {
        rawFormat: String(normalized.scoring?.scoring_format ?? normalized.league.scoring ?? ''),
        assumedTemplateId: scoringPresetId,
      },
    })
  }
  if (collidedStatKeys.size > 0) {
    scoringAmbiguityWarnings.push({
      code: 'scoring_rule_collision',
      message: `The source sent more than one unqualified rule for: ${[...collidedStatKeys].join(
        ', ',
      )}. Only the last value could be kept; confirm these in League Settings.`,
      severity: 'warn',
      metadata: { statKeys: [...collidedStatKeys] },
    })
  }

  const warnings = [
    ...inferred.warnings,
    ...coverageWarnings,
    ...fetchWarnings,
    ...scoringAmbiguityWarnings,
  ]

  const conceptResolved = normalizeConceptToFormat(inferred.concept)

  return {
    settingsSnapshot,
    inferredConcept: inferred.concept,
    inferredLeagueType: inferred.leagueType,
    scoringPresetId,
    draftType,
    presetKey,
    leagueTypeColumn: inferred.concept,
    leagueTypeConfident: inferred.conceptConfident,
    derivedFlags,
    importMetadata,
    warnings,
    reviewRequired: inferred.reviewRequired,
    reviewReasons: inferred.reviewReasons,
    meta: {
      provider: normalized.source.source_provider,
      sourceLeagueId: normalized.source.source_league_id,
      confidence: {
        concept: conceptResolved ? 0.85 : 0.5,
        scoring: normalized.scoring ? 0.8 : 0.4,
        rosters: normalized.rosters.length > 0 ? 0.9 : 0.2,
      },
    },
  }
}

export function toCanonicalImportPreviewJson(bundle: CanonicalImportBundle) {
  return {
    inferredConcept: bundle.inferredConcept,
    inferredLeagueType: bundle.inferredLeagueType,
    scoringPresetId: bundle.scoringPresetId,
    draftType: bundle.draftType,
    presetKey: bundle.presetKey,
    derivedFlags: bundle.derivedFlags,
    importMetadata: bundle.importMetadata,
    reviewRequired: bundle.reviewRequired,
    reviewReasons: bundle.reviewReasons,
    warnings: bundle.warnings,
    meta: bundle.meta,
  }
}
