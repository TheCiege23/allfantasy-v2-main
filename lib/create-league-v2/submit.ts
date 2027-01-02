/**
 * Create League v2 — submit handler.
 *
 * Routing:
 *   - tournament → POST /api/tournament/create
 *   - all other formats → POST /api/leagues (canonical preset engine + Prisma transaction)
 */

import { isSurvivorTwistPresetId, SURVIVOR_TWIST_PRESET_DEFAULT } from '@/lib/survivor/survivorTwistPresets'
import type { CreateLeagueV2State } from './state'
import { getDefaultKeeperSetup } from './state'
import { createFaabBudget } from './faabBudget'
import { createPositionLimits } from './positionLimits'
import { survivorGuillySeasonForWizard } from './survivorGuillySeason'
import { getEffectiveLeagueType, isDynastyConcept, kingOfTheHillRulesFor, resolveBestBallSetupForWizard } from './state'
import { bestBallCompetitionOf } from './bestBallWizard'
import { lineupChoiceForWizard } from './scoringAndLineups'
import { finalizeCanonicalCreatePayload } from '@/lib/league-creation/normalizeCreateLeaguePayload'
import { resolveEffectiveDraftType, isThirdRoundReversalAvailable } from '@/lib/create-league-v2/rules-engine'
import { buildPostCreateLeagueHomeHref } from '@/lib/league/post-create-navigation'
import type { LeagueTypeId } from '@/lib/league-creation-wizard/types'
import { normalizeBestBallSettings } from '@/lib/bestball/rules'
import { trackMetaEventsFromResponse } from '@/lib/meta-client'
import { getEnabledPremiumAdvancedSettings } from '@/lib/create-league-v2/simple-create'
import { parseSurvivorDuesUsd } from '@/lib/survivor/survivorCreationAvailability'
import { sportOffersTePremium } from '@/lib/nfl-scoring/nflScoringSeedForCreate'
import { guillotineWizardConceptSetup } from '@/lib/guillotine/sportCreationDefaults'
import { hasPositionLimits } from '@/lib/league/positionLimits'
import { parseServerFieldErrors } from './serverFieldErrors'

export const CREATE_NETWORK_ERROR = "Couldn't reach AllFantasy, so your league wasn't created. Check your connection and try again."

/** Execution modes must stay verbatim on the wire so persistence keeps isOffline / isAuto flags. */
const EXECUTION_DRAFT_IDS = new Set(['offline', 'auto', 'team'])

/**
 * Maps wizard draft ids to format-engine ids for POST /api/leagues.
 * Devy/C2C: snake → devy_snake / c2c_snake, auction → devy_auction / c2c_auction (see resolveEffectiveDraftType).
 */
function canonicalDraftTypeForApi(state: CreateLeagueV2State): string {
  const lt = getEffectiveLeagueType(state) as LeagueTypeId
  const raw = state.draftType
  const lower = String(raw).toLowerCase()
  if (lt !== 'devy' && lt !== 'c2c') {
    return raw
  }
  if (EXECUTION_DRAFT_IDS.has(lower)) {
    return raw
  }
  return resolveEffectiveDraftType(lt, raw)
}

/** Maps API validation `path` (e.g. teamCount) → message for inline UI. */
export type CreateLeagueFieldErrors = Partial<Record<string, string>>

export interface CreateLeagueV2Result {
  ok: boolean
  leagueId?: string
  error?: string
  redirectTo?: string
  fieldErrors?: CreateLeagueFieldErrors
}

// ── Endpoint routing ────────────────────────────────────────────────

function getEndpoint(state: CreateLeagueV2State): string {
  const lt = getEffectiveLeagueType(state)
  if (lt === 'tournament') return '/api/tournament/create'
  return '/api/leagues'
}

// ── Canonical API (POST /api/leagues) ───────────────────────────────

/**
 * Body matches `createLeagueBodySchema` / `validateCreatePayload` on the server.
 * `concept` uses format ids; IDP is sent as `idp` (maps to redraft shell + IDP modifiers server-side).
 */
