import { PIRATE_TEAM_COUNT_OPTIONS, PIRATE_DEFAULT_TEAM_COUNT } from '@/lib/pirate/creation'
import { capToRealLeague } from '@/lib/league/teamCountLimits'
import { checkNewLeaguePlayerSupply } from '@/lib/league-creation/playerSupply'
import { getZombieCreationTeamCounts, ZOMBIE_DEFAULT_MANAGERS } from '@/lib/zombie/creationPolicy'
/**
 * Create League v2 — rules engine.
 *
 * Pure functions that delegate to existing format-engine, league-type-registry,
 * and sport-team-limits. The UI imports only from this file so filtering logic
 * stays testable and DRY.
 */

import type { LeagueTypeId, DraftTypeId } from '@/lib/league-creation-wizard/types'
import type { SupportedSport } from '@/lib/create-league-v2/state'
import { getAllowedSportsForLeagueType } from '@/lib/league-creation-wizard/league-type-registry'
import { NFL_DYNASTY_TEAM_COUNTS, SURVIVOR_CREATE_CAST_SIZES } from '@/lib/league-creation-wizard/sport-team-limits'
import { SUPPORTED_SPORTS, supportsIdpLeagueSport } from '@/lib/sport-scope'
import {
  getDraftTypeUiHint,
  getDraftTypeUiLabel,
  resolveEffectiveDraftTypeForConcept,
} from '@/lib/draft-types/draftTypeRegistry'
import { getAllowedDraftTypesForFormat } from '@/lib/league/format-engine'
import { guillotineTeamCountOptions } from '@/lib/guillotine/teamCountLimits'
import { BEST_BALL_DRAFT_MODES } from '@/lib/bestball/rules'
import { getClientLeagueCreateOptionsCatalog } from '@/lib/create-league-v2/options-catalog-client'
import {
  listScoringPresetOptions,
  resolveScoringPresetId,
  type ScoringPresetOption,
} from '@/lib/league-creation-preset/scoring-presets'
import { UNIVERSAL_CREATE_TEAM_COUNTS } from '@/lib/create-league-v2/simple-create'
import { isSurvivorCreationSportAvailable, isSurvivorCreationDraftMode } from '@/lib/survivor/survivorCreationAvailability'
import { survivorTribeCountOptions } from '@/lib/league-creation-wizard/sport-team-limits'
import { buildSurvivorFullSeasonPlan } from '@/lib/survivor/survivorFullSeasonPlan'
import { isSurvivorPlanSport, planRegularSeasonLastDay } from '@/lib/survivor/survivorPlanCalendar'
import { normalizeSurvivorFoundationSettings } from '@/lib/survivor/survivorSettings'
import { readSurvivorLateSeasonSettings } from '@/lib/survivor/lateSeasonSettings'
import { nextSeasonOpensOn, resolveLeagueCreationSeason } from '@/lib/season-week/leagueCreationSeason'
import { SG_CREATE_DEFAULT_TEAMS } from '@/lib/survivor-guillotine/createFit'

// ── Sport filtering ─────────────────────────────────────────────────

/** Which sports are allowed for a given league type? */
export function getAllowedSportsForType(leagueType: LeagueTypeId): SupportedSport[] {
  if (leagueType === 'survivor') {
    return SUPPORTED_SPORTS.filter(isSurvivorCreationSportAvailable) as SupportedSport[]
  }
  const catalog = getClientLeagueCreateOptionsCatalog()
  if (leagueType === 'salary_cap') return [...SUPPORTED_SPORTS]
  const seeded = catalog?.allowedSportsByConcept?.[leagueType]
  if (Array.isArray(seeded) && seeded.length > 0) {
    return seeded.filter((s) => (SUPPORTED_SPORTS as readonly string[]).includes(s)) as SupportedSport[]
  }

  // IDP availability is controlled by sport-scope (NFL + NCAAF today).
  const allowed = getAllowedSportsForLeagueType(leagueType)
  return allowed.filter((s) => (SUPPORTED_SPORTS as readonly string[]).includes(s)) as SupportedSport[]
}

export function isSportAllowedForType(sport: SupportedSport, leagueType: LeagueTypeId): boolean {
  return getAllowedSportsForType(leagueType).includes(sport)
}

// ── Team count ──────────────────────────────────────────────────────

