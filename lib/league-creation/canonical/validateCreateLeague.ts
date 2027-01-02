import { zombieCreationLeagueCount } from '@/lib/zombie/creationPolicy'
import { readSurvivorLateSeasonSettings } from '@/lib/survivor/lateSeasonSettings'
import { validateTribeSlots } from '@/lib/survivor/survivorTribeIdentity'
import { normalizeSurvivorFoundationSettings } from '@/lib/survivor/survivorSettings'
import { buildSurvivorFullSeasonPlan } from '@/lib/survivor/survivorFullSeasonPlan'
import { isSurvivorPlanSport } from '@/lib/survivor/survivorPlanCalendar'
import { resolveLeagueCreationSeason } from '@/lib/season-week/leagueCreationSeason'
import { tournamentRoundEnds } from '@/lib/bestball/tournamentCalendar'
import { checkNewBestBallLeaguePool } from '@/lib/bestball/poolCapacity'
import { checkNewLeaguePlayerSupply } from '@/lib/league-creation/playerSupply'
import { supportsTwoWeekPeriods } from '@/lib/guillotine/eliminationPeriods'
import { supportsRotoChops } from '@/lib/guillotine/rotoChop'
/**
 * Create League (canonical) — request validation before preset engine + transaction.
 */

import { z } from 'zod'
import { resolveDynastyCreationRoster } from './dynastyCreationRoster'
import { isValidIanaTimeZone, toUtc } from '@/lib/timezone'
import { TE_PREMIUM_MAX_POINTS, isValidTePremiumPoints, sportOffersTePremium } from '@/lib/nfl-scoring/nflScoringSeedForCreate'
import type { LeagueSport } from '@prisma/client'
import { getSurvivorTribeOptions, getTeamCountOptions } from '@/lib/create-league-v2/rules-engine'
import { isImportedTeamCountAllowed } from '@/lib/league-creation/importedTeamCount'
import type { LeagueTypeId } from '@/lib/league-creation-wizard/types'
import {
  isDraftTypeAllowedForFormat,
  isLeagueFormatAllowedForSport,
} from '@/lib/league/format-engine'
import {
  normalizeDraftTypeForEngineValidation,
  resolveEffectiveDraftTypeForConcept,
} from '@/lib/draft-types/draftTypeRegistry'
import { DEFAULT_STARTUP_CAP_BY_SPORT } from '@/lib/salary-cap/constants'
import { isAllowedIdpDraftType, normalizeToSupportedSport, supportsIdpLeagueSport } from '@/lib/sport-scope'
import { normalizeConceptToFormat } from '@/lib/league-creation/canonical/normalizeConcept'
import { KOTH_POINTS_ONLY_MESSAGE, KOTH_TEAM_COUNTS, checkKothCreateSetup, isKothScoringPreset } from '@/lib/king-of-the-hill/creation'
import { checkRetiredConcept } from '@/lib/league-creation/retiredConcepts'
import { newLeagueRosterSettings } from '@/lib/league-creation/newLeagueRoster'
import { parsePositionLimits } from '@/lib/league/positionLimits'
import { positionLimitsInvalidMessage, positionLimitsProblem, positionLimitsProblemMessage } from '@/lib/league/positionLimitsFit'
import { MAX_FAAB_BUDGET, faabBudgetRefusal } from '@/lib/waiver-wire/faabBudgetLimit'
import {
  isSurvivorCreationSportAvailable,
  isSurvivorCreationDraftMode,
  SURVIVOR_CREATION_UNAVAILABLE_MESSAGE,
  readSurvivorEntryFee,
} from '@/lib/survivor/survivorCreationAvailability'
import type { SupportedSport } from '@/lib/create-league-v2/state'
import type { ValidationIssue } from '@/lib/league-creation/canonical/types'
import {
  bestBallMaxRegularWeeks,
  isBestBallSupportedSport,
  normalizeBestBallSettings,
} from '@/lib/bestball/rules'
import { isSupportedDevyCreateDraftType } from '@/lib/league-concepts/devyDefaults'
import { receptionPointsForScoringPresetId } from '@/lib/league-creation-preset/scoring-presets'
import { LINEUP_MODE_CREATE_LEAGUE_TYPES, lineupModesForSport, parseLineupMode } from '@/lib/redraft/lineupModeSwitch'
import {
  PROSPECT_STASH_UNAVAILABLE_CODE,
  PROSPECT_STASH_UNAVAILABLE_MESSAGE,
  sportSupportsProspectStash,
  leagueSupportsTaxiDevy,
} from '@/lib/league-creation/prospectStashPolicy'