function buildCanonicalPayload(state: CreateLeagueV2State): Record<string, unknown> {
  const lt = getEffectiveLeagueType(state) as LeagueTypeId
  // King of the Hill is sent as its own concept; `lt` is the Redraft or Keeper base it is built on.
  const kingOfTheHill = kingOfTheHillRulesFor(state)
  const concept = state.idpSelected ? 'idp' : kingOfTheHill ? 'king_of_the_hill' : lt

  const conceptSetup: Record<string, unknown> = {
    visibility: state.privacy,
    isPublic: state.privacy === 'public',
    // A guillotine week has no opponent, so there is no head-to-head game for a median game to
    // double. The wizard hides the box for guillotine; this drops a choice made before switching.
    // Season-total and tournament Best Ball have no head-to-head game either.
    medianGame: state.medianGame === true && lt !== 'guillotine' && lt !== 'survivor_guillotine' &&
      !(lt === 'best_ball' && state.bestBall && bestBallCompetitionOf(resolveBestBallSetupForWizard(state)) !== 'h2h'),
    // TE premium: football only (NFL, NCAAF), and only once the commissioner has chosen the per-catch amount.
    ...(sportOffersTePremium(state.sport) && state.tePremium === true && typeof state.tePremiumPoints === 'number'
      ? { tePremiumPoints: state.tePremiumPoints }
      : {}),
    draftTimezone: state.timezone,
  }
  /*
   * 🛑 OMIT, NEVER SEND EMPTY STRINGS. The NBA/NHL Survivor branch of
   * createCanonicalLeagueInTransaction builds its season calendar from the draft time whenever
   * both fields are *strings* — `''` included — and `toUtc('', '', zone)` is an Invalid Date.
   * Absent fields are the server's "no date yet" (draftDateUtc stays null).
   */
  const draftDate = state.draftDate.trim()
  const draftTime = state.draftTime.trim()
  if (state.draftScheduleLater !== true && draftDate && draftTime) {
    conceptSetup.draftDate = draftDate
    conceptSetup.draftTime = draftTime
  }

  const enabledPremiumAdvancedSettings = getEnabledPremiumAdvancedSettings(state.advancedSetup)
  if (enabledPremiumAdvancedSettings.length > 0) {
    conceptSetup.advancedSetup = Object.fromEntries(
      enabledPremiumAdvancedSettings.map((key) => [key, true]),
    )
  }
  if (lt === 'salary_cap' && state.salaryCap) {
    const { auctionHoldback, ...rules } = state.salaryCap
    Object.assign(conceptSetup, rules, state.draftType === 'auction' ? { auctionHoldback } : { auctionHoldback: 0 })
  }
  if (lt === 'zombie') conceptSetup.zombieLeagueCount = state.zombieLeagueCount ?? 1
  // Two-week elimination periods: Guilly, any sport (owner, 2026-11-25). Sent only when chosen, so every other league's body is unchanged.
  // MLB defaults both on (lib/guillotine/sportCreationDefaults.ts); an unticked MLB box is sent as the opt-out.
  // The period is one to four weeks since 2026-12-02; the older two-week toggle still reads as 2.
  if (lt === 'guillotine') {
    Object.assign(conceptSetup, guillotineWizardConceptSetup(state.sport, state))
    // Wipeout: sent only when chosen, so every chop league's body is unchanged.
    if (state.guillotineMode === 'wipeout') conceptSetup.guillotineMode = 'wipeout'
  }
  // The server fits the season schedule to the team count; the tribe count is the one rule chosen here.
  // An elimination calendar, even an empty one, asks for the season AllFantasy runs by itself; without it the commissioner runs it.
  if (lt === 'survivor_guillotine') {
    const season = survivorGuillySeasonForWizard(state)
    conceptSetup.survivorGuillotineTribeCount = season.tribeCount
    if (season.handsOff) conceptSetup.survivorGuillotineEliminationOverrides = {}
  }
  if (lt === 'guillotine' && state.guillotineBestBall === true) {
    conceptSetup.guillotineBestBall = true
  }
  // Daily, weekly or Lock-In lineups: sent only when the commissioner picked one. Without it the server applies the
  // same default the screen showed.
  const lineups = lineupChoiceForWizard(state)
  if (lineups?.picked) conceptSetup.lineupMode = lineups.mode

  // Dynasty best ball (lib/dynasty/dynastyBestBall.ts): sent only when chosen, so every other dynasty body is unchanged.
  if (lt === 'dynasty' && state.dynastyBestBall === true) {
    conceptSetup.dynastyBestBall = true
  }
  // League skin (lib/league/leagueCustomSkin.ts): sent only when one is picked, so every other body is unchanged.
  if (state.leagueSkin) conceptSetup.leagueSkin = state.leagueSkin
  if (lt === 'survivor') {
    conceptSetup.survivorTribeCount = state.survivorTribeCount
    conceptSetup.commissionerParticipationMode = state.survivorCommissionerParticipationMode ?? 'participating_player'
    conceptSetup.survivorEntryFeeMode = state.survivorEntryFeeMode === 'paid' ? 'paid' : 'free'
    conceptSetup.survivorTwistPreset = isSurvivorTwistPresetId(state.survivorTwistPreset) ? state.survivorTwistPreset : SURVIVOR_TWIST_PRESET_DEFAULT
    if (state.survivorEntryFeeMode === 'paid') {
      const cents = parseSurvivorDuesUsd(state.survivorDuesUsd ?? '')
      if (typeof cents === 'number') conceptSetup.survivorEntryFeeAmountCents = cents
    }
  }
  // Every sport: the order is the same rule whatever the sport (lib/draft-order/pickOrder.ts).
  if ((state.thirdRoundReversal || state.reversalRound != null) && isThirdRoundReversalAvailable(state.draftType)) {
    conceptSetup.thirdRoundReversal = true
    conceptSetup.reversalRound = state.reversalRound ?? 3
  }
  if (isDynastyConcept(lt) && state.dynasty) {
    const d = state.dynasty
    conceptSetup.startupRosterDepth = d.startupRosterDepth
    conceptSetup.benchCount = d.benchCount
    conceptSetup.irCount = d.irCount
    // Every sport has a taxi squad, NHL and MLB included (owner 2026-11-30).
    conceptSetup.taxiSlots = d.taxiSlotCount
    conceptSetup.taxiEligibilityYears = d.taxiEligibilityYears
    conceptSetup.taxiLockDeadlineWeek = d.taxiLockDeadlineWeek
    conceptSetup.taxiAllowNonRookies = d.taxiAllowNonRookies
    conceptSetup.taxiAllowMoveOutAfterDeadline = d.taxiAllowMoveOutAfterDeadline
    conceptSetup.rookieDraftRounds = d.rookieDraftRounds
    conceptSetup.rookieDraftType = d.rookieDraftType
    conceptSetup.rookieDraftOrderMethod = d.rookieDraftOrderMethod === 'lottery' ? 'weighted_lottery' : d.rookieDraftOrderMethod
    conceptSetup.futurePicksYearsOut = d.futurePickTradeYears
    conceptSetup.regularSeasonWeeks = d.regularSeasonLength
    conceptSetup.playoffTeamCount = d.playoffTeamCount
    conceptSetup.playoffByeCount = d.playoffByeCount
    conceptSetup.waiverTypeRecommended = d.waiverType
    conceptSetup.divisionCount = d.divisionCount
    conceptSetup.commissionerAi = d.commissionerAi
    conceptSetup.userAi = d.userAi
    if (d.introVideoUrl) conceptSetup.introVideoUrl = d.introVideoUrl
    // Devy / C2C: two startup drafts unless one merged draft was chosen (lib/draft-defaults/startupCollegeDraft.ts).
    if ((lt === 'devy' || lt === 'c2c') && d.mergedCollegeDraft === true) conceptSetup.mergedCollegeDraft = true
    if (lt === 'c2c') {
      if (state.sport === 'NFL' && d.collegeScoring === 'combined') conceptSetup.standingsModel = 'unified'
      if (state.sport === 'NBA' && d.collegeScoring === 'separate') conceptSetup.standingsModel = 'separate'
    }
    if (state.sport === 'NFL' && lt === 'devy' && d.collegeScoring === 'stash') conceptSetup.devyCollegeScoring = false
    const separateCollege = (state.sport === 'NFL' && (
      (lt === 'c2c' && d.collegeScoring !== 'combined') || (lt === 'devy' && d.collegeScoring !== 'stash')
    )) || (state.sport === 'NBA' && lt === 'c2c' && d.collegeScoring === 'separate')
    if (separateCollege) {
      if (d.collegeRegularSeasonWeeks != null) conceptSetup.collegeRegularSeasonWeeks = d.collegeRegularSeasonWeeks
      if (d.collegePlayoffTeams != null) conceptSetup.collegePlayoffTeams = Math.min(state.teamCount, d.collegePlayoffTeams)
    }
    // Plain dynasty: veterans draft first, then the rookie draft (owner 2026-11-30).
    if (lt === 'dynasty' && d.splitStartupDraft === true && d.devyRoundsEnabled !== true) conceptSetup.splitStartupDraft = true
    // Taxi spots as startup rounds (off by default, owner 2026-12-01): one combined startup only.
    if (lt === 'dynasty' && d.startupTaxiRounds === true && d.splitStartupDraft !== true && d.devyRoundsEnabled !== true) conceptSetup.startupTaxiRounds = true
    if (lt === 'dynasty' && state.sport === 'NFL' && d.devyRoundsEnabled === true) {
      conceptSetup.devyRoundsEnabled = true
      conceptSetup.devyRoundCount = d.devyRoundCount ?? 2
    }
  }

  if (lt === 'pirate') conceptSetup.pirate = { baseFormat: state.pirateBaseFormat ?? 'redraft' }
  if (kingOfTheHill) conceptSetup.kingOfTheHill = kingOfTheHill
  const faabBudget = createFaabBudget(state)
  if (faabBudget?.ok) conceptSetup.faabBudget = faabBudget.value
  // Position limits: sent only when one is set, so every other league's body is unchanged.
  const positionLimits = createPositionLimits(state)?.limits
  if (positionLimits && hasPositionLimits(positionLimits)) conceptSetup.positionLimits = positionLimits

  if (lt === 'keeper' || (lt === 'pirate' && state.pirateBaseFormat === 'keeper')) {
    const k = state.keeper ?? getDefaultKeeperSetup()
    conceptSetup.keeper_max_keepers = k.keeperMaxKeepers
    conceptSetup.keeperMaxKeepers = k.keeperMaxKeepers
    conceptSetup.keeper_max_years = k.keeperMaxYears
    conceptSetup.keeper_round_penalty = k.keeperRoundPenalty
    if (k.keeperRoundPenalty === 0 && k.keeperTieDirection) conceptSetup.keeper_tie_direction = k.keeperTieDirection
    conceptSetup.keeper_waiver_allowed = k.keeperWaiverAllowed
    conceptSetup.keeper_eligibility_rule = k.keeperEligibilityRule
    if (k.introVideoUrl?.trim()) conceptSetup.introVideoUrl = k.introVideoUrl.trim()
    if (k.introPosterUrl?.trim()) conceptSetup.introPosterUrl = k.introPosterUrl.trim()
  }

  if (lt === 'best_ball' && state.bestBall) {
    const bestBall = normalizeBestBallSettings({
      newLeague: true,
      sport: state.sport,
      draftType: state.draftType,
      timezone: state.timezone,
      language: state.language,
      conceptSetup: { bestBall: resolveBestBallSetupForWizard(state) },
    })
    conceptSetup.bestBall = bestBall
  }

  const apiDraftType = canonicalDraftTypeForApi(state)

  const tradeReviewMode =
    state.tradeReviewMode === 'none'
      ? 'instant'
      : state.tradeReviewMode === 'league_vote'
        ? 'league_vote'
        : 'commissioner'

  const payload: Record<string, unknown> = {
    concept,
    sport: state.sport,
    scoringPreset: state.scoringPresetId,
    teamCount: state.teamCount,
    draftType: apiDraftType,
    leagueName: state.name.trim(),
    timezone: state.timezone,
    language: state.language === 'es' ? 'es' : 'en',
    tradeReviewMode,
    // A state restored from sessionStorage from before the wizard defaulted this still has null.
    ...(state.sport === 'SOCCER' ? { soccerPipeline: state.soccerPipeline ?? 'euro' } : {}),
  }

  if (Object.keys(conceptSetup).length > 0) {
    payload.conceptSetup = conceptSetup
  }

  return finalizeCanonicalCreatePayload(payload)
}