/**
 * Per-sport max team count caps. These mirror the number of real-world clubs
 * in each league so a fantasy manager can (at most) claim one unique team.
 *
 * Sources (2025–2026 seasons):
 * - NFL: 32 clubs
 * - NBA: 30 clubs
 * - MLB: 30 clubs
 * - NHL: 32 clubs
 * - NCAAB: 80 (per product spec — caps the Power 5 + high-major pool)
 * - NCAAF: 86 (per product spec — caps the Power 4 + non-conference pool)
 * - SOCCER (MLS): 30 clubs in 2026
 * - SOCCER (Big 5 European): 96 clubs combined (EPL 20 + La Liga 20 + Serie A 20 + Bundesliga 18 + Ligue 1 18)
 */
const SPORT_MAX_TEAMS_STANDARD: Record<string, number> = {
  NFL: 32,
  NBA: 30,
  MLB: 30,
  NHL: 32,
  NCAAF: 86,
  NCAAB: 80,
  SOCCER: 30, // default — refined below for MLS vs Euro
}
const SOCCER_EURO_MAX = 96
const SOCCER_MLS_MAX = 30

/** Resolve the per-sport max for team count. Accepts a soccer pipeline hint. */
export function getMaxTeamsForSport(
  sport: SupportedSport,
  soccerPipeline?: 'mls' | 'euro' | null
): number {
  if (sport === 'SOCCER') {
    return soccerPipeline === 'euro' ? SOCCER_EURO_MAX : SOCCER_MLS_MAX
  }
  return SPORT_MAX_TEAMS_STANDARD[sport] ?? 32
}

/** Universal simple-create team counts from 2 through the sport cap, inclusive. */
function evenTeamCountsUpTo(max: number): number[] {
  return UNIVERSAL_CREATE_TEAM_COUNTS.filter((n) => n <= max)
}

/** Fixed tournament pool sizes — user-facing tiers. */
const TOURNAMENT_POOL_SIZES = [32, 64, 96, 128, 160, 192, 224] as const

/** Big Brother: fixed house sizes (12 / 14 / 16 / 18). */
const BIG_BROTHER_SIZES = [12, 14, 16, 18] as const

/**
 * Team count options for the pill row.
 * - tournament → fixed tiers [32, 64, 96, 128, 160, 192, 224]
 * - guillotine → every count 4–35 (4–27 single elimination, 28–35 with double-elimination weeks)
 * - big_brother → fixed [12, 14, 16, 18]
 * - survivor → the fixed cast sizes in SURVIVOR_CREATE_CAST_SIZES (12–24, equal tribe splits)
 * - all others → even numbers 4 up to the sport's real-world club cap
 */
/**
 * Survivor cast sizes a league drafted today could still finish: a cast needs one vote per
 * manager beyond the finalists, at most two per scoring period. Late in a season the largest casts
 * stop fitting, so they are not offered rather than offered and refused. A later draft date can
 * still refuse a size listed here; the wizard and the server check that against the chosen date.
 * When nothing fits (an unverified season, say), the full list stays so the refusal is explained.
 */
function survivorCastSizesThatFitNow(sport: SupportedSport, sizes: readonly number[]): number[] {
  if (!isSurvivorPlanSport(sport)) return [...sizes]
  const fits = survivorCastSizesThatFitAt(sport, sizes, new Date())
  return fits.length > 0 ? fits : [...sizes]
}

/** The cast sizes a Survivor league created at `now` (and drafted then) could finish. Empty when none can. */
function survivorCastSizesThatFitAt(sport: SupportedSport, sizes: readonly number[], now: Date): number[] {
  if (!isSurvivorPlanSport(sport)) return [...sizes]
  const exile = normalizeSurvivorFoundationSettings({})
  const finalistCount = readSurvivorLateSeasonSettings({}).finalistCount
  const season = resolveLeagueCreationSeason(sport, now)
  return sizes.filter((castSize) => {
    try {
      buildSurvivorFullSeasonPlan({ sport, season, castSize, now, exileEnabled: exile.exileIslandEnabled, finalistCount })
      return true
    } catch {
      return false
    }
  })
}