/** Maps execution modes (offline/auto/team) to a core draft id for format-engine checks. */
export function normalizeDraftTypeForEngine(draftType: string): string {
  return normalizeDraftTypeForEngineValidation(draftType)
}

const FORBIDDEN_CREATE_LEAGUE_USER_KEYS = [
  'userId',
  'user_id',
  'commissionerUserId',
  'commissionerId',
  'ownerUserId',
  'appUserId',
] as const

export function stripForbiddenCreateLeagueFields(input: unknown): {
  body: unknown
  strippedKeys: string[]
} {
  if (!input || typeof input !== 'object') {
    return { body: input, strippedKeys: [] }
  }
  const o = { ...(input as Record<string, unknown>) }
  const strippedKeys: string[] = []
  for (const k of FORBIDDEN_CREATE_LEAGUE_USER_KEYS) {
    if (k in o && o[k] !== undefined) {
      strippedKeys.push(k)
      delete o[k]
    }
  }
  return { body: o, strippedKeys }
}

const dynastyCreationChoicesSchema = z.object({
  startupRosterDepth: z.number().int().min(1).max(80).optional(),
  benchCount: z.number().int().min(0).max(50).optional(),
  irCount: z.number().int().min(0).max(10).optional(),
  taxiSlots: z.number().int().min(0).max(20).optional(),
  regularSeasonWeeks: z.number().int().min(6).max(40).optional(),
  playoffTeamCount: z.number().int().min(2).max(32).optional(),
  waiverTypeRecommended: z.enum(['faab', 'rolling', 'reverse_standings']).optional(),
  faabBudget: z.number().int().min(0).max(MAX_FAAB_BUDGET).optional(),
}).passthrough()

const SPORTS = z.enum(['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER'])

const createLeagueBodySchema = z.object({
  concept: z.string().min(1).max(64),
  sport: SPORTS,
  scoringPreset: z.string().trim().min(1).max(96),
  teamCount: z.number().int().min(2).max(256),
  draftType: z.string().min(1).max(32),
  /*
   * 🛑 TRIM FIRST. zod runs these checks in the order written, so `.min(1).trim()` measured the name
   * BEFORE trimming: "   " passed `min(1)` and was then saved as an EMPTY league name. Only callers that
   * skip the wizard could send it (the wizard trims), but the server is the rule. docs/STATUS.md §3 bug 9.
   */
  leagueName: z.string().trim().min(1).max(100),
  conceptSetup: z.record(z.string(), z.unknown()).optional().nullable(),
  soccerPipeline: z.enum(['mls', 'euro']).optional().nullable(),
  timezone: z.string().trim().min(1).max(64).refine(isValidIanaTimeZone, 'Choose a valid IANA timezone').optional(),
  language: z.enum(['en', 'es']).optional(),
  tradeReviewMode: z.enum(['commissioner', 'league_vote', 'instant', 'none']).optional(),
})

export type ValidatedCreateLeagueBody = z.infer<typeof createLeagueBodySchema> & {
  sport: LeagueSport
}

type ValidateCreateLeagueResult =
  | { ok: true; data: ValidatedCreateLeagueBody }
  | { ok: false; error: string; status: number; errors: ValidationIssue[] }

function issuesFromZod(err: z.ZodError): ValidationIssue[] {
  return err.issues.map((i) => ({
    path: i.path.join('.') || 'request',
    message: i.message,
    code: i.code,
  }))
}

/**
 * Structural + business validation (format-engine allowlists, team counts).
 */