function buildTournamentPayload(state: CreateLeagueV2State) {
  return {
    name: state.name.trim(),
    sport: state.sport,
    settings: {
      participantPoolSize: state.tournamentPoolSize || 32,
      initialLeagueSize: 12,
      draftType: state.draftType === 'auction' ? 'auction' : 'snake',
      leagueNamingMode: 'app_generated',
    },
  }
}

// ── Response parsing ────────────────────────────────────────────────

function parseRedirectUrl(state: CreateLeagueV2State, json: Record<string, unknown>): string {
  const lt = getEffectiveLeagueType(state) ?? 'redraft'
  if (typeof json.homepageUrl === 'string' && json.homepageUrl.length > 0) return json.homepageUrl

  const leagueIds = json.leagueIds
  const firstFeederLeagueId =
    Array.isArray(leagueIds) && leagueIds.length > 0 && typeof leagueIds[0] === 'string'
      ? leagueIds[0]
      : undefined

  if (typeof json.tournamentId === 'string') {
    return buildPostCreateLeagueHomeHref({
      leagueType: 'tournament',
      leagueId: firstFeederLeagueId,
      tournamentId: json.tournamentId,
      allowInviteLink: true,
    })
  }

  const leagueId =
    (typeof json.leagueId === 'string' ? json.leagueId : null) ??
    firstFeederLeagueId ??
    (json.league && typeof json.league === 'object' && json.league !== null && 'id' in json.league
      ? String((json.league as { id: string }).id)
      : null)

  if (leagueId) {
    return buildPostCreateLeagueHomeHref({
      leagueId,
      leagueType: lt,
      allowInviteLink: true,
    })
  }

  return '/dashboard'
}