function survivorListedCastSizes(sport: SupportedSport): readonly number[] {
  const seeded = getClientLeagueCreateOptionsCatalog()?.teamCountOptionsByConceptSport?.survivor?.[sport]
  return Array.isArray(seeded) && seeded.length > 0 ? seeded : SURVIVOR_CREATE_CAST_SIZES
}

export type FormatSeasonAvailability =
  | { available: true }
  /**
   * `backOn`: the Eastern day (YYYY-MM-DD) it can be created again, or null when that is not known yet.
   * `backForSeason`: the season it comes back for — always known, so there is always something to say.
   */
  | { available: false; backOn: string | null; backForSeason: number }

/**
 * Whether a format can be created for `sport` right now, or must wait for next season.
 *
 * ⚠ ONE RULEBOOK. A format is unavailable only where the rules that would refuse it at create already
 * say so — never a new rule here. Today that is Survivor alone: a cast needs a full season of votes
 * (`buildSurvivorFullSeasonPlan`, the check the wizard and `validateCreateLeague` run), so when no
 * listed cast size fits, Survivor cannot be created until the next season. Guillotine is NOT here on
 * purpose: by the owner's late-start rule (lib/guillotine/lateStartSeatMath.ts) it can start any week
 * with fewer seats. Big Brother and Zombie have no season-length rule to read.
 *
 * `backOn` is the day new leagues roll to the next season (`nextSeasonOpensOn`), and only when a cast
 * fits on that day — next season's calendar may not be verified yet, and a date that would still
 * refuse is not a date to promise.
 */
export function getFormatSeasonAvailability(
  sport: SupportedSport,
  leagueType: LeagueTypeId,
  now: Date = new Date(),
): FormatSeasonAvailability {
  if (leagueType !== 'survivor' || !isSurvivorPlanSport(sport)) return { available: true }
  const sizes = survivorListedCastSizes(sport)
  if (survivorCastSizesThatFitAt(sport, sizes, now).length > 0) return { available: true }
  const season = resolveLeagueCreationSeason(sport, now)
  // New leagues already join a season whose calendar is not verified (December's NFL leagues join
  // next September's season): it is back for THAT season. Otherwise this one is too far along.
  const backForSeason = planRegularSeasonLastDay(sport, season) == null ? season : season + 1
  const rollover = nextSeasonOpensOn(sport, now)
  // Noon Eastern on the rollover day: after midnight in New York whatever the offset.
  const fitsThen = rollover != null && survivorCastSizesThatFitAt(sport, sizes, new Date(`${rollover}T17:00:00Z`)).length > 0
  return { available: false, backOn: fitsThen ? rollover : null, backForSeason }
}

export function getTeamCountOptions(
  sport: SupportedSport,
  leagueType: LeagueTypeId,
  soccerPipeline?: 'mls' | 'euro' | null
): number[] {
  // Never bigger than the real league for a pro sport (lib/league/teamCountLimits.ts `capToRealLeague`).
  const sizes = capToRealLeague(sport, leagueType, listedTeamCountOptions(sport, leagueType, soccerPipeline))
  // A pro-sport Redraft or Dynasty league is offered only the sizes its players can fill
  // (lib/league-creation/playerSupply.ts), so the form never offers a size the server refuses.
  // A C2C league too: a college one drafts pros on its C2C side (owner's decision, 2026-11-22).
  if (leagueType !== 'redraft' && leagueType !== 'dynasty' && leagueType !== 'c2c') return sizes
  const supply = checkNewLeaguePlayerSupply({ sport, leagueType, teamCount: sizes[0] ?? 2 })
  return supply.verified ? sizes.filter((n) => n <= supply.maxTeams) : sizes
}