export function validateCreatePayload(
  input: unknown,
  options: {
    /**
     * Set only when the request carries over an imported league: that league's real team count.
     * A request for exactly this count is accepted for the import-flexible league types even when
     * the native list lacks it (see lib/league-creation/importedTeamCount.ts).
     */
    importedTeamCount?: number | null
  } = {},
): ValidateCreateLeagueResult {
  const stripped = stripForbiddenCreateLeagueFields(input)
  const parsed = createLeagueBodySchema.safeParse(stripped.body)
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Invalid request',
      status: 400,
      errors: issuesFromZod(parsed.error),
    }
  }

  const data = parsed.data as ValidatedCreateLeagueBody
  const sport = normalizeToSupportedSport(data.sport)
  const schedule = data.conceptSetup ?? {}
  const date = schedule.draftDate
  const time = schedule.draftTime
  const zone = schedule.draftTimezone ?? data.timezone ?? 'America/New_York'
  const scheduleErrors: ValidationIssue[] = []
  if (schedule.draftTimezone != null && (typeof zone !== 'string' || !isValidIanaTimeZone(zone))) {
    scheduleErrors.push({ path: 'conceptSetup.draftTimezone', message: 'Choose a valid draft timezone' })
  }
  if (date || time) {
    const validDate = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date
    const validTime = typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time)
    if (!validDate) scheduleErrors.push({ path: 'conceptSetup.draftDate', message: 'Choose a valid draft date' })
    if (!validTime) scheduleErrors.push({ path: 'conceptSetup.draftTime', message: 'Choose a valid draft time' })
    if (validDate && validTime && typeof zone === 'string' && isValidIanaTimeZone(zone) &&
        Number.isNaN(toUtc(date as string, time as string, zone).getTime())) {
      scheduleErrors.push({ path: 'conceptSetup.draftDate', message: 'Choose a valid draft schedule' })
    }
  }
  if (scheduleErrors.length) {
    return { ok: false, error: scheduleErrors[0].message, status: 400, errors: scheduleErrors }
  }

  if (sport === 'SOCCER' && !data.soccerPipeline) {
    return {
      ok: false,
      error: 'Soccer requires soccerPipeline (mls or euro)',
      status: 400,
      errors: [{ path: 'soccerPipeline', message: 'Choose MLS or European pipeline for Soccer' }],
    }
  }
  if (sport !== 'SOCCER' && data.soccerPipeline) {
    return {
      ok: false,
      error: 'soccerPipeline is only valid for Soccer',
      status: 400,
      errors: [{ path: 'soccerPipeline', message: 'Remove soccerPipeline unless sport is SOCCER' }],
    }
  }

  const normalized = normalizeConceptToFormat(data.concept, data.conceptSetup)
  if (!normalized) {
    return {
      ok: false,
      error: 'Unknown league concept',
      status: 400,
      errors: [{ path: 'concept', message: 'Invalid or unsupported concept' }],
    }
  }

  // Retired concepts may no longer be created. Checked against the NORMALISED
  // format id, so casing ("TOURNAMENT"), surrounding whitespace and alias
  // spellings are all covered — `normalizeConceptToFormat` folds them first.
  // Reads and imports of existing leagues are deliberately unaffected.
  const retired = checkRetiredConcept(normalized.formatId)
  if (retired) {
    return {
      ok: false,
      error: retired.message,
      status: 400,
      errors: [{ path: 'concept', message: retired.message, code: retired.code }],
    }
  }

  const formatId = normalized.formatId
  // The FAAB budget can be sent for any format (createCanonicalLeagueInTransaction applies it where the league bids).
  const faabBudget = data.conceptSetup?.faabBudget
  if (faabBudget != null && !(typeof faabBudget === 'number' && Number.isInteger(faabBudget) && faabBudget >= 0 && faabBudget <= MAX_FAAB_BUDGET)) {
    const message = faabBudgetRefusal()
    return { ok: false, status: 400, error: message, errors: [{ path: 'conceptSetup.faabBudget', message }] }
  }
  // Position limits (lib/league/positionLimits.ts): the checks League Settings makes, against the roster this league will save.
  if (data.conceptSetup?.positionLimits != null) {
    const limits = parsePositionLimits(sport, data.conceptSetup.positionLimits)
    const roster = newLeagueRosterSettings({
      sport, formatId, idp: normalized.aliasTags.includes('idp'), conceptSetup: data.conceptSetup, scoringPreset: data.scoringPreset,
    })
    const problem = limits && roster ? positionLimitsProblem(sport, roster, limits) : null
    const message = !limits ? positionLimitsInvalidMessage() : problem ? positionLimitsProblemMessage(problem) : null
    if (message) return { ok: false, status: 400, error: message, errors: [{ path: 'conceptSetup.positionLimits', message }] }
  }
  // King of the Hill: a Redraft or Keeper league with a crown (lib/king-of-the-hill/). Its own rules are
  // checked here; everything else below is the base format's, which is what `formatId` now names.
  const kingOfTheHill = normalized.aliasTags.includes('king_of_the_hill')
  if (kingOfTheHill) {
    const issue = checkKothCreateSetup(data.conceptSetup)
    if (issue) return { ok: false, status: 400, error: issue.message, errors: [issue] }
    if (!isKothScoringPreset(sport, data.scoringPreset)) {
      return { ok: false, status: 400, error: KOTH_POINTS_ONLY_MESSAGE,
        errors: [{ path: 'scoringPreset', message: KOTH_POINTS_ONLY_MESSAGE, code: 'KOTH_POINTS_SCORING_ONLY' }] }
    }
  }
  if (formatId === 'zombie') {
    try { zombieCreationLeagueCount(data.conceptSetup) } catch (error) {
      const message = error instanceof Error ? error.message : 'Invalid Zombie league count.'
      return { ok: false, status: 400, error: message,
        errors: [{ path: 'conceptSetup.zombieLeagueCount', message }] }
    }
  } else if (data.conceptSetup?.zombieLeagueCount != null && data.conceptSetup.zombieLeagueCount !== 1) {
    const message = 'Multiple leagues can be created together only for a Zombie universe.'
    return { ok: false, status: 400, error: message,
      errors: [{ path: 'conceptSetup.zombieLeagueCount', message }] }
  }
  const isSurvivorFormat = formatId === 'survivor' || normalized.aliasTags.includes('survivor_guillotine')
  if (sport === 'SOCCER' && isSurvivorFormat && data.soccerPipeline !== 'euro') {
    const message = 'Survivor Soccer uses the verified European scoring calendar. Choose the European player pool.'
    return { ok: false, status: 400, error: message, errors: [{ path: 'soccerPipeline', message }] }
  }
  if (formatId === 'survivor' && !isSurvivorCreationSportAvailable(sport)) {
    return { ok: false, error: SURVIVOR_CREATION_UNAVAILABLE_MESSAGE, status: 400,
      errors: [{ path: 'sport', message: SURVIVOR_CREATION_UNAVAILABLE_MESSAGE }] }
  }
  if (formatId === 'survivor') {
    const fee = readSurvivorEntryFee(
      data.conceptSetup?.survivorEntryFeeMode ?? data.conceptSetup?.survivor_entry_fee_mode,
      data.conceptSetup?.survivorEntryFeeAmountCents ?? data.conceptSetup?.survivor_entry_fee_amount_cents,
    )
    if ('error' in fee) {
      return { ok: false, error: fee.error, status: 400,
        errors: [{ path: 'conceptSetup.survivorEntryFeeAmountCents', message: fee.error }] }
    }
  }
  if (!leagueSupportsTaxiDevy({ leagueType: formatId })) {
    const setup = data.conceptSetup ?? {}
    const taxi = Number(setup.taxiSlots ?? setup.taxiSize ?? 0)
    const devy = Number(setup.devySlots ?? setup.devySize ?? 0)
    const path = Number.isFinite(taxi) && taxi > 0 ? 'conceptSetup.taxiSlots'
      : Number.isFinite(devy) && devy > 0 ? 'conceptSetup.devySlots'
      : setup.devyRoundsEnabled === true ? 'conceptSetup.devyRoundsEnabled' : null
    if (path) {
      const message = 'Taxi and devy slots are available only in Dynasty, Devy, Salary Cap, and C2C leagues.'
      return { ok: false, status: 400, error: message, errors: [{ path, message, code: 'TAXI_DEVY_NOT_AVAILABLE' }] }
    }
  }
  // NHL / MLB have no prospect pool: refuse devy rounds. A taxi squad is fine (owner 2026-11-30).
  if (!sportSupportsProspectStash(sport)) {
    const setup = data.conceptSetup ?? {}
    const path = setup.devyRoundsEnabled === true ? 'conceptSetup.devyRoundsEnabled' : null
    if (path) {
      return { ok: false, status: 400, error: PROSPECT_STASH_UNAVAILABLE_MESSAGE,
        errors: [{ path, message: PROSPECT_STASH_UNAVAILABLE_MESSAGE, code: PROSPECT_STASH_UNAVAILABLE_CODE }] }
    }
  }
  if (formatId === 'dynasty') {
    const choices = dynastyCreationChoicesSchema.safeParse(data.conceptSetup ?? {})
    if (!choices.success) {
      return { ok: false, error: choices.error.issues[0]?.message ?? 'Invalid dynasty settings', status: 400,
        errors: issuesFromZod(choices.error).map((issue) => ({ ...issue, path: 'conceptSetup.' + issue.path })) }
    }
    if (typeof choices.data.startupRosterDepth === 'number' &&
        choices.data.startupRosterDepth > resolveDynastyCreationRoster(data.sport, choices.data, data.scoringPreset).totalRosterSlots) {
      return { ok: false, error: 'Startup draft rounds exceed roster capacity', status: 400,
        errors: [{ path: 'conceptSetup.startupRosterDepth', message: 'Add roster slots or reduce startup draft rounds so the draft can finish' }] }
    }
    if (typeof choices.data.playoffTeamCount === 'number' && choices.data.playoffTeamCount > data.teamCount) {
      return { ok: false, error: 'Playoff teams cannot exceed team count', status: 400,
        errors: [{ path: 'conceptSetup.playoffTeamCount', message: 'Playoff teams cannot exceed team count' }] }
    }
  }
  const idpRequested = normalized.aliasTags.includes('idp')
  const rawDraftType = String(data.draftType ?? '').trim().toLowerCase()
  if (formatId === 'pirate' && !['snake', 'auction', 'offline', 'auto'].includes(rawDraftType)) {
    const message = 'Choose snake, auction, offline, or auto for a Pirate draft.'
    return { ok: false, status: 400, error: message, errors: [{ path: 'draftType', message }] }
  }
  if (isSurvivorFormat && !isSurvivorCreationDraftMode(rawDraftType)) {
    const message = 'Choose snake, auction, offline, or auto for a Survivor draft.'
    return { ok: false, status: 400, error: message, errors: [{ path: 'draftType', message }] }
  }

  if (formatId === 'redraft' && rawDraftType === 'slow_draft') {
    return {
      ok: false,
      error: 'Slow draft is controlled by draft clock settings, not a draft type',
      status: 400,
      errors: [
        {
          path: 'draftType',
          message: 'Choose snake, linear, auction, offline, or auto. Use a longer pick clock for a slow draft.',
        },
      ],
    }
  }

  if (idpRequested && !supportsIdpLeagueSport(sport)) {
    return {
      ok: false,
      error: 'IDP leagues are available only for NFL and NCAAF',
      status: 400,
      errors: [{ path: 'sport', message: `IDP is not supported for ${sport}` }],
    }
  }

  // A football scoring preset (it carries points per reception) on a non-football league is the
  // "NBA league scored as Half PPR" shape. The catalog check in the handler is skipped for a concept
  // the catalog does not list, so the invariant is enforced here, for every concept.
  if (receptionPointsForScoringPresetId(data.scoringPreset) != null && sport !== 'NFL' && sport !== 'NCAAF') {
    return {
      ok: false,
      error: 'Selected scoring preset is not available for this sport',
      status: 400,
      errors: [{ path: 'scoringPreset', message: `Scoring preset ${data.scoringPreset} is a football preset and is not valid for ${sport}` }],
    }
  }

  if (!isLeagueFormatAllowedForSport(sport, formatId)) {
    return {
      ok: false,
      error: 'This concept is not available for the selected sport',
      status: 400,
      errors: [{ path: 'concept', message: `Concept "${formatId}" is not valid for ${sport}` }],
    }
  }

  if (formatId === 'salary_cap') {
    if (!['auction', 'snake', 'offline', 'auto'].includes(data.draftType)) {
      const message = 'Choose auction, snake, offline, or auto for a Salary Cap draft.'
      return { ok: false, status: 400, error: message, errors: [{ path: 'draftType', message }] }
    }
    const setup = data.conceptSetup ?? {}
    const cap = setup.totalCap ?? (DEFAULT_STARTUP_CAP_BY_SPORT[sport] ?? 250)
    const holdback = data.draftType === 'auction' ? setup.auctionHoldback ?? 50 : 0
    if (typeof cap !== 'number' || !Number.isSafeInteger(cap) || cap < 1 || cap > 10_000) {
      const message = 'Enter a salary cap between $1 and $10,000.'
      return { ok: false, status: 400, error: message, errors: [{ path: 'conceptSetup.totalCap', message }] }
    }
    if (typeof holdback !== 'number' || !Number.isSafeInteger(holdback) || holdback < 0 || holdback >= cap) {
      const message = 'The auction reserve must be a whole dollar amount below the salary cap.'
      return { ok: false, status: 400, error: message, errors: [{ path: 'conceptSetup.auctionHoldback', message }] }
    }
  }
  const engineBase = normalizeDraftTypeForEngineValidation(data.draftType)
  if (formatId === 'devy' && !isSupportedDevyCreateDraftType(data.draftType)) {
    return {
      ok: false,
      error: 'Invalid draft type for Devy leagues',
      status: 400,
      errors: [
        {
          path: 'draftType',
          message: 'Devy leagues support devy_snake, devy_linear, devy_auction, snake, linear, auction, mock_draft, offline, or auto',
        },
      ],
    }
  }
  if (idpRequested && !isAllowedIdpDraftType(data.draftType)) {
    return {
      ok: false,
      error: 'Invalid draft type for IDP leagues',
      status: 400,
      errors: [
        {
          path: 'draftType',
          message: 'IDP leagues support snake, linear, auction, offline, or auto',
        },
      ],
    }
  }
  const engineDraft = resolveEffectiveDraftTypeForConcept(formatId as LeagueTypeId, engineBase)
  if (!isDraftTypeAllowedForFormat(sport, formatId, engineDraft)) {
    return {
      ok: false,
      error: 'Invalid draft type for this concept and sport',
      status: 400,
      errors: [
        {
          path: 'draftType',
          message: `Draft type "${data.draftType}" is not allowed for ${formatId} / ${sport}`,
        },
      ],
    }
  }

  /*
   * A pro-sport Redraft or Dynasty league must fit the sport's players (lib/league-creation/
   * playerSupply.ts): the form offers 250 teams in every sport and a 250-team NFL draft runs dry.
   * Checked before the size list, so the answer is the reason and not a list of 73 numbers.
   * College leagues are not checked. A league carried over from an import keeps the size it has.
   */
  // C2C as well: a college C2C league's pro side must fit the pro sport (owner's decision, 2026-11-22).
  if ((formatId === 'redraft' || formatId === 'dynasty' || formatId === 'c2c') && !(options.importedTeamCount != null && options.importedTeamCount === data.teamCount)) {
    const supply = checkNewLeaguePlayerSupply({ sport, leagueType: idpRequested ? 'idp' : formatId, teamCount: data.teamCount })
    if (!supply.ok && supply.message) {
      return {
        ok: false,
        status: 400,
        error: supply.message,
        errors: [{ path: 'teamCount', message: supply.message, code: 'PLAYER_SUPPLY_EXHAUSTED' }],
      }
    }
  }

  // A King of the Hill league offers the sizes its base does, within its own range.
  const teamOpts = getTeamCountOptions(sport as SupportedSport, formatId as LeagueTypeId, data.soccerPipeline ?? null)
    .filter((n) => !kingOfTheHill || KOTH_TEAM_COUNTS.includes(n))

  const importedCountAccepted =
    options.importedTeamCount != null &&
    options.importedTeamCount === data.teamCount &&
    isImportedTeamCountAllowed(idpRequested ? 'idp' : formatId, data.teamCount, teamOpts)

  if (!teamOpts.includes(data.teamCount) && !importedCountAccepted) {
    return {
      ok: false,
      error: 'Invalid team count for this concept and sport',
      status: 400,
      errors: [
        {
          path: 'teamCount',
          message: `Team count must be one of: ${teamOpts.join(', ')}`,
        },
      ],
    }
  }

  const tePremiumPoints = data.conceptSetup?.tePremiumPoints
  if (tePremiumPoints !== undefined && tePremiumPoints !== null) {
    if (!sportOffersTePremium(sport) || !isValidTePremiumPoints(tePremiumPoints)) {
      const message = !sportOffersTePremium(sport)
        ? 'TE premium is available for NFL and college football leagues'
        : `TE premium must be more than 0 and at most ${TE_PREMIUM_MAX_POINTS} points per catch, to two decimals`
      return { ok: false, status: 400, error: message, errors: [{ path: 'conceptSetup.tePremiumPoints', message }] }
    }
  }

  // Daily, weekly or Lock-In lineups (lib/redraft/lineupModeSwitch.ts). Absent = the sport's default.
  const lineupMode = data.conceptSetup?.lineupMode
  if (lineupMode !== undefined && lineupMode !== null) {
    const mode = parseLineupMode(lineupMode)
    const modes = LINEUP_MODE_CREATE_LEAGUE_TYPES.has(formatId) ? lineupModesForSport(sport) : []
    if (!mode || !modes.includes(mode)) {
      const message = !modes.length
        ? 'Daily, weekly and Lock-In lineups are a choice in NBA, NHL, MLB and college basketball redraft, keeper and dynasty leagues'
        : !mode
          ? 'Lineups must be daily, weekly or lock_in'
          : 'Lock-In is only available in NBA, NHL and MLB leagues'
      return { ok: false, status: 400, error: message, errors: [{ path: 'conceptSetup.lineupMode', message }] }
    }
  }

  if (formatId === 'survivor') {
    const tribeCount = data.conceptSetup?.survivorTribeCount
    if (tribeCount !== undefined && (typeof tribeCount !== 'number' || !getSurvivorTribeOptions(data.teamCount).includes(tribeCount))) {
      return { ok: false, status: 400, error: 'Choose a valid number of Survivor tribes for this cast size',
        errors: [{ path: 'conceptSetup.survivorTribeCount', message: 'Choose a valid number of Survivor tribes for this cast size' }] }
    }
    const role = data.conceptSetup?.commissionerParticipationMode
    if (role !== undefined && role !== 'participating_player' && role !== 'non_participating_host') {
      return { ok: false, status: 400, error: 'Choose whether the commissioner plays or hosts',
        errors: [{ path: 'conceptSetup.commissionerParticipationMode', message: 'Choose whether the commissioner plays or hosts' }] }
    }
  }

  if (stripped.strippedKeys.length > 0) {
    // non-fatal — caller may log
  }

  if (formatId === 'best_ball') {
    if (!isBestBallSupportedSport(sport)) {
      return {
        ok: false,
        error: 'Best Ball is not supported for this sport',
        status: 400,
        errors: [{ path: 'sport', message: `Best Ball is not available for ${sport}` }],
      }
    }
    const bestBall = normalizeBestBallSettings({
      newLeague: true,
          teamCount: data.teamCount,
      sport,
      conceptSetup: (data.conceptSetup ?? null) as Record<string, unknown> | null,
      draftType: data.draftType,
      timezone: data.timezone ?? null,
      language: data.language ?? null,
    })
    if (bestBall.contestStructure === 'tournament') {
      try {
        const ends = tournamentRoundEnds(bestBall)
        if (ends.length === 1 && data.teamCount > bestBall.podSize) throw new Error('Add an advancement round when the field contains more than one pod')
        if (bestBall.scoringPeriod !== 'weekly') throw new Error('Tournament advancement currently requires weekly scoring')
        if (sport === 'NFL' && ends.at(-1)! > 18) throw new Error('NFL tournament rounds must finish by week 18')
      } catch (error) {
        return { ok: false, status: 400, error: (error as Error).message, errors: [{ path: 'conceptSetup.bestBall.roundEndWeeks', message: (error as Error).message }] }
      }
    }
    if (bestBall.mode === 'underdog' && (bestBall.waiversEnabled || bestBall.tradesEnabled || bestBall.substitutionsEnabled)) {
      return {
        ok: false,
        error: 'Underdog-style Best Ball does not allow waivers, trades, or manual substitutions',
        status: 400,
        errors: [
          {
            path: 'conceptSetup.bestBall',
            message: 'Underdog-style Best Ball must keep waivers, trades, and manual substitutions disabled',
          },
        ],
      }
    }
    if (bestBall.playoffTeams > data.teamCount) {
      return {
        ok: false,
        error: 'Playoff teams cannot exceed team count',
        status: 400,
        errors: [{ path: 'conceptSetup.bestBall.playoffTeams', message: 'Playoff teams cannot exceed the number of teams in the league' }],
      }
    }
    if (bestBall.contestStructure !== 'tournament') {
      const bracketTeams = bestBall.playoffFormat === 'none' ? 0 : bestBall.playoffTeams
      const maxWeeks = bestBallMaxRegularWeeks(bestBall.sport, bracketTeams)
      // The NCAAF engine places brackets on its fixed calendar before saving the league.
      if ((sport !== 'NCAAF' || bracketTeams < 2) && bestBall.regularSeasonLength > maxWeeks) {
        const message = "The regular season and playoffs must fit in the sport's season."
        return { ok: false, status: 400, error: message, errors: [{ path: 'conceptSetup.bestBall.regularSeasonLength', message }] }
      }
    }
  }

  /*
   * Best ball lineups fill every starter seat for every team from what it drafted, so the league's
   * seats must fit the sport's player pool (lib/bestball/poolCapacity.ts). Checked against the roster
   * template bootstrap installs for this league type: `best_ball` for Classic Best Ball, the Guilly
   * template for a best ball Guilly league. Tight-but-possible is a wizard warning, not a refusal.
   */
  const bestBallLeagueType =
    formatId === 'best_ball' ? 'best_ball' : formatId === 'guillotine' && schedule.guillotineBestBall === true ? 'guillotine' : null
  if (bestBallLeagueType) {
    const poolCheck = checkNewBestBallLeaguePool({ sport, leagueType: bestBallLeagueType, teamCount: data.teamCount })
    if (poolCheck.refusals.length > 0) {
      return {
        ok: false,
        status: 400,
        error: poolCheck.refusals[0].message,
        errors: poolCheck.refusals.map((r) => ({ path: 'teamCount', message: r.message, code: 'BEST_BALL_POOL_EXHAUSTED' })),
      }
    }
  }

  // Two-week Guilly elimination periods (lib/guillotine/eliminationPeriods.ts): Guilly only. Refused rather
  // than dropped, so a league is never created on a period length it did not ask for.
  if (schedule.guillotinePeriodWeeks !== undefined && schedule.guillotinePeriodWeeks !== 1) {
    const message =
      schedule.guillotinePeriodWeeks !== 2 && schedule.guillotinePeriodWeeks !== 3 && schedule.guillotinePeriodWeeks !== 4
        ? 'An elimination period is one to four weeks.'
        : formatId !== 'guillotine' || !supportsTwoWeekPeriods(sport)
          ? 'Multi-week elimination periods are for Guilly leagues.'
          : null
    if (message) return { ok: false, status: 400, error: message, errors: [{ path: 'conceptSetup.guillotinePeriodWeeks', message }] }
  }

  // Wipeout (lib/guillotine/wipeout.ts): Guilly only, and only the two names.
  if (schedule.guillotineMode !== undefined && schedule.guillotineMode !== 'chop') {
    const message = schedule.guillotineMode !== 'wipeout'
      ? 'A Guilly league chops teams or wipes rosters.'
      : formatId !== 'guillotine'
        ? 'Wipeout is a Guilly league format.'
        : null
    if (message) return { ok: false, status: 400, error: message, errors: [{ path: 'conceptSetup.guillotineMode', message }] }
  }

  // Roto chops (lib/guillotine/rotoChop.ts): Guilly in a sport with categories. 'points' is always accepted —
  // it is how a creator opts out of a sport's roto default (lib/guillotine/sportCreationDefaults.ts).
  if (schedule.guillotineChopScoring !== undefined && schedule.guillotineChopScoring !== 'points') {
    const message =
      schedule.guillotineChopScoring !== 'roto'
        ? 'A chop is decided by points or by roto.'
        : formatId !== 'guillotine' || !supportsRotoChops(sport)
          ? 'Roto chops are for Guilly leagues in basketball, baseball and hockey.'
          : null
    if (message) return { ok: false, status: 400, error: message, errors: [{ path: 'conceptSetup.guillotineChopScoring', message }] }
  }

  if (formatId === 'survivor' && schedule.survivorTribeSlots !== undefined) {
    const count = Number(schedule.survivorTribeCount ?? 4)
    const message = validateTribeSlots(schedule.survivorTribeSlots, data.teamCount, count)
    if (message) return { ok: false, status: 400, error: message, errors: [{ path: 'conceptSetup.survivorTribeSlots', message }] }
  }
  if (formatId === 'survivor' && isSurvivorPlanSport(sport)) {
    try {
      if (schedule.survivorSeasonEndWeek !== undefined && typeof schedule.survivorSeasonEndWeek !== 'number') throw new Error('Survivor end week must be a number.')
      const draftAt = typeof date === 'string' && typeof time === 'string' ? toUtc(date, time, String(zone)) : undefined
      if (draftAt && draftAt.getTime() <= Date.now()) throw new Error('Choose a future Survivor draft date and time.')
      const exileSettings = normalizeSurvivorFoundationSettings(schedule)
      buildSurvivorFullSeasonPlan({ exileEnabled: exileSettings.exileIslandEnabled, exileReturnWeek: typeof schedule.exileReturnWeek === 'number' || typeof schedule.survivorExileReturnWeek === 'number' ? exileSettings.exileReturnWeek : undefined, finalistCount: readSurvivorLateSeasonSettings(schedule).finalistCount, sport, season: resolveLeagueCreationSeason(sport), castSize: data.teamCount, draftAt,
        eliminationOverrides: schedule.survivorEliminationOverrides,
        endWeek: typeof schedule.survivorSeasonEndWeek === 'number' ? schedule.survivorSeasonEndWeek : undefined })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Invalid Survivor season calendar'
      return { ok: false, status: 400, error: message, errors: [{ path: 'conceptSetup.survivorSeasonEndWeek', message }] }
    }
  }
  return { ok: true, data: { ...data, sport } }
}