function parseLeagueId(json: Record<string, unknown>): string | undefined {
  if (typeof json.leagueId === 'string') return json.leagueId
  const leagueIds = json.leagueIds
  if (Array.isArray(leagueIds) && leagueIds.length > 0 && typeof leagueIds[0] === 'string') {
    return leagueIds[0]
  }
  if (json.league && typeof json.league === 'object' && json.league !== null && 'id' in json.league) {
    return String((json.league as { id: string }).id)
  }
  return undefined
}

function parseFieldErrors(json: Record<string, unknown>): CreateLeagueFieldErrors {
  const raw = Array.isArray(json.errors)
    ? json.errors
    : Array.isArray(json.issues)
      ? json.issues
      : Array.isArray(json.details)
        ? json.details
        : []
  // Filed under the full path AND the wizard's name for it, so the error shows beside its field.
  return parseServerFieldErrors(raw)
}

function issuesToMessage(raw: unknown): string {
  if (!Array.isArray(raw)) return ''
  const msgs = raw
    .map((item) => {
      if (typeof item === 'string') return item
      if (item && typeof item === 'object' && typeof (item as { message?: unknown }).message === 'string') {
        return String((item as { message: string }).message)
      }
      return null
    })
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  return msgs.join('; ')
}

function formatErrorJson(json: Record<string, unknown>, resStatus: number): string {
  if (typeof json.message === 'string' && json.message.trim().length > 0) return json.message
  if (typeof json.error === 'string' && json.error.trim().length > 0) return json.error
  if (typeof json.details === 'string' && json.details.trim().length > 0) return json.details

  const detailsObjectMessage =
    json.details && typeof json.details === 'object' && !Array.isArray(json.details)
      ? (json.details as { message?: unknown }).message
      : null
  if (typeof detailsObjectMessage === 'string' && detailsObjectMessage.trim().length > 0) {
    return detailsObjectMessage
  }

  const issuesFromJson = issuesToMessage(json.issues)
  if (issuesFromJson) return issuesFromJson

  const detailsFromJson = issuesToMessage(json.details)
  if (detailsFromJson) return detailsFromJson

  const fromErrors = Array.isArray(json.errors)
    ? (json.errors as { message?: string }[])
        .map((e) => (typeof e?.message === 'string' ? e.message : null))
        .filter(Boolean)
        .join('; ')
    : ''
  if (fromErrors) return fromErrors

  return `Create league failed (${resStatus})`
}