function listedTeamCountOptions(
  sport: SupportedSport,
  leagueType: LeagueTypeId,
  soccerPipeline?: 'mls' | 'euro' | null
): number[] {
  if (leagueType === 'zombie') return getZombieCreationTeamCounts(sport)
  if (leagueType === 'pirate') return [...PIRATE_TEAM_COUNT_OPTIONS[sport]]
  const catalog = getClientLeagueCreateOptionsCatalog()
  const seeded = catalog?.teamCountOptionsByConceptSport?.[leagueType]?.[sport]
  if (Array.isArray(seeded) && seeded.length > 0) {
    return leagueType === 'survivor' ? survivorCastSizesThatFitNow(sport, seeded) : [...seeded]
  }

  if (leagueType === 'dynasty') return [...NFL_DYNASTY_TEAM_COUNTS]
  if (leagueType === 'redraft') return [...UNIVERSAL_CREATE_TEAM_COUNTS]

  if (leagueType === 'tournament') {
    return [...TOURNAMENT_POOL_SIZES]
  }
  if (leagueType === 'big_brother') {
    return [...BIG_BROTHER_SIZES]
  }
  if (leagueType === 'guillotine') {
    return guillotineTeamCountOptions()
  }
  if (leagueType === 'survivor') {
    // This branch is only reached before `/api/leagues/create-options` resolves, or when it
    // fails — so a list that diverges from the catalog means Survivor offers different sizes
    // depending on whether one fetch succeeded. Both read SURVIVOR_CREATE_CAST_SIZES.
    return survivorCastSizesThatFitNow(sport, SURVIVOR_CREATE_CAST_SIZES)
  }
  const max = getMaxTeamsForSport(sport, soccerPipeline)
  return evenTeamCountsUpTo(max)
}

/** Pick a sensible default from the options list. */
export function getDefaultTeamCount(
  sport: SupportedSport,
  leagueType: LeagueTypeId,
  soccerPipeline?: 'mls' | 'euro' | null
): number {
  const opts = getTeamCountOptions(sport, leagueType, soccerPipeline)
  if (leagueType === 'zombie') return ZOMBIE_DEFAULT_MANAGERS
  if (leagueType === 'pirate' && opts.includes(PIRATE_DEFAULT_TEAM_COUNT[sport])) return PIRATE_DEFAULT_TEAM_COUNT[sport]
  if (opts.length === 0) return 12
  // Survivor starts at 16 managers (four tribes of four) when offered, else its smallest cast.
  if (leagueType === 'survivor') return opts.includes(16) ? 16 : opts[0]!
  // Survivor Guilly's default rules are a 22-team season (lib/survivor-guillotine/createFit.ts).
  if (leagueType === 'survivor_guillotine' && opts.includes(SG_CREATE_DEFAULT_TEAMS)) return SG_CREATE_DEFAULT_TEAMS
  // Prefer 12 if available, otherwise middle of the list
  if (opts.includes(12)) return 12
  return opts[Math.floor(opts.length / 2)] ?? opts[0]!
}

// ── Draft types ─────────────────────────────────────────────────────

/**
 * Execution modes shown on the create-league wizard.
 * Best Ball exposes `offline` + `auto` because those modes are part of the
 * core Best Ball product surface. Redraft, keeper, devy, survivor and dynasty offer
 * `offline` at creation too; other formats keep it settings-tab-only.
 */
const EXECUTION_DRAFT_IDS = ['auto', 'offline'] as const
const KEEPER_EXECUTION_DRAFT_IDS = ['auto', 'offline', 'team'] as const
const NON_PICKABLE_REDFRAFT_DRAFT_IDS = ['slow_draft'] as const

/** Widened string type so the UI can accept execution-mode ids that aren't Prisma DraftTypeIds. */
export type WizardDraftTypeId = DraftTypeId | 'auto' | 'offline' | 'team'

export interface DraftTypeOption {
  id: WizardDraftTypeId
  label: string
  hint: string
}