function summarizeSubmittedPayload(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { payloadType: typeof payload }
  }

  const body = payload as Record<string, unknown>
  const conceptSetup =
    body.conceptSetup && typeof body.conceptSetup === 'object' && !Array.isArray(body.conceptSetup)
      ? (body.conceptSetup as Record<string, unknown>)
      : null

  const visibility =
    typeof conceptSetup?.visibility === 'string'
      ? conceptSetup.visibility
      : conceptSetup?.isPublic === true
        ? 'public'
        : conceptSetup?.bestBall && typeof conceptSetup.bestBall === 'object'
          ? (conceptSetup.bestBall as Record<string, unknown>).visibility ?? null
          : null

  return {
    concept: typeof body.concept === 'string' ? body.concept : null,
    sport: typeof body.sport === 'string' ? body.sport : null,
    draftType: typeof body.draftType === 'string' ? body.draftType : null,
    scoringPreset:
      typeof body.scoringPreset === 'string'
        ? body.scoringPreset
        : typeof body.scoringPresetId === 'string'
          ? body.scoringPresetId
          : null,
    teamCount: typeof body.teamCount === 'number' ? body.teamCount : null,
    leagueName: typeof body.leagueName === 'string' ? body.leagueName : typeof body.name === 'string' ? body.name : null,
    timezone: typeof body.timezone === 'string' ? body.timezone : null,
    visibility,
    hasConceptSetup: Boolean(conceptSetup),
  }
}

// ── Main submit ─────────────────────────────────────────────────────

export async function submitCreateLeagueV2(
  state: CreateLeagueV2State,
  /** "Create a test league": the server fills open seats with placeholder AI managers. */
  testLeague = false,
): Promise<CreateLeagueV2Result> {
  if (!getEffectiveLeagueType(state)) {
    return { ok: false, error: 'Choose a league concept to continue.' }
  }
  if (!state.scoringPresetId?.trim()) {
    return { ok: false, error: 'Choose a scoring preset.' }
  }

  const endpoint = getEndpoint(state)
  let payload: unknown
  if (endpoint === '/api/tournament/create') {
    payload = buildTournamentPayload(state)
  } else {
    const canonical = buildCanonicalPayload(state)
    payload = { ...canonical, ...(testLeague ? { testLeague: true } : {}) }
  }

  if (process.env.NODE_ENV === 'development') {
    console.info('[create-league-v2] normalized payload preview', summarizeSubmittedPayload(payload))
  }

  let res: Response
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  } catch (err) {
    console.error('[create-league-v2] create request network failure', {
      requestUrl: endpoint,
      responseStatus: null,
      responseJson: null,
      payloadSummary: summarizeSubmittedPayload(payload),
      error: err instanceof Error ? err.message : String(err),
    })
    // The browser's own text ("Failed to fetch", "Load failed") says neither what failed nor that nothing was made.
    return { ok: false, error: CREATE_NETWORK_ERROR }
  }

  let json: Record<string, unknown> = {}
  try {
    json = (await res.json()) as Record<string, unknown>
  } catch {
    // Body may be empty or non-JSON
  }

  if (!res.ok) {
    console.error('[create-league-v2] create request failed', {
      requestUrl: endpoint,
      responseStatus: res.status,
      responseJson: json,
      payloadSummary: summarizeSubmittedPayload(payload),
    })
    return {
      ok: false,
      error: formatErrorJson(json, res.status),
      fieldErrors: parseFieldErrors(json),
    }
  }

  if (json.success === false) {
    console.error('[create-league-v2] create response success=false', {
      requestUrl: endpoint,
      responseStatus: res.status,
      responseJson: json,
      payloadSummary: summarizeSubmittedPayload(payload),
    })
    return {
      ok: false,
      error: formatErrorJson(json, res.status),
      fieldErrors: parseFieldErrors(json),
    }
  }

  const leagueId = parseLeagueId(json)
  const redirectTo = parseRedirectUrl(state, json)
  // A test league is not a lead; the server sends no metaEvent for one, and the client must not either.
  if (!testLeague) trackMetaEventsFromResponse(json)

  return { ok: true, leagueId, redirectTo }
}