/** Draft types to show in the create-league wizard for a given league type + sport. */
export function getDraftTypeOptions(leagueType: LeagueTypeId, sport: SupportedSport = 'NFL'): DraftTypeOption[] {
  const catalog = getClientLeagueCreateOptionsCatalog()
  const seeded = catalog?.allowedDraftTypesByConcept?.[leagueType]

  // The canonical create endpoint validates against the format's full draft matrix.
  // Keep the wizard in sync so supported Linear and Auction drafts can be chosen at creation.
  const sportAllowed = getAllowedDraftTypesForFormat(sport, formatShellFor(leagueType))
  const seededNormalized = Array.isArray(seeded)
    ? seeded
        .map((dt) => resolveEffectiveDraftTypeForConcept(leagueType, dt))
        .filter((dt) => sportAllowed.includes(dt as DraftTypeId))
    : []
  const allowed = leagueType !== 'salary_cap' && seededNormalized.length > 0 ? seededNormalized : sportAllowed
  const result: DraftTypeOption[] = []
  const blocked = leagueType === 'redraft' ? new Set<string>(NON_PICKABLE_REDFRAFT_DRAFT_IDS) : new Set<string>()

  for (const dt of allowed) {
    if (blocked.has(dt)) continue

    result.push({
      id: dt as WizardDraftTypeId,
      label: getDraftTypeUiLabel(dt, leagueType),
      hint: getDraftTypeUiHint(dt),
    })
  }

  // Best Ball keeps execution modes visible on the create surface so the
  // underlying order algorithm and execution mode can both be selected up front.
  if (leagueType === 'pirate' || leagueType === 'best_ball' || leagueType === 'redraft' || leagueType === 'keeper' || leagueType === 'survivor_guillotine' || leagueType === 'salary_cap') {
    const existing = new Set(result.map((option) => option.id))
    const executionModes =
      leagueType === 'best_ball'
        ? BEST_BALL_DRAFT_MODES
        : leagueType === 'keeper'
          ? KEEPER_EXECUTION_DRAFT_IDS
          : EXECUTION_DRAFT_IDS
    for (const mode of executionModes) {
      if (mode === 'snake' || mode === 'linear' || mode === 'auction') continue
      if (existing.has(mode)) continue
      result.push({
        id: mode,
        label: mode === 'auto' ? 'Auto' : mode === 'team' ? 'Team' : 'Offline',
        hint:
          mode === 'auto'
            ? 'CPU drafts for every team'
            : mode === 'team'
              ? 'Co-managers share draft controls'
              : 'Commissioner records picks manually',
      })
    }
  } else if (leagueType === 'devy') {
    const existing = new Set(result.map((option) => option.id))
    for (const mode of EXECUTION_DRAFT_IDS) {
      if (existing.has(mode)) continue
      result.push({
        id: mode,
        label: mode === 'auto' ? 'Auto' : 'Offline',
        hint: mode === 'auto' ? 'CPU drafts for everyone' : 'Commissioner records picks manually',
      })
    }
  } else if (leagueType === 'survivor') {
    // Survivor runs one of five ways: a live snake, linear or auction room, the computer drafting
    // every tribe's roster, or an in-person draft the commissioner enters afterwards.
    const existing = new Set(result.map((option) => option.id))
    for (const mode of ['offline', 'auto'] as const) {
      if (existing.has(mode)) continue
      result.push({
        id: mode,
        label: mode === 'auto' ? 'Auto' : 'Offline',
        hint: mode === 'auto' ? 'The computer drafts every roster, start to finish' : 'Draft in person, then the commissioner enters the picks',
      })
    }
  } else if (leagueType !== 'big_brother' && leagueType !== 'zombie') {
    result.push({
      id: 'auto',
      label: 'Auto',
      hint: 'CPU drafts for everyone',
    })
    // A dynasty startup is often drafted in person; the commissioner enters the picks afterwards. So is a Guilly
    // draft, which the server already accepted as offline while the wizard left it out (2026-12-02).
    if ((leagueType === 'dynasty' || leagueType === 'guillotine') && !result.some((option) => option.id === 'offline')) {
      result.push({ id: 'offline', label: 'Offline', hint: 'Commissioner records picks manually' })
    }
  }

  return leagueType === 'survivor' || leagueType === 'survivor_guillotine'
    ? result.filter(option => isSurvivorCreationDraftMode(option.id))
    : result
}

/** Is a specific draft type allowed for this league type? */
export function isDraftTypeAllowedForType(draftType: WizardDraftTypeId | string, leagueType: LeagueTypeId): boolean {
  const options = getDraftTypeOptions(leagueType)
  return options.some((o) => o.id === draftType)
}

export function getIdpDraftTypeOptions(): DraftTypeOption[] {
  return [
    { id: 'snake', label: 'Snake', hint: 'Pick order reverses every round' },
    { id: 'linear', label: 'Linear', hint: 'Pick order stays fixed each round' },
    { id: 'auction', label: 'Auction', hint: 'Managers bid with budget for every player' },
    { id: 'offline', label: 'Offline', hint: 'Commissioner enters picks manually' },
    { id: 'auto', label: 'Auto', hint: 'CPU drafts all teams automatically' },
  ]
}

export function isIdpDraftTypeAllowed(draftType: WizardDraftTypeId | string): boolean {
  return getIdpDraftTypeOptions().some((option) => option.id === draftType)
}

// ── Effective draft type mapping ────────────────────────────────────

/** Map wizard selection to canonical API draft ids (devy/c2c specialty variants). */
export function resolveEffectiveDraftType(leagueType: LeagueTypeId, baseDraftType: WizardDraftTypeId | string): string {
  return resolveEffectiveDraftTypeForConcept(leagueType, String(baseDraftType))
}

// ── Survivor tribe helpers ──────────────────────────────────────────

/**
 * Tribe counts offered for a Survivor cast size.
 *
 * Prefers counts that divide the cast evenly. But 17 and 19 are valid cast sizes (see
 * {@link SURVIVOR_CAST_SIZE_OPTIONS}) and are prime, so the even-divisor rule alone returned an
 * EMPTY list — the create flow then rendered a "Starting Tribes" card with no selectable option.
 *
 * Uneven tribes are supported by the engine, not a workaround: `SurvivorTribeService` assigns
 * round-robin (`tribeIndex: i % tribeCount`) and `SurvivorSitOutEngine` models imbalance
 * explicitly via `tribeShuffleImbalanceThreshold`.
 *
 * Additive by construction: for any cast size with at least one even divisor the result is
 * byte-identical to the old rule, so only the previously-empty sizes change.
 */
export function getSurvivorTribeOptions(teamCount: number): number[] {
  return survivorTribeCountOptions(teamCount)
}

// ── 3RR availability ────────────────────────────────────────────────

export function isThirdRoundReversalAvailable(draftType: WizardDraftTypeId | string): boolean {
  const x = String(draftType).toLowerCase()
  return (
    x === 'snake' ||
    x === 'devy_snake' ||
    x === 'c2c_snake' ||
    x === 'mock_draft'
  )
}

// ── IDP helpers ─────────────────────────────────────────────────────

/** IDP is available for football (NFL + NCAAF). */
export function isIdpAvailableForSport(sport: SupportedSport): boolean {
  return supportsIdpLeagueSport(sport)
}

type ScoringSelection = {
  leagueType: LeagueTypeId
  sport: SupportedSport
  idpSelected: boolean
  /** King of the Hill on this base: points presets only (lib/king-of-the-hill/creation.ts). */
  kothSelected?: boolean
}

/** Survivor Guilly is a redraft shell: its draft matrix is redraft's, narrowed by its catalog entry. */
function formatShellFor(leagueType: LeagueTypeId): LeagueTypeId {
  return leagueType === 'survivor_guillotine' ? 'redraft' : leagueType
}

export function getScoringPresetOptionsForSelection(input: ScoringSelection): ScoringPresetOption[] {
  const raw = listScoringPresetOptions(input)
  const conceptId = input.idpSelected ? 'idp' : input.kothSelected ? 'king_of_the_hill' : input.leagueType
  const catalog = getClientLeagueCreateOptionsCatalog()
  const allowed = catalog?.allowedScoringPresetsByConceptSport?.[conceptId]?.[input.sport]

  if (!Array.isArray(allowed) || allowed.length === 0) {
    return raw
  }

  const allowedSet = new Set(allowed)
  const filtered = raw.filter((option) => allowedSet.has(option.id))
  return filtered.length > 0 ? filtered : raw
}

export function resolveValidScoringPresetIdForSelection(
  currentScoringPresetId: string,
  input: ScoringSelection,
): string {
  const options = getScoringPresetOptionsForSelection(input)
  if (options.length === 0) {
    return resolveScoringPresetId(currentScoringPresetId, input)
  }

  const resolved = resolveScoringPresetId(currentScoringPresetId, input)
  if (options.some((option) => option.id === resolved)) {
    return resolved
  }

  return options[0]?.id ?? resolved
}

export function resolveValidDraftTypeForSelection(input: {
  leagueType: LeagueTypeId
  sport: SupportedSport
  idpSelected: boolean
  currentDraftType: WizardDraftTypeId | string
}): WizardDraftTypeId {
  const options = input.idpSelected
    ? getIdpDraftTypeOptions()
    : getDraftTypeOptions(input.leagueType, input.sport)

  if (options.some((option) => option.id === input.currentDraftType)) {
    return input.currentDraftType as WizardDraftTypeId
  }

  return options[0]?.id ?? 'snake'
}
