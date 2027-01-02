/**
 * Shared commissioner league settings PATCH logic used by:
 * - POST /api/league/settings (body.leagueId)
 * - PATCH /api/leagues/[leagueId]/settings (section + updates)
 */

import { ownerHasAfCommissionerPlan } from '@/lib/stat-corrections/applyStatCorrections'
import { ALLOW_MULTI_TEAM_MANAGERS_SETTINGS_KEY, multiTeamManagersSupported } from '@/lib/league/multiTeamManagers'
import { MAX_NATIVE_TEAMS } from '@/lib/league/teamCountLimits'
import { NextResponse } from 'next/server'
import { bestBallPoolRefusalBody, checkLeagueBestBallPool } from '@/lib/bestball/leaguePoolCheck'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { hasAfCommissionerPlan } from '@/lib/entitlements/afCommissionerPlan'
import {
  buildLeagueUpdateFromBody,
} from '@/lib/league/commissioner-league-patch'
import { CHIMMY_HELPER_OPT_OUT_COLUMNS, withChimmyHelperChoices } from '@/lib/league/chimmyHelperSwitches'
import { keeperProvenanceFromCommissionerSave } from '@/lib/league-contract/keeperProvenance'
import { CO_COMMISSIONER_SCOPES_KEY, scopesForSettingsPatch } from '@/lib/league/coCommissionerScopes'
import { requireCommissionerRole } from '@/lib/league/permissions'
import { SETTINGS_LOCK_KEY, lockedMessage } from '@/lib/league/settingsLock'
import { lockedGroupsForPatch } from '@/lib/league/settingsLockService'
import { buildWriteAuthorityEnvelope } from '@/lib/league/write-authority'
import { isValidIanaTimeZone } from '@/lib/timezone'
import { syncDraftSessionFromLeagueSettings } from '@/lib/league/league-settings-draft-sync'
import { copyLeagueDraftTimeToTournament } from '@/lib/tournament/divisions/leagueDraftTimeToTournament'
import { validateDraftRoundsFitRoster } from '@/lib/live-draft-engine/RosterFitValidation'
import { syncCommissionerDerivedLeagueState } from '@/lib/league/commissioner-settings-derived-sync'
import { assertSettingsEditAllowed } from '@/server/services/commissionerService'
import {
  decideSettingsEdit,
  lifecycleSectionsTouchedByPatch,
  recordMidSeasonSettingsChange,
  type SettingsEditDecision,
  type LifecycleGatedSection,
} from '@/lib/league/settingsLifecycleGate'
import { MID_SEASON_CONFIRM_FLAG } from '@/lib/league/midSeasonConfirmation'
import { logAction } from '@/server/services/auditService'
import { ENGAGEMENT } from '@/lib/analytics/eventNames'
import { recordProductEvent } from '@/lib/analytics/recordAnalyticsEvent'
import { FeatureGateService } from '@/lib/subscription/FeatureGateService'
import { checkByePlan, isNaturalByePlan } from '@/lib/playoff-brackets/byePlan'
import { nativeFormatPatch } from '@/lib/league/nativeFormatPatch'
import { KOTH_BEST_BALL_ELSEWHERE_MESSAGE } from '@/lib/king-of-the-hill/bestBall'
import { isKingOfTheHillLeague, readKingOfTheHillRules } from '@/lib/king-of-the-hill/rules'
import { KOTH_FAAB_ONLY_CODE, KOTH_FAAB_ONLY_MESSAGE, kothRefusesWaiverType } from '@/lib/king-of-the-hill/waiverGuard'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { resizeNativeLeague } from '@/lib/league/resizeNativeLeague'
import { changedStructuralKeys, structuralPatchRefusal } from '@/lib/league/structuralSettingsLock'
import { dynastyTeamCountWindow, expandDynastyLeague } from '@/lib/redraft/offseason/dynastyExpansion'
import { leagueChatThreadLinkRefusalInPatch } from '@/lib/league/leagueChatThreadLink'
import { parseDeadlineAtInput, TRADE_DEADLINE_AT_KEY } from '@/lib/trade-deadline/tradeDeadlineTime'
import { parsePickTradeDeadline, PICK_TRADE_DEADLINE_KEY } from '@/lib/trade-deadline/pickTradeDeadline'
import { canChangeDynastyBestBall, DYNASTY_BEST_BALL_KEY, isProDynastyRow } from '@/lib/dynasty/dynastyBestBall'
import { isBestBallSettings } from '@/lib/core-app/lineupMode'
import { isDynastyFamilyLeague } from '@/lib/redraft/offseason/dynastyFamily'
import { LEAGUE_LOG_VISIBILITY_KEY, parseLeagueLogVisibility } from '@/lib/league-log/leagueLog'
import { ELIMINATED_LINEUP_RULE_KEY, parseEliminatedLineupRule } from '@/lib/eliminated-lineups/eliminatedLineups'
import { IR_AUTO_MOVE_KEY, parseIrAutoMoveRule } from '@/lib/ir-activation/irAutoMove'
import { FILL_EMPTY_STARTERS_KEY } from '@/lib/lineup-automation/fillEmptyStarters'
import { ORPHAN_AUCTION_KEY } from '@/lib/orphan-auction/orphanAuction'
import { parsePickTermsRule, PICK_TERMS_KEY, PICK_TERMS_RULE_KEY } from '@/lib/league-trade-engine/pickTerms'
import { parseTaxiStealingRule, readTaxiStealingRule, TAXI_STEAL_CLAIMS_KEY, TAXI_STEALING_KEY } from '@/lib/taxi/taxiStealing'
import { parseTiebreakerOrder, TIEBREAKER_ORDER_KEY, type TiebreakerKey } from '@/lib/standings/tiebreakerOrder'
import { keeperRuleSettingsRefusal } from '@/lib/keeper/keeperRuleGate'
import { readKeeperAutoBoard } from '@/lib/keeper/keeperAutoBoardSetting'
import { applyKeeperDeadlineToOpenWindow } from '@/lib/keeper/keeperDeadline'
import {
  DAILY_WAIVER_PRIOR_PROCESSING_SETTINGS_KEY,
  DAILY_WAIVER_SCHEDULE_SETTINGS_KEY,
  deriveEngineProcessingFromSchedule,
  parseDailyWaiverSchedule,
  parsePriorWaiverProcessing,
  readDailyWaiverScheduleFromSettings,
  toDayIndexArray,
  toHhmmOrNull,
  type DailyWaiverSchedule,
  type PriorWaiverProcessing,
} from '@/lib/waivers/dailyWaiverSchedule'
import { upsertLeagueWaiverSettings } from '@/lib/waiver-wire/settings-service'
import { LEAGUE_CUSTOM_SKIN_SETTINGS_KEY, isLeagueCustomSkin, readLeagueCustomSkin, type LeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import { POSITION_LIMITS_SETTINGS_KEY, parsePositionLimits } from '@/lib/league/positionLimits'
import { positionLimitsInvalidMessage, positionLimitsProblem, positionLimitsProblemMessage } from '@/lib/league/positionLimitsFit'
import { WAIVER_EXTRAS_SETTINGS_KEY, anyWaiverExtraOn, parseWaiverExtras, readWaiverExtras, type WaiverExtras } from '@/lib/waivers/waiverExtras'
import { applyTaxiSizeToRosterLayout, syncTaxiSize } from '@/lib/taxi/taxiSlotsSync'
import { syncTaxiEligibilityToDynastyConfig } from '@/lib/taxi/taxiEligibilitySync'
import { parseWaiverEngineConfig } from '@/lib/waiver-wire/waiver-engine-config'
import {
  HUB_WAIVER_OPTION_KEYS,
  hasHubWaiverOptions,
  hubWaiverEngineConfigPatch,
  parseHubWaiverOptions,
  weeklyResetSurvivorRefusal,
} from '@/lib/waiver-wire/hub-waiver-options'
import { isSurvivorLeague } from '@/lib/survivor/SurvivorLeagueConfig'
import { refreshLeagueWaiverNextRunAt } from '@/lib/waiver-wire/waiver-state-service'
import { readChampionshipLength } from '@/lib/playoff-runtime/playoffRoundWeeks'
import {
  PLAYOFF_SERIES_SETTINGS_KEY,
  parsePlayoffSeriesLengths,
  playoffSeriesChangeNeedsPlan,
  playoffSeriesNeedsPlan,
  playoffSeriesSettingsValue,
  playoffSeriesSportSupported,
  readPlayoffSeriesLengths,
  samePlayoffSeriesLengths,
} from '@/lib/playoff-runtime/playoffSeries'
import { MEDIAN_GAME_IN_PLAYOFFS_SETTINGS_KEY } from '@/lib/redraft/medianGame'
import { medianGameChangeRefusal } from '@/lib/redraft/medianGameSwitch'
import { PRE_LEAGUE_WEEKS_COUNT_SETTINGS_KEY, readPreLeagueWeeksCount } from '@/lib/redraft/preLeagueWeeksRules'
import { playoffFitOverflow, playoffFitOverflowMessage, type PlayoffFitChange } from '@/lib/playoff-runtime/championshipLengthFit'
import { MAX_PLAYOFF_TEAMS } from '@/lib/playoff-runtime/playoffFit'
import { playoffStartWeekCapRefusal, regularSeasonCapApplies, settingsMergeCapRefusal } from '@/lib/redraft/regularSeasonCap'
import { noPlayoffsPatchRefusal } from '@/lib/playoff-settings/noPlayoffFormats'
import { faabBudgetRefusal, readFaabBudget } from '@/lib/waiver-wire/faabBudgetLimit'
import { planSeasonPlayoffStartSync, type PlayoffStartSyncPlan } from '@/lib/schedule-runtime/seasonPlayoffStartSync'
import { applySeasonPlayoffStartSync, loadCurrentSeasonForPlayoffSync } from '@/lib/schedule-runtime/seasonPlayoffStartSyncApply'
import { MID_SEASON_CONFIRMATION_CODE, hasMidSeasonConfirmation } from '@/lib/league/midSeasonConfirmation'
import { resizedPlayoffColumns } from '@/lib/league-defaults/redraftPlayoffFit'
import { ODD_TEAM_MEDIAN_LEAGUE_TYPES, isOddTeamCount, oddPlayoffFieldNeedsAfCommissioner, oddTeamCountNeedsAfCommissioner, oddTeamGateLeagueWord } from '@/lib/league/oddTeamLeagues'
import { EXTRA_MATCHUP_SETTINGS_KEY, parseExtraMatchupSettings, readExtraMatchupSettings } from '@/lib/redraft/oddTeamExtraMatchupRules'
import { REDRAFT_SEASON_STATUS } from '@/lib/redraft/seasonStatus'
import { readThirdPlaceGameEnabled, THIRD_PLACE_GAME_SETTINGS_KEY } from '@/lib/playoff-runtime/thirdPlaceGame'
import {
  CONSOLATION_PICK_GOES_TO_KEY,
  CONSOLATION_PLAYS_FOR_DRAFT_ORDER_KEY,
  CONSOLATION_PLAYS_FOR_SETTINGS_KEY,
  parseConsolationPickGoesTo,
  parseConsolationPlaysFor,
  type ConsolationPickGoesTo,
  type ConsolationPlaysFor,
} from '@/lib/playoff-runtime/consolationPlaysFor'
import { GAMES_LIMITS_SETTINGS_KEY, parseGamesLimits, readGamesLimits, type GamesLimits, weeklyLineupCompatibleLimits } from '@/lib/redraft/gamesLimits'
import {
  keepLineupModeFields,
  lineupModeSwitchRefusal,
  parseLineupMode,
  readLineupMode,
  weeklyLockForLeague,
  withLineupMode,
  type LineupMode,
} from '@/lib/redraft/lineupModeSwitch'
import { gamesCountSportConfigError } from '@/lib/redraft/gamesCount'
import { gamesCountChangeRefusal, gamesCountSettingOf, keepGamesCountFields } from '@/lib/redraft/gamesCountSwitch'
import { rulesVersion } from '@/lib/core/data/importSnapshot'
import { normalizeLeagueScoring } from '@/lib/league-context-engine/normalizeScoring'
import { ruleSnapshotFromLeague } from '@/lib/league-rules-explainer/snapshot'
import { diffRuleSnapshots } from '@/lib/league-rules-explainer/changeKeys'

const DRAFT_TYPES = new Set(['snake', 'linear', '3rd_reversal', 'auction'])
const ORDER_METHODS = new Set([
  'manual',
  'randomized',
  'prev_standings',
  'worst_to_first',
  'reverse_max_pf',
  'custom_import',
])
const PLAYER_POOLS = new Set(['all', 'rookies_only', 'veterans_only'])
const AI_SCOPES = new Set(['everyone', 'per_user', 'commissioner_only', 'disabled'])
const TIMER_PRESETS = new Set([
  '30s',
  '60s',
  '90s',
  '120s',
  '300s',
  '600s',
  '1800s',
  '3600s',
  '3h',
  '8h',
  '24h',
  'custom',
])

const LEAGUE_SPORTS = new Set(['NFL', 'NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER'])
const LEAGUE_LANGUAGES = new Set(['en', 'es'])

const PREMIUM_COMMISSIONER_LEAGUE_PATCH_KEYS = new Set([
  'aiWaiverSuggestions',
  'aiTradeAnalysis',
  'aiLineupHelp',
  'aiDraftRecs',
  'aiRecaps',
  'leagueAiCommissionerAlerts',
  'aiModeration',
  'aiPowerRankings',
])

const PREMIUM_COMMISSIONER_DRAFT_SETTINGS_KEYS = new Set([
  'aiQueueSuggestions',
  'aiBestAvailable',
  'aiRosterGuidance',
  'aiScarcityAlerts',
  'aiDraftGrade',
  'aiSleeperAlerts',
  'aiByeAwareness',
  'aiStackSuggestions',
  'aiRiskUpsideNotes',
  'aiScope',
])

/** Keys stored on `LeagueSettings` (draft / draft-room row). */
export const LEAGUE_SETTINGS_ROW_PATCH_KEYS = new Set([
  'draftDateUtc',
  'timezone',
  'autostart',
  'slowDraftPause',
  'slowPauseFrom',
  'slowPauseUntil',
  'cpuAutoPick',
  'aiAutoPick',
  'draftType',
  'pickTimerPreset',
  'pickTimerCustomValue',
  'rounds',
  'draftOrderMethod',
  'randomizeCount',
  'draftOrderSlots',
  'draftOrderLocked',
  'keeperCount',
  'keeperRoundCost',
  'keeperSlots',
  'dynastyCarryover',
  'playerPool',
  'alphabeticalSort',
  'aiQueueSuggestions',
  'aiBestAvailable',
  'aiRosterGuidance',
  'aiScarcityAlerts',
  'aiDraftGrade',
  'aiSleeperAlerts',
  'aiByeAwareness',
  'aiStackSuggestions',
  'aiRiskUpsideNotes',
  'aiScope',
])

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status })
}

/**
 * `League.settings` as it is NOW. This patch writes `settings` in several separate blocks, so each
 * block must merge onto the latest stored copy: spreading the one read at the top of the request
 * silently reverted whatever an earlier block in the same save had just written.
 */
async function readCurrentLeagueSettings(leagueId: string): Promise<Record<string, unknown>> {
  const cur = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const s = cur?.settings
  return s && typeof s === 'object' && !Array.isArray(s) ? { ...(s as Record<string, unknown>) } : {}
}

function asPlainObject(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function hasLeagueSettingsRowPatch(body: Record<string, unknown>): boolean {
  return Object.keys(body).some((k) => LEAGUE_SETTINGS_ROW_PATCH_KEYS.has(k))
}

function requestedPremiumCommissionerKeys(body: Record<string, unknown>): string[] {
  return Object.keys(body).filter(
    (key) =>
      PREMIUM_COMMISSIONER_LEAGUE_PATCH_KEYS.has(key) ||
      PREMIUM_COMMISSIONER_DRAFT_SETTINGS_KEYS.has(key),
  )
}

export type LeagueSettingsPatchBody = Record<string, unknown> & { leagueId: string }

export type LeagueSettingsPatchOptions = {
  section?: string
  scoringOverrideInPlayoffs?: boolean
  /**
   * The person who actually made the change, when `userId` is the account the write is authorized
   * AS. The tournament schedules a conference league's draft as the league's commissioner (the
   * tournament owner) after checking the actor may change tournament settings; the row, the league
   * audit entry and the league event must still name whoever set the time. Authorization, the
   * entitlement check and every refusal use `userId` alone — this changes attribution only.
   */
  actingUserId?: string
  /**
   * `'tournament'`: the write IS the tournament → league draft-time sync, so the league → tournament
   * copy-back is skipped (lib/tournament/divisions/leagueDraftTimeToTournament.ts). The copy-back
   * would be a no-op anyway — both sides already hold the same time — but skipping it means the two
   * directions can never chase each other.
   */
  source?: 'tournament'
}

/**
 * Commissioner-granted playoff byes (multi-round byes, stepladders) are AF Commissioner
 * (`advanced_playoff_setup`, docs/AF_COMMISSIONER_SETTINGS_SPEC.md §1.3). Odd team counts are
 * FREE: the bracket engine pads any field to a power of two with natural byes (owner's rule,
 * Oct 15 paywall; pinned by __tests__/free-commissioner-locks.test.ts).
 *
 * Checked only when the plan CHANGES, so a league keeps a plan saved before its sub lapsed.
 */
export async function customPlayoffBracketRefusal(
  userId: string,
  body: LeagueSettingsPatchBody,
  current: { playoffTeams: number | null; byePlan: unknown },
): Promise<{ status: number; message: string } | null> {
  const merge = body.settingsMerge && typeof body.settingsMerge === 'object' && !Array.isArray(body.settingsMerge)
    ? (body.settingsMerge as Record<string, unknown>)
    : null
  if (!merge || !('playoff_bye_plan' in merge) || merge.playoff_bye_plan == null) return null
  const teams = body.playoffTeams != null ? Number(body.playoffTeams) : current.playoffTeams ?? 0
  const raw = merge.playoff_bye_plan
  const plan = Array.isArray(raw) ? raw.map((v) => Number(v)) : []
  const check = checkByePlan(teams, plan)
  if (!check.ok) return { status: 400, message: check.error }
  if (isNaturalByePlan(teams, plan)) return null
  const unchanged = Array.isArray(current.byePlan) && current.byePlan.map(Number).join() === plan.join()
  if (unchanged) return null
  const access = await new FeatureGateService().evaluateUserFeatureAccess(userId, 'advanced_playoff_setup').catch(() => null)
  if (access?.allowed) return null
  return { status: 403, message: 'Custom playoff byes require AF Commissioner.' }
}

/**
 * Applies commissioner-only updates to `League`, `League.settings` JSON, and `LeagueSettings` row.
 */
export async function executeLeagueSettingsPatch(
  userId: string,
  body: LeagueSettingsPatchBody,
  patchOptions?: LeagueSettingsPatchOptions,
): Promise<Response> {
  const leagueId = typeof body.leagueId === 'string' ? body.leagueId.trim() : ''
  if (!leagueId) return jsonError('leagueId required', 400)
  /** Who the change is recorded as. Never used to authorize anything — see `actingUserId`. */
  const actorUserId = patchOptions?.actingUserId?.trim() || userId

  try {
    // A co-commissioner may only change the areas the head commissioner granted (coCommissionerScopes).
    await requireCommissionerRole(leagueId, userId, scopesForSettingsPatch(body, patchOptions?.section))
  } catch (err) {
    if (err instanceof Response) return err
    console.error('[executeLeagueSettingsPatch]', err)
    return jsonError('Server error', 500)
  }

  if (patchOptions?.section) {
    try {
      await assertSettingsEditAllowed(leagueId, userId, patchOptions.section, {
        scoringOverrideInPlayoffs: patchOptions.scoringOverrideInPlayoffs,
      })
    } catch (e) {
      const err = e as Error & { status?: number }
      if (typeof err.status === 'number') {
        return jsonError(err.message, err.status)
      }
      throw e
    }
  }

  /*
   * 🛑 THE DECLARED SECTION IS NOT WHAT THE PATCH WRITES. The section-less door (useAutosave → this
   * function with no `section`) never ran the lifecycle gate at all, and a sectioned request can
   * name one section while carrying another's keys. So a body that writes scoring or roster columns
   * runs those sections' gates too — the scoring/roster policy in settingsLifecycleGate.ts, where a
   * mid-season change needs `confirmMidSeasonChange: true` in the body.
   */
  const confirmedMidSeason: Array<{ section: LifecycleGatedSection; decision: SettingsEditDecision }> = []
  for (const touched of lifecycleSectionsTouchedByPatch(body)) {
    if (touched === patchOptions?.section) continue
    const decision = await decideSettingsEdit(leagueId, userId, touched, body)
    if (!decision.ok) return NextResponse.json(decision.body, { status: decision.status })
    if (decision.midSeason) confirmedMidSeason.push({ section: touched, decision })
  }
  // A request flag, never a column or a settings key.
  delete (body as Record<string, unknown>)[MID_SEASON_CONFIRM_FLAG]

  const league = await prisma.league.findFirst({
    where: { id: leagueId },
    include: { leagueSettings: true, teams: true },
  })
  if (!league) return jsonError('League not found', 404)

  // Sport, season, team count, format and dynasty are fixed once the draft has started —
  // regardless of which door (sectioned or not) the request came through.
  const structuralRefusal = await structuralPatchRefusal(leagueId, body, league)
  /*
   * A dynasty league's team count, after year one (lib/redraft/offseason/dynastyExpansion.ts): in the offseason,
   * before next season's rookie draft is created, it can grow. Only the team count gets this — every other
   * structural key stays locked, and a save that changes one of them is refused as before.
   */
  let dynastyExpansion = false
  if (structuralRefusal) {
    const changed = changedStructuralKeys(body, league)
    if (changed.length === 1 && changed[0] === 'leagueSize' && isDynastyFamilyLeague(league) && isNativePlatform(league.platform)) {
      const window = await dynastyTeamCountWindow(league)
      if (!window.ok) return jsonError(window.reason, 409)
      if (Number(body.leagueSize) < window.teamCount) {
        return jsonError('To remove teams, choose which ones under Team count › Remove teams.', 409)
      }
      dynastyExpansion = true
    } else {
      return jsonError(structuralRefusal, 409)
    }
  }

  // Guillotine, Survivor and Big Brother have no playoffs (lib/playoff-settings/noPlayoffFormats.ts). A playoff
  // start week saved here used to cut the guillotine season to that week; any CHANGE to a playoff field is refused.
  const noPlayoffsRefusal = noPlayoffsPatchRefusal(league, body as Record<string, unknown>)
  if (noPlayoffsRefusal) return jsonError(noPlayoffsRefusal, 400)

  // The FAAB budget, for every league that bids (lib/waiver-wire/faabBudgetLimit.ts). Nothing here checked it, so a
  // half-typed or oversized number reached every team's balance. Null still means "no budget on file".
  if (body.waiverBudget != null) {
    const budget = readFaabBudget(body.waiverBudget)
    if (!budget.ok) return jsonError(faabBudgetRefusal(), 400)
    ;(body as Record<string, unknown>).waiverBudget = budget.value
  }

  // The hub's waiver options (lib/waiver-wire/hub-waiver-options.ts): the minimum bid is checked
  // against the budget this save leaves in place; the option keys are written after the columns.
  const hubWaiver = parseHubWaiverOptions(body as Record<string, unknown>, {
    budget: body.waiverBudget != null ? Number(body.waiverBudget) : league.waiverBudget,
  })
  if (!hubWaiver.ok) return jsonError(hubWaiver.error, 400)
  // Owner's decision 2026-10-25: a survivor league's priority carries survivor boosts, which a weekly
  // reset would erase, so it stays rolling (lib/waiver-wire/weekly-priority-reset.ts).
  if (hubWaiver.options.waiverOrderResetPolicy === 'weekly') {
    const refusal = weeklyResetSurvivorRefusal(hubWaiver.options, league.survivorMode === true || (await isSurvivorLeague(leagueId)))
    if (refusal) return jsonError(refusal, 400)
  }
  // Best ball pool warnings for a new team count that fits but leaves the pool tight; returned with the
  // success body so the General tab can show them, as the roster editor does for its own saves.
  let bestBallPoolWarnings: string[] = []
  if (body.leagueSize != null) {
    const size = Number(body.leagueSize)
    if (!Number.isInteger(size) || size < 2 || size > MAX_NATIVE_TEAMS) return jsonError(`leagueSize must be 2–${MAX_NATIVE_TEAMS}`, 400)
    // Best ball: every team's starter seats are filled from what it drafted, so the new size must fit
    // the sport's player pool with the league's current seats (lib/bestball/poolCapacity.ts).
    if (size !== league.leagueSize) {
      const poolCheck = checkLeagueBestBallPool(league, { teamCount: size })
      if (poolCheck && poolCheck.refusals.length > 0) return NextResponse.json(bestBallPoolRefusalBody(poolCheck), { status: 400 })
      bestBallPoolWarnings = poolCheck?.warnings.map((w) => w.message) ?? []
    }
  }

  // The one shared AF Commissioner check (lib/entitlements/afCommissionerPlan.ts) — the same answer
  // GET /api/league/settings reports as `hasAfCommissionerSub`, so the page never shows a paid control
  // unlocked that this save then refuses. (It used EntitlementResolver alone, which disagreed for the
  // allowlisted AllFantasy accounts.) Still the plan alone: OR-ing the profile flag kept a lapsed
  // plan's access (livePlanFlags.ts).
  let planUser: { email: string | null; username: string | null } | null = null
  try {
    planUser = await prisma.appUser.findUnique({ where: { id: userId }, select: { email: true, username: true } })
  } catch {
    planUser = null // no allowlist match; the plan check still runs
  }
  const hasSub = await hasAfCommissionerPlan({ id: userId, email: planUser?.email ?? null, username: planUser?.username ?? null })

  const premiumCommissionerKeys = requestedPremiumCommissionerKeys(body)
  if (premiumCommissionerKeys.length > 0 && !hasSub) {
    return jsonError('AF Commissioner or AF Supreme is required for Commissioner Intelligence and League Helper settings.', 403)
  }

  // A pre-draft resize to an odd redraft or keeper size is the same AF Commissioner option creation
  // offers (lib/league/oddTeamLeagues.ts; redraft gated by the owner 2026-11-25).
  if (body.leagueSize != null && Number(body.leagueSize) !== league.leagueSize &&
      oddTeamCountNeedsAfCommissioner(league.leagueType, Number(body.leagueSize), league.leagueVariant) && !hasSub) {
    return NextResponse.json(
      {
        error: `A ${Number(body.leagueSize)}-team ${oddTeamGateLeagueWord(league.leagueType, league.leagueVariant)}league is part of AF Commissioner. Choose an even team count or upgrade.`,
        code: 'ODD_TEAM_COUNT_REQUIRES_AF_COMMISSIONER',
      },
      { status: 403 },
    )
  }

  // Odd redraft playoff fields (3, 5, 7, 9…) are AF Commissioner since 2026-11-25 — the owner's
  // knowing reversal of the Oct 15 "brackets are free" rule (lib/league/oddTeamLeagues.ts). The
  // bracket engine still builds any field (pad to a power of two, byes to top seeds); this gates
  // only CHOOSING a new odd field, so a league keeps a size it already has.
  if (body.playoffTeams != null && oddPlayoffFieldNeedsAfCommissioner(league.leagueType, Number(body.playoffTeams), league.leagueVariant) &&
      Number(body.playoffTeams) !== league.playoffTeams && !hasSub) {
    return NextResponse.json(
      {
        error: `A ${Number(body.playoffTeams)}-team playoff field is part of AF Commissioner. Choose an even number or upgrade.`,
        code: 'ODD_PLAYOFF_TEAMS_REQUIRES_AF_COMMISSIONER',
      },
      { status: 403 },
    )
  }

  if (body.timezone != null) {
    const tz = String(body.timezone)
    if (!isValidIanaTimeZone(tz)) return jsonError('Invalid timezone', 400)
  }

  if (body.sport != null && !LEAGUE_SPORTS.has(String(body.sport))) {
    return jsonError('Invalid sport', 400)
  }


  // "Which games count" (lib/redraft/gamesCount.ts) rides in `sportConfig`: a bad mode, a best-N other
  // than 2 or 3, or a non-all mode outside NBA/NHL/MLB is refused here — before any write below. The
  // `settingsMerge` door can replace `sportConfig` wholesale too, so it is checked the same way.
  for (const sportConfig of [body.sportConfig, (body.settingsMerge as { sportConfig?: unknown } | null | undefined)?.sportConfig]) {
    if (sportConfig === undefined) continue
    const gamesCountError = gamesCountSportConfigError(sportConfig, String(body.sport ?? league.sport ?? ''))
    if (gamesCountError) return jsonError(gamesCountError, 400)
  }
  // A valid value may still not be a permitted CHANGE: not while a season is under way, and never off
  // "All games" before the tables exist (lib/redraft/gamesCountSwitch.ts). A blob that does not mention
  // the keys keeps the stored values, so a stale blob cannot turn the rule off by omission.
  {
    const storedSportConfig = (league.settings as { sportConfig?: unknown } | null)?.sportConfig
    const merge = body.settingsMerge as { sportConfig?: unknown } | null | undefined
    // Lock-In is part of how lineups work, so only the Lineups switch (`lineupMode`, below) turns it on or off: a
    // blob keeps the stored lineup mode, whatever it says (lib/redraft/lineupModeSwitch.ts `keepLineupModeFields`).
    const keepStoredRules = (incoming: unknown) => {
      const kept = keepGamesCountFields(storedSportConfig, incoming)
      return kept && typeof kept === 'object' && !Array.isArray(kept)
        ? keepLineupModeFields(asPlainObject(storedSportConfig), kept as Record<string, unknown>, league.sport)
        : kept
    }
    if (body.sportConfig !== undefined) body.sportConfig = keepStoredRules(body.sportConfig) as typeof body.sportConfig
    if (merge && typeof merge === 'object' && !Array.isArray(merge) && 'sportConfig' in merge) {
      body.settingsMerge = { ...merge, sportConfig: keepStoredRules(merge.sportConfig) }
    }
    const from = gamesCountSettingOf(storedSportConfig, league.sport)
    for (const sportConfig of [body.sportConfig, (body.settingsMerge as { sportConfig?: unknown } | null | undefined)?.sportConfig]) {
      if (sportConfig === undefined) continue
      const to = gamesCountSettingOf(sportConfig, String(body.sport ?? league.sport ?? ''))
      const refusal = await gamesCountChangeRefusal({ leagueId, from, to })
      if (refusal) return NextResponse.json({ error: refusal.message, code: refusal.code }, { status: refusal.status })
    }
  }

  // The league median game: a boolean only, and not once the season's first week is final — a change
  // then would add or remove a median result in every played week (lib/redraft/medianGameSwitch.ts).
  let medianGameChanged = false
  if (body.medianGame !== undefined) {
    if (typeof body.medianGame !== 'boolean') return jsonError('medianGame must be true or false', 400)
    const refusal = await medianGameChangeRefusal({ leagueId, from: league.medianGame === true, to: body.medianGame })
    if (refusal) return NextResponse.json({ error: refusal.message, code: refusal.code }, { status: refusal.status })
    medianGameChanged = body.medianGame !== (league.medianGame === true)
  }

  if (body.season != null) {
    const y = Number(body.season)
    if (!Number.isFinite(y) || y < 2000 || y > 2100) return jsonError('Invalid season year', 400)
  }

  if (body.language != null && !LEAGUE_LANGUAGES.has(String(body.language))) {
    return jsonError('Invalid language', 400)
  }

  if (body.draftType != null && !DRAFT_TYPES.has(String(body.draftType))) {
    return jsonError('Invalid draftType', 400)
  }

  if (body.draftOrderMethod != null && !ORDER_METHODS.has(String(body.draftOrderMethod))) {
    return jsonError('Invalid draftOrderMethod', 400)
  }

  const nextDraftType = body.draftType != null ? String(body.draftType) : league.leagueSettings?.draftType
  const nextOrderMethod =
    body.draftOrderMethod != null
      ? String(body.draftOrderMethod)
      : league.leagueSettings?.draftOrderMethod
  if (nextDraftType === 'auction' && nextOrderMethod === 'reverse_max_pf') {
    return jsonError('Reverse Max PF is unavailable for auction drafts', 400)
  }

  if (body.playerPool != null && !PLAYER_POOLS.has(String(body.playerPool))) {
    return jsonError('Invalid playerPool', 400)
  }

  if (body.aiScope != null && !AI_SCOPES.has(String(body.aiScope))) {
    return jsonError('Invalid aiScope', 400)
  }

  if (body.rounds != null) {
    const r = Number(body.rounds)
    if (!Number.isFinite(r) || r < 1 || r > 50) return jsonError('rounds must be 1–50', 400)
    const roundsError = await validateDraftRoundsFitRoster(leagueId, r)
    if (roundsError) return jsonError(roundsError, 400)
  }

  const preset = body.pickTimerPreset != null ? String(body.pickTimerPreset) : undefined
  if (preset != null && !TIMER_PRESETS.has(preset)) {
    return jsonError('Invalid pickTimerPreset', 400)
  }
  if (preset === 'custom' && body.pickTimerCustomValue != null) {
    const sec = Number(body.pickTimerCustomValue)
    if (!Number.isFinite(sec) || sec < 10 || sec > 604800) {
      return jsonError('pickTimerCustomValue must be 10–604800 seconds', 400)
    }
  }

  if (body.randomizeCount != null) {
    const c = Number(body.randomizeCount)
    if (!Number.isFinite(c) || c < 1 || c > 50) return jsonError('randomizeCount must be 1–50', 400)
  }

  if (body.keeperCount != null) {
    const k = Number(body.keeperCount)
    if (!Number.isFinite(k) || k < 0 || k > 10) return jsonError('keeperCount must be 0–10', 400)
  }
  const keeperRefusal = await keeperRuleSettingsRefusal(userId, body, { keeperConflictRule: league.keeperConflictRule, keeperMissedDeadlineRule: league.keeperMissedDeadlineRule, keeperAutoBoard: readKeeperAutoBoard(league.settings) })
  if (keeperRefusal) return jsonError(keeperRefusal.message, keeperRefusal.status)

  const teamCount = body.leagueSize != null ? Number(body.leagueSize) : league.leagueSize ?? league.teams.length
  if (body.playoffTeams != null) {
    const pt = Number(body.playoffTeams)
    if (Number.isFinite(pt) && pt > Math.max(1, teamCount)) {
      return jsonError(`playoffTeams cannot exceed league size (${teamCount})`, 400)
    }
    // The bracket engine runs at most five rounds (32 teams). Whether five rounds fit this league's
    // season is checked separately, by the playoff fit rules below.
    if (Number.isFinite(pt) && pt > MAX_PLAYOFF_TEAMS) {
      return jsonError(`playoffTeams can be at most ${MAX_PLAYOFF_TEAMS}`, 400)
    }
  }
  const bracketRefusal = await customPlayoffBracketRefusal(userId, body, {
    playoffTeams: league.playoffTeams,
    byePlan: (league.settings as Record<string, unknown> | null)?.playoff_bye_plan,
  })
  if (bracketRefusal) return jsonError(bracketRefusal.message, bracketRefusal.status)

  /*
   * A redraft or keeper league's regular season is at most 24 weeks (lib/redraft/regularSeasonCap.ts):
   * the playoff start week, and the settings-JSON copies of it and of the season length a
   * `settingsMerge` can write. Refused only when the value CHANGES past the cap, so re-saving a league
   * as it stands never fails.
   */
  const capSport = body.sport ?? league.sport
  if (regularSeasonCapApplies({ leagueType: typeof body.leagueType === 'string' ? body.leagueType : league.leagueType, sport: capSport })) {
    if (body.playoffStartWeek != null && Number(body.playoffStartWeek) !== league.playoffStartWeek) {
      const refusal = playoffStartWeekCapRefusal(body.playoffStartWeek, capSport)
      if (refusal) return jsonError(refusal, 400)
    }
    const mergeRefusal = settingsMergeCapRefusal(body.settingsMerge, league.settings, capSport)
    if (mergeRefusal) return jsonError(mergeRefusal, 400)
  }

  // The current season follows a new playoff start week (lib/schedule-runtime/seasonPlayoffStartSync.ts): refused for
  // a week that has begun, and mid-season only with the confirmation, since future matchups are rebuilt.
  let playoffStartSyncPlan: PlayoffStartSyncPlan = { kind: 'none' }
  if (body.playoffStartWeek != null && Number(body.playoffStartWeek) !== league.playoffStartWeek) {
    playoffStartSyncPlan = planSeasonPlayoffStartSync(
      await loadCurrentSeasonForPlayoffSync(leagueId).catch(() => null),
      Number(body.playoffStartWeek),
      hasMidSeasonConfirmation(body),
    )
    if (playoffStartSyncPlan.kind === 'refuse_past') return jsonError(playoffStartSyncPlan.message, 409)
    if (playoffStartSyncPlan.kind === 'needs_confirmation') {
      const message = 'The season has started. Moving the playoffs rebuilds the matchups for the weeks that have not started yet.'
      return NextResponse.json({ error: message, message, code: MID_SEASON_CONFIRMATION_CODE }, { status: 409 })
    }
  }

  // A King of the Hill league stays on FAAB (lib/king-of-the-hill/waiverGuard.ts). Refused before anything is saved.
  if (kothRefusesWaiverType(league, body.waiverType)) {
    return NextResponse.json({ error: KOTH_FAAB_ONLY_MESSAGE, message: KOTH_FAAB_ONLY_MESSAGE, code: KOTH_FAAB_ONLY_CODE }, { status: 400 })
  }

  // The extra matchup an odd-team league can play instead of the bye (lib/redraft/oddTeamExtraMatchupRules.ts)
  // is an AF Commissioner setting. Checked only when it is turned on or changed while on, so turning
  // it off is always allowed and a league keeps a setting saved before its plan lapsed.
  {
    const merge = body.settingsMerge && typeof body.settingsMerge === 'object' && !Array.isArray(body.settingsMerge)
      ? (body.settingsMerge as Record<string, unknown>)
      : null
    if (merge && EXTRA_MATCHUP_SETTINGS_KEY in merge) {
      const parsed = parseExtraMatchupSettings(merge[EXTRA_MATCHUP_SETTINGS_KEY])
      if (!parsed.ok) return jsonError(parsed.error, 400)
      const next = parsed.value
      if (next.enabled) {
        const size = body.leagueSize != null ? Number(body.leagueSize) : league.leagueSize ?? league.teams.length
        if (!isOddTeamCount(size)) return jsonError('The extra matchup is for leagues with an odd number of teams.', 400)
        if (!ODD_TEAM_MEDIAN_LEAGUE_TYPES.has(String(league.leagueType ?? 'redraft'))) {
          return jsonError('The extra matchup is available for redraft, keeper and Pirate leagues.', 400)
        }
        const mode = String((league.settings as Record<string, unknown> | null)?.scoring_mode ?? 'points')
        if (mode !== 'points') return jsonError('The extra matchup needs a points league.', 400)
        const stored = readExtraMatchupSettings(league.settings)
        const unchanged = stored.enabled && stored.opponent === next.opponent && stored.scoring === next.scoring
        if (!unchanged && !hasSub) {
          return NextResponse.json(
            { error: 'The extra matchup is part of AF Commissioner.', code: 'EXTRA_MATCHUP_REQUIRES_AF_COMMISSIONER' },
            { status: 403 },
          )
        }
      }
      body.settingsMerge = { ...merge, [EXTRA_MATCHUP_SETTINGS_KEY]: next }
    }
  }

  /*
   * League median in the playoffs (lib/redraft/medianGame.ts) — off unless stored true. A boolean only:
   * anything else is refused rather than read as off, so a bad client cannot silently flip it.
   */
  if (body.allowMultiTeamManagers !== undefined && typeof body.allowMultiTeamManagers !== 'boolean') {
    return jsonError('allowMultiTeamManagers must be true or false', 400)
  }
  if (body.allowMultiTeamManagers === true && !multiTeamManagersSupported(league)) {
    return jsonError('Several teams for one manager is available in standard leagues only (redraft, dynasty, keeper, best ball).', 400)
  }
  if (body.medianGameInPlayoffs !== undefined && typeof body.medianGameInPlayoffs !== 'boolean') {
    return jsonError('medianGameInPlayoffs must be true or false', 400)
  }
  if (body.preLeagueWeeksCount !== undefined && typeof body.preLeagueWeeksCount !== 'boolean') {
    return jsonError('preLeagueWeeksCount must be true or false', 400)
  }

  /*
   * Championship length — how many weeks the final is scored over (lib/playoff-runtime/playoffRoundWeeks.ts).
   * Stored in `settings.playoff_structure`, where creation writes the sport default (2 for MLB/NHL).
   * ⚠ REFUSED WHILE THE PLAYOFFS ARE BEING PLAYED: the scorer reads it live, so changing it mid-final
   * would move the week the title is decided on — shortening it could crown a champion on one week of
   * a two-week final that is half played. Also refused (400) when the final would end after the
   * season's last week (lib/playoff-runtime/championshipLengthFit.ts).
   */
  let championshipLengthToStore: number | null = null
  if (body.championshipLength !== undefined) {
    const n = Number(body.championshipLength)
    if (!Number.isInteger(n) || n < 1 || n > 4) return jsonError('championshipLength must be 1–4 weeks', 400)
    if (n !== (readChampionshipLength(league.settings) ?? 1)) {
      const inPlayoffs = await prisma.redraftSeason.findFirst({
        where: { leagueId, status: REDRAFT_SEASON_STATUS.PLAYOFFS },
        select: { id: true },
      })
      if (inPlayoffs) return jsonError('Championship length cannot change while the playoffs are being played.', 409)
    }
    championshipLengthToStore = n
  }

  /*
   * Best-of-N playoff series (lib/playoff-runtime/playoffSeries.ts): `playoffSeriesLengths` is one
   * length per round, each 1, 3, 5 or 7; null or all-1 turns series off (today's cumulative rounds).
   *  - Native NBA / NHL / MLB redraft leagues only (400 elsewhere) — turning it OFF is never refused.
   *  - Any N > 1 is AF Commissioner (403 without the plan), checked only when the lengths CHANGE: a
   *    lapsed plan keeps the series it set and can always turn series off, never set a new one.
   *  - Refused (409) while the playoffs are being played: the scorer reads it live, and a series
   *    under way must finish as configured.
   *  - Fit-checked below with the rest of the playoff window (a best-of-5 round is five weeks).
   * `settingsMerge` would write `playoff_series` around all of that, so it is refused there.
   */
  {
    const merge = body.settingsMerge
    if (merge && typeof merge === 'object' && !Array.isArray(merge) && PLAYOFF_SERIES_SETTINGS_KEY in merge) {
      return jsonError('Set playoff series lengths with playoffSeriesLengths, not settingsMerge.', 400)
    }
  }
  let playoffSeriesToStore: { value: number[] | null } | null = null
  if (body.playoffSeriesLengths !== undefined) {
    const parsed = parsePlayoffSeriesLengths(body.playoffSeriesLengths)
    if (!parsed.ok) return jsonError(parsed.error, 400)
    const currentSeries = readPlayoffSeriesLengths(league.settings)
    if (!samePlayoffSeriesLengths(parsed.value, currentSeries)) {
      if (playoffSeriesNeedsPlan(parsed.value)) {
        const leagueType = String(league.leagueType ?? 'redraft').trim().toLowerCase()
        if (!isNativePlatform(league.platform) || !playoffSeriesSportSupported(league.sport) || leagueType !== 'redraft') {
          return jsonError('Playoff series are available for AllFantasy NBA, NHL and MLB redraft leagues.', 400)
        }
      }
      if (playoffSeriesChangeNeedsPlan(parsed.value, currentSeries) && !hasSub) {
        return NextResponse.json(
          { error: 'Best-of-3, 5 and 7 playoff series are part of AF Commissioner.', code: 'PLAYOFF_SERIES_REQUIRES_AF_COMMISSIONER' },
          { status: 403 },
        )
      }
      const inPlayoffs = await prisma.redraftSeason.findFirst({
        where: { leagueId, status: REDRAFT_SEASON_STATUS.PLAYOFFS },
        select: { id: true },
      })
      if (inPlayoffs) return jsonError('Playoff series lengths cannot change while the playoffs are being played.', 409)
      playoffSeriesToStore = { value: parsed.value }
    }
  }

  /*
   * Third-place game (lib/playoff-runtime/thirdPlaceGame.ts). A boolean only. Stored in
   * `settings.playoff_structure`, which the bracket reads when it is generated — so it is REFUSED
   * (409) once a bracket is being played: the game is in that bracket or it is not, and a save that
   * changed nothing the league can see would read as a bug.
   */
  let thirdPlaceGameToStore: boolean | null = null
  if (body.thirdPlaceGameEnabled !== undefined) {
    if (typeof body.thirdPlaceGameEnabled !== 'boolean') return jsonError('thirdPlaceGameEnabled must be true or false', 400)
    if (body.thirdPlaceGameEnabled !== readThirdPlaceGameEnabled(league.settings, league.sport)) {
      const inPlayoffs = await prisma.redraftSeason.findFirst({
        where: { leagueId, status: REDRAFT_SEASON_STATUS.PLAYOFFS },
        select: { id: true },
      })
      if (inPlayoffs) return jsonError('The third-place game cannot change while the playoffs are being played.', 409)
    }
    thirdPlaceGameToStore = body.thirdPlaceGameEnabled
  }

  /*
   * What the lower bracket plays for (lib/playoff-runtime/consolationPlaysFor.ts): 'pick' | 'cash' |
   * 'none', stored in `settings.playoff_structure`. A save ALSO stamps the draft-order flag: the
   * owner's rollout rule is that an existing league's next draft order follows the setting only once
   * its commissioner saves it, so this is the one place an existing league opts in.
   */
  // The lower bracket's type, shared by the Settings row and the Playoffs tab. Any other string used to
  // be stored and read by the bracket generator as "no lower bracket".
  if (body.playoffLowerBracket !== undefined && body.playoffLowerBracket !== null &&
      !['consolation', 'toilet', 'none'].includes(String(body.playoffLowerBracket))) {
    return jsonError("playoffLowerBracket must be 'consolation', 'toilet' or 'none'", 400)
  }
  let consolationPlaysForToStore: ConsolationPlaysFor | null = null
  if (body.consolationPlaysFor !== undefined) {
    consolationPlaysForToStore = parseConsolationPlaysFor(body.consolationPlaysFor)
    if (!consolationPlaysForToStore) return jsonError("consolationPlaysFor must be 'pick', 'cash' or 'none'", 400)
  }
  // Toilet bowl only: which finalist takes pick 1 ('loser' = last place, the default; or 'winner').
  // Stored on its own — it does not opt a league's draft order in; only `consolationPlaysFor` does.
  let consolationPickGoesToStore: ConsolationPickGoesTo | null = null
  if (body.consolationPickGoesTo !== undefined) {
    consolationPickGoesToStore = parseConsolationPickGoesTo(body.consolationPickGoesTo)
    if (!consolationPickGoesToStore) return jsonError("consolationPickGoesTo must be 'loser' or 'winner'", 400)
  }

  /*
   * Lineups: daily, weekly or Lock-In (NBA/NHL/MLB/NCAAB; lib/redraft/lineupModeSwitch.ts). Checked here, before
   * the first write below, so a refused switch leaves the rest of the save unapplied too. Refused (400) for
   * any other sport, and (409) while a season is under way — a week is scored under one mode.
   */
  let lineupModeToStore: LineupMode | null = null
  if (body.lineupMode !== undefined) {
    const mode = parseLineupMode(body.lineupMode)
    if (!mode) return jsonError("lineupMode must be 'daily', 'weekly' or 'lock_in'", 400)
    const refusal = await lineupModeSwitchRefusal(prisma, {
      leagueId,
      sport: league.sport,
      from: readLineupMode(league.settings, league.sport),
      to: mode,
    })
    if (refusal) return NextResponse.json({ error: refusal.message, code: refusal.code }, { status: refusal.status })
    lineupModeToStore = mode
  }

  /*
   * Games limits — GP caps (NBA/NHL/MLB), NHL goalie minimum, MLB innings min/max (lib/redraft/gamesLimits.ts).
   * Stored in `settings.games_limits`; null/{} turns them off. Sport-gated and range-checked (400), and
   * refused for a league that is not on daily lineups: only the per-day lineup and stat rows say which slot
   * a game was played in, so anywhere else the setting would save and silently do nothing.
   * `settingsMerge` can write the same key, so it is held to the same rule.
   */
  let gamesLimitsToStore: GamesLimits | null | undefined = undefined
  {
    const merge = body.settingsMerge as Record<string, unknown> | null | undefined
    const viaMerge = merge && typeof merge === 'object' && !Array.isArray(merge) && GAMES_LIMITS_SETTINGS_KEY in merge
    const raw = body.gamesLimits !== undefined ? body.gamesLimits : viaMerge ? merge[GAMES_LIMITS_SETTINGS_KEY] : undefined
    if (body.gamesLimits !== undefined || viaMerge) {
      const effectiveSettings = {
        ...((league.settings as Record<string, unknown> | null) ?? {}),
        ...(body.sportConfig !== undefined ? { sportConfig: body.sportConfig } : {}),
      }
      const parsed = parseGamesLimits(raw, String(league.sport ?? ''), effectiveSettings)
      if (!parsed.ok) return jsonError(parsed.error, 400)
      // Daily or weekly is decided by the lineup switch above (a sportConfig blob cannot change it).
      const modeAfter = lineupModeToStore ?? readLineupMode(league.settings, league.sport)
      // The pitcher starts maximum alone also works with weekly lineups (lib/redraft/gamesLimits.ts, rule 4).
      if (parsed.value && modeAfter === 'weekly' && !weeklyLineupCompatibleLimits(parsed.value)) {
        return jsonError('Games-played caps, goalie minimums and innings limits need daily lineups to be on for this league.', 400)
      }
      gamesLimitsToStore = parsed.value
      if (viaMerge) merge[GAMES_LIMITS_SETTINGS_KEY] = parsed.value
    }
  }
  // Games limits and a "which games count" rule other than all games are not combined yet: whether a
  // cap should count every game played or only the games that counted is undecided. Refuse the pair,
  // whichever side this request changes, before any write.
  {
    const storedSettings = (league.settings as Record<string, unknown> | null) ?? {}
    const sport = String(body.sport ?? league.sport ?? '')
    const limitsAfter =
      gamesLimitsToStore !== undefined ? gamesLimitsToStore : readGamesLimits(storedSettings, sport)
    const mergeSportConfig = (body.settingsMerge as { sportConfig?: unknown } | null | undefined)?.sportConfig
    const sportConfigAfter =
      body.sportConfig !== undefined ? body.sportConfig : mergeSportConfig !== undefined ? mergeSportConfig : storedSettings.sportConfig
    if (limitsAfter && lineupModeToStore === 'weekly') {
      return jsonError(
        'Turn off games-played caps, goalie minimums and innings limits before switching this league to weekly lineups.',
        400,
      )
    }
    // The lineup switch writes the Lock-In rule on or off itself, so read the rule as it will be stored.
    const gamesCountAfter = lineupModeToStore ? withLineupMode(asPlainObject(sportConfigAfter), lineupModeToStore) : sportConfigAfter
    if (limitsAfter && gamesCountSettingOf(gamesCountAfter, sport).mode !== 'all') {
      if (gamesCountSettingOf(gamesCountAfter, sport).mode === 'lock_in') {
        return jsonError(
          'Games-played caps, goalie minimums and innings limits can’t be combined with Lock-In lineups. Turn the limits off, or choose daily lineups.',
          400,
        )
      }
      return jsonError(
        'Games-played caps, goalie minimums and innings limits can’t be combined with a “which games count” rule yet. Set games count to All games, or turn the limits off.',
        400,
      )
    }
  }

  /*
   * 🛑 A FINAL THAT ENDS AFTER THE SEASON'S LAST WEEK NEVER SEALS, SO THE SEASON NEVER COMPLETES
   * (lib/playoff-runtime/championshipLengthFit.ts). The team count, start week, weeks per round and
   * championship length all move the final, so a save that changes any of them is checked as one
   * bracket — the playoff fields saved in the same request are what it will be built from. Only a
   * change that moves the final later is refused. Imported leagues are checked on championship length
   * alone, as before: their stored season length is a regular-season length (leagueSeasonWeek.ts).
   */
  const fitChange: PlayoffFitChange = {}
  const changedNumber = (raw: unknown, current: number | null | undefined) =>
    raw != null && Number.isFinite(Number(raw)) && Number(raw) !== current ? Number(raw) : undefined
  if (championshipLengthToStore != null && championshipLengthToStore !== (readChampionshipLength(league.settings) ?? 1)) {
    fitChange.championshipLength = championshipLengthToStore
  }
  if (playoffSeriesToStore) fitChange.seriesLengths = playoffSeriesToStore.value
  if (isNativePlatform(league.platform)) {
    const teams = changedNumber(body.playoffTeams, league.playoffTeams)
    const start = changedNumber(body.playoffStartWeek, league.playoffStartWeek)
    const perRound = changedNumber(body.playoffWeeksPerRound, league.playoffWeeksPerRound)
    if (teams !== undefined) fitChange.playoffTeams = teams
    if (start !== undefined) fitChange.playoffStartWeek = start
    if (perRound !== undefined) fitChange.playoffWeeksPerRound = perRound
  } else if (fitChange.championshipLength !== undefined) {
    // As before: the other playoff fields saved alongside the length describe the bracket it joins.
    if (body.playoffTeams != null) fitChange.playoffTeams = Number(body.playoffTeams)
    if (body.playoffStartWeek != null) fitChange.playoffStartWeek = Number(body.playoffStartWeek)
    if (body.playoffWeeksPerRound != null) fitChange.playoffWeeksPerRound = Number(body.playoffWeeksPerRound)
  }
  if (Object.keys(fitChange).length > 0) {
    const overflow = await playoffFitOverflow({
      league: { ...league, leagueSize: teamCount },
      change: fitChange,
    })
    if (overflow) return jsonError(playoffFitOverflowMessage(overflow), 400)
  }

  // `settingsMerge` spreads any key into `League.settings`, the chat link included, so it is checked
  // here — before the first write below — against the one rule (lib/league/leagueChatThreadLink.ts).
  const chatLinkRefusal = leagueChatThreadLinkRefusalInPatch(leagueId, body.settingsMerge)
  if (chatLinkRefusal) return jsonError(chatLinkRefusal, 400)
  // 🛑 Co-commissioner permissions have ONE writer, the head-commissioner-only co-commissioners
  // route. Through `settingsMerge` they would be classified as league setup, so a co-commissioner
  // holding only that permission could grant themselves every other one.
  if (
    body.settingsMerge && typeof body.settingsMerge === 'object' &&
    Object.prototype.hasOwnProperty.call(body.settingsMerge, CO_COMMISSIONER_SCOPES_KEY)
  ) {
    return jsonError('Co-commissioner permissions are changed in Co-commissioner settings, not here.', 400)
  }

  /*
   * The commissioner's tiebreaker order (lib/standings/tiebreakerOrder.ts) — a Commissioner-plan
   * setting with its own key. `settingsMerge` would write it around the plan check, so it is refused
   * there. Clearing it back to the default is free, so a lapsed plan is never stuck with a custom order.
   */
  const merge = body.settingsMerge
  if (merge && typeof merge === 'object' && !Array.isArray(merge) && TIEBREAKER_ORDER_KEY in merge) {
    return jsonError('Set the tiebreaker order with tiebreakerOrder, not settingsMerge.', 400)
  }
  /*
   * The same hole for the AF Commissioner waiver settings: `settingsMerge` wrote any key straight into
   * League.settings, so waiver extras and a day-by-day schedule could be turned on around the plan
   * checks below (waiverExtras / dailyWaiverSchedule). Each has its own field and is refused here.
   */
  if (merge && typeof merge === 'object' && !Array.isArray(merge)) {
    for (const [key, field] of [
      [WAIVER_EXTRAS_SETTINGS_KEY, 'waiverExtras'],
      [LEAGUE_CUSTOM_SKIN_SETTINGS_KEY, 'leagueSkin'],
      [DAILY_WAIVER_SCHEDULE_SETTINGS_KEY, 'dailyWaiverSchedule'],
      [DAILY_WAIVER_PRIOR_PROCESSING_SETTINGS_KEY, 'dailyWaiverSchedule'],
    ] as const) {
      if (key in merge) return jsonError(`Set ${key} with ${field}, not settingsMerge.`, 400)
    }
  }
  let tiebreakerOrderToStore: { value: TiebreakerKey[] | null } | null = null
  if (body.tiebreakerOrder !== undefined) {
    const parsed = parseTiebreakerOrder(body.tiebreakerOrder)
    if (!parsed.ok) return jsonError(parsed.error, 400)
    if (parsed.value && !hasSub) return jsonError('A custom tiebreaker order is part of the AF Commissioner plan.', 403)
    tiebreakerOrderToStore = { value: parsed.value }
  }

  // The trade close time is read by every trade gate (lib/trade-deadline/tradeDeadlineTime.ts), where an
  // unreadable value would mean "no close time" — so it is refused here, and stored as one ISO instant.
  // (`merge` is the settingsMerge read for the tiebreaker check above.)
  if (merge && typeof merge === 'object' && !Array.isArray(merge) && TRADE_DEADLINE_AT_KEY in merge) {
    const parsed = parseDeadlineAtInput((merge as Record<string, unknown>)[TRADE_DEADLINE_AT_KEY])
    if (!parsed.ok) return jsonError(parsed.error, 400)
    ;(merge as Record<string, unknown>)[TRADE_DEADLINE_AT_KEY] = parsed.value
  }

  // A separate deadline for pick trades (lib/trade-deadline/pickTradeDeadline.ts) — dynasty-family
  // leagues only, where the trade gates read it; anywhere else a stored value would do nothing. Free.
  if (merge && typeof merge === 'object' && !Array.isArray(merge) && PICK_TRADE_DEADLINE_KEY in merge) {
    const parsed = parsePickTradeDeadline((merge as Record<string, unknown>)[PICK_TRADE_DEADLINE_KEY])
    if (!parsed.ok) return jsonError(parsed.error, 400)
    if (!isDynastyFamilyLeague(league)) return jsonError('A separate pick trade deadline is for dynasty leagues.', 400)
    ;(merge as Record<string, unknown>)[PICK_TRADE_DEADLINE_KEY] = parsed.value
  }

  // Dynasty best ball (lib/dynasty/dynastyBestBall.ts): a pro dynasty league AllFantasy runs, switched only before
  // the startup draft (a team drafted for one way of scoring would be playing another). Both keys are written
  // together, so the lineup readers (`best_ball`) and scoring (`dynasty_best_ball`) can never disagree. Free.
  if (merge && typeof merge === 'object' && !Array.isArray(merge) && DYNASTY_BEST_BALL_KEY in merge) {
    const m = merge as Record<string, unknown>
    const on = m[DYNASTY_BEST_BALL_KEY]
    if (typeof on !== 'boolean') return jsonError('Send true or false for best ball lineups.', 400)
    if (!isProDynastyRow(league) || !isNativePlatform(league.platform)) {
      return jsonError('Best ball lineups can be switched only in a dynasty league AllFantasy runs.', 400)
    }
    if (!canChangeDynastyBestBall(league)) return jsonError('Best ball lineups can be changed only before the draft starts.', 400)
    m.best_ball = on
  } else if (merge && typeof merge === 'object' && !Array.isArray(merge) && 'best_ball' in merge && isNativePlatform(league.platform)) {
    // On its own the `best_ball` flag is not a setting. In most leagues the screens would say lineups set
    // themselves while scoring still used the saved lineup; in a Guilly or dynasty best ball league it would
    // change how scores are made at any point in the season. Sending the value already stored is fine.
    const stored = isBestBallSettings({ best_ball: (league.settings as Record<string, unknown> | null)?.best_ball })
    if (isBestBallSettings({ best_ball: (merge as Record<string, unknown>).best_ball }) !== stored) {
      return jsonError(isKingOfTheHillLeague(league)
        ? KOTH_BEST_BALL_ELSEWHERE_MESSAGE
        : 'Best ball is chosen when the league is created. It cannot be switched with this setting.', 400)
    }
  }

  // The same rule kept in the King of the Hill rules themselves (lib/king-of-the-hill/bestBall.ts): replacing that
  // block here would switch how scores are made mid-season, around the before-the-draft check its own route makes.
  if (merge && typeof merge === 'object' && !Array.isArray(merge) && ('conceptSetup' in merge || 'conceptRules' in merge) && isKingOfTheHillLeague(league)) {
    const stored = (league.settings ?? {}) as Record<string, unknown>
    if (readKingOfTheHillRules({ ...stored, ...merge }).bestBall !== readKingOfTheHillRules(stored).bestBall) {
      return jsonError(KOTH_BEST_BALL_ELSEWHERE_MESSAGE, 400)
    }
  }

  // The orphan auction (lib/orphan-auction) is state, not a setting: its assets, bids and result are
  // written only by its own service, so a settings save could otherwise rewrite who won what.
  if (merge && typeof merge === 'object' && !Array.isArray(merge) && ORPHAN_AUCTION_KEY in merge) {
    return jsonError('The orphan auction is run from the Commissioner Hub, not saved as a setting.', 400)
  }

  // Lineup minimums for eliminated teams (lib/eliminated-lineups) — an AF Commissioner rule. Stored only
  // in the shape the reader knows, so a malformed value can never read as "on"; switching it off is free.
  if (merge && typeof merge === 'object' && !Array.isArray(merge) && ELIMINATED_LINEUP_RULE_KEY in merge) {
    const parsed = parseEliminatedLineupRule((merge as Record<string, unknown>)[ELIMINATED_LINEUP_RULE_KEY])
    if (!parsed.ok) return jsonError(parsed.error, 400)
    if (parsed.value.enabled && !hasSub) return jsonError('Lineup minimums for eliminated teams are part of the AF Commissioner plan.', 403)
    ;(merge as Record<string, unknown>)[ELIMINATED_LINEUP_RULE_KEY] = parsed.value
  }

  // IR auto-move (lib/ir-activation) — an AF Commissioner rule, stored only in the shape the reader
  // knows; switching it off is free.
  if (merge && typeof merge === 'object' && !Array.isArray(merge) && IR_AUTO_MOVE_KEY in merge) {
    const parsed = parseIrAutoMoveRule((merge as Record<string, unknown>)[IR_AUTO_MOVE_KEY])
    if (!parsed.ok) return jsonError(parsed.error, 400)
    if (parsed.value.enabled && !hasSub) return jsonError('IR auto-move is part of the AF Commissioner plan.', 403)
    ;(merge as Record<string, unknown>)[IR_AUTO_MOVE_KEY] = parsed.value
  }

  // Position limits (lib/league/positionLimits.ts): free, for a league AllFantasy runs. Stored only as clean limits
  // a team can still be built inside. Checked against the league's roster as it is now.
  if (merge && typeof merge === 'object' && !Array.isArray(merge) && POSITION_LIMITS_SETTINGS_KEY in merge) {
    if (!isNativePlatform(league.platform)) return jsonError('Position limits for this league are set on the site that hosts it.', 400)
    const sport = String(league.sport ?? 'NFL')
    const limits = parsePositionLimits(sport, (merge as Record<string, unknown>)[POSITION_LIMITS_SETTINGS_KEY])
    if (!limits) return jsonError(positionLimitsInvalidMessage(), 400)
    const problem = positionLimitsProblem(sport, league.settings, limits)
    if (problem) return jsonError(positionLimitsProblemMessage(problem), 400)
    ;(merge as Record<string, unknown>)[POSITION_LIMITS_SETTINGS_KEY] = limits
  }

  // Fill an empty starting spot before lock (lib/lineup-automation/fillEmptyStarters.ts) — free, on by
  // default; the commissioner can switch it off. Only a true/false is stored, so nothing else reads as off.
  if (merge && typeof merge === 'object' && !Array.isArray(merge) && FILL_EMPTY_STARTERS_KEY in merge) {
    if (typeof (merge as Record<string, unknown>)[FILL_EMPTY_STARTERS_KEY] !== 'boolean') return jsonError('Send true or false to fill empty starting spots.', 400)
  }

  // Conditional and protected picks (lib/league-trade-engine/pickTerms.ts) — an AF Commissioner rule;
  // switching it off is free. The terms themselves are written only by a settled trade.
  if (merge && typeof merge === 'object' && !Array.isArray(merge) && PICK_TERMS_KEY in merge) {
    return jsonError('Pick terms are agreed in a trade, not saved as a setting.', 400)
  }
  if (merge && typeof merge === 'object' && !Array.isArray(merge) && PICK_TERMS_RULE_KEY in merge) {
    const parsed = parsePickTermsRule((merge as Record<string, unknown>)[PICK_TERMS_RULE_KEY])
    if (!parsed.ok) return jsonError(parsed.error, 400)
    // The league OWNER's plan, the one every trade offer checks (pickTermsService) — not the plan of whichever
    // commissioner clicked (owner, 2026-11-30). Otherwise a co-commissioner could switch on a rule that then
    // refuses every offer, or an owner with the plan be blocked because a co-commissioner has none.
    if (parsed.value.enabled && !(await ownerHasAfCommissionerPlan(league.userId))) {
      return jsonError('Conditional and protected picks are part of the league owner’s AF Commissioner plan.', 403)
    }
    ;(merge as Record<string, unknown>)[PICK_TERMS_RULE_KEY] = parsed.value
  }
  // Taxi stealing (lib/taxi/taxiStealing.ts) — an AF Commissioner rule, stored only in the shape the
  // reader knows; switching it off is free. Its claims are state written only by its own service.
  if (merge && typeof merge === 'object' && !Array.isArray(merge) && TAXI_STEAL_CLAIMS_KEY in merge) {
    return jsonError('Taxi steal claims are made on the Waivers page, not saved as a setting.', 400)
  }
  if (merge && typeof merge === 'object' && !Array.isArray(merge) && TAXI_STEALING_KEY in merge) {
    const parsed = parseTaxiStealingRule((merge as Record<string, unknown>)[TAXI_STEALING_KEY], readTaxiStealingRule(league.settings))
    if (!parsed.ok) return jsonError(parsed.error, 400)
    // The league OWNER's plan, the one every claim checks (taxiStealingService) — owner, 2026-11-30.
    if (parsed.value.enabled && !(await ownerHasAfCommissionerPlan(league.userId))) {
      return jsonError('Taxi stealing is part of the league owner’s AF Commissioner plan.', 403)
    }
    ;(merge as Record<string, unknown>)[TAXI_STEALING_KEY] = parsed.value
  }

  // Who may read the league log (lib/league-log/leagueLog.ts). A value the reader does not know would
  // fall back to "visible to league", so it is refused rather than stored.
  if (merge && typeof merge === 'object' && !Array.isArray(merge) && LEAGUE_LOG_VISIBILITY_KEY in merge) {
    const parsed = parseLeagueLogVisibility((merge as Record<string, unknown>)[LEAGUE_LOG_VISIBILITY_KEY])
    if (!parsed.ok) return jsonError(parsed.error, 400)
  }

  /*
   * Settings lock (lib/league/settingsLock.ts): an area the league locked for the season changes only
   * after a league vote. Checked HERE — after every validation, before the first write, and before
   * the daily-waiver block below rewrites `body` with derived keys — against the values that would
   * actually change, so re-saving a section unchanged is never refused. The lock itself is not
   * writable through `settingsMerge`: that would make it removable by the very save it guards.
   */
  if (
    body.settingsMerge && typeof body.settingsMerge === 'object' &&
    Object.prototype.hasOwnProperty.call(body.settingsMerge, SETTINGS_LOCK_KEY)
  ) {
    return jsonError('The settings lock is changed in Settings lock, not here.', 400)
  }
  const lockedNow = await lockedGroupsForPatch(leagueId, league as unknown as Record<string, unknown>, body).catch((e) => {
    console.warn('[executeLeagueSettingsPatch] settings lock check failed, allowing the save', e instanceof Error ? e.message : e)
    return []
  })
  if (lockedNow.length) return jsonError(lockedMessage(lockedNow), 423)

  /*
   * Per-day waiver schedule (lib/waivers/dailyWaiverSchedule.ts). Stored in `League.settings`, and
   * DERIVED into the columns the waiver engine already schedules from — UTC processing weekdays,
   * UTC process time, customDailyWaivers — so the cron only runs on days that process claims. Set
   * here, before `buildLeagueUpdateFromBody`, so those columns ride the normal column write and the
   * derived waiver-settings sync below.
   */
  let dailyWaiverScheduleToStore: DailyWaiverSchedule | null = null
  /** undefined = leave the stored prior schedule alone; null = clear it; object = store it. */
  let priorProcessingToStore: PriorWaiverProcessing | null | undefined = undefined
  /** Set when the schedule is being turned OFF: the processing schedule to restore. */
  let processingToRestore: PriorWaiverProcessing | null = null
  /*
   * AF Commissioner waiver extras (lib/waivers/waiverExtras.ts). Same gate as the day-by-day schedule:
   * turning extras off, or re-saving what the league has, is free; turning one on or changing it is not.
   */
  /*
   * The league skin the commissioner picks (lib/league/leagueCustomSkin.ts). Same gate as the waiver
   * extras: going back to the standard look, or re-saving the skin the league has, is free; picking
   * a skin is AF Commissioner. `null` (or 'standard') clears it.
   */
  let leagueSkinToStore: { value: LeagueCustomSkin | null } | null = null
  if (body.leagueSkin !== undefined) {
    const raw = body.leagueSkin === 'standard' ? null : body.leagueSkin
    if (raw !== null && !isLeagueCustomSkin(raw)) return jsonError('Invalid leagueSkin', 400)
    if (raw !== null && raw !== readLeagueCustomSkin(league.settings) && !hasSub) {
      return NextResponse.json(
        { error: 'League skins are part of AF Commissioner.', code: 'LEAGUE_SKIN_REQUIRES_AF_COMMISSIONER' },
        { status: 403 },
      )
    }
    leagueSkinToStore = { value: raw }
  }
  let waiverExtrasToStore: WaiverExtras | null = null
  if (body.waiverExtras !== undefined) {
    const extras = parseWaiverExtras(body.waiverExtras)
    if (!extras) return jsonError('Invalid waiverExtras', 400)
    const current = readWaiverExtras(league.settings)
    const unchanged = JSON.stringify(current) === JSON.stringify(extras)
    if (anyWaiverExtraOn(extras) && !unchanged && !hasSub) {
      return NextResponse.json(
        { error: 'These waiver tools are part of AF Commissioner.', code: 'WAIVER_EXTRAS_REQUIRE_AF_COMMISSIONER' },
        { status: 403 },
      )
    }
    waiverExtrasToStore = extras
  }

  if (body.dailyWaiverSchedule !== undefined) {
    const schedule = parseDailyWaiverSchedule(body.dailyWaiverSchedule)
    if (!schedule) return jsonError('Invalid dailyWaiverSchedule', 400)
    // The day-by-day schedule is an AF Commissioner setting (owner, 2026-11-26). Turning it off is always
    // allowed, and a league keeps a schedule it already has — only turning one on or changing it is gated.
    {
      const current = readDailyWaiverScheduleFromSettings(league.settings)
      const unchanged = current != null && JSON.stringify(current) === JSON.stringify(schedule)
      if (schedule.enabled && !unchanged && !hasSub) {
        return NextResponse.json(
          {
            error: 'Custom daily waivers are part of AF Commissioner. Upgrade to set waivers day by day.',
            code: 'DAILY_WAIVER_SCHEDULE_REQUIRES_AF_COMMISSIONER',
          },
          { status: 403 },
        )
      }
    }
    const prevSettings = (league.settings as Record<string, unknown> | null) ?? {}
    const prevSchedule = readDailyWaiverScheduleFromSettings(prevSettings)
    const storedPrior = parsePriorWaiverProcessing(prevSettings[DAILY_WAIVER_PRIOR_PROCESSING_SETTINGS_KEY])
    const tz = typeof body.timezone === 'string' ? body.timezone : league.timezone
    body.customDailyWaivers = schedule.enabled
    if (schedule.enabled) {
      // First enable: remember the schedule the league ran on before, so turning this off restores it.
      if (!storedPrior && !prevSchedule?.enabled) {
        const row = await prisma.leagueWaiverSettings.findUnique({
          where: { leagueId },
          select: { processingDays: true, processingTimeUtc: true },
        })
        priorProcessingToStore = {
          processingDays: toDayIndexArray(row?.processingDays),
          processingTimeUtc: toHhmmOrNull(row?.processingTimeUtc),
          waiverSchedule: toDayIndexArray(league.waiverSchedule),
          waiverProcessTime: toHhmmOrNull(league.waiverProcessTime),
        }
      }
      // An all Free-agents / Locked week derives NO days, written as [] so no stale day survives.
      const derived = deriveEngineProcessingFromSchedule(schedule, tz)
      body.waiverSchedule = derived.processingDaysUtc
      body.waiverProcessTime = derived.processingTimeUtc
    } else if (prevSchedule?.enabled) {
      processingToRestore = storedPrior ?? {
        processingDays: null,
        processingTimeUtc: null,
        waiverSchedule: null,
        waiverProcessTime: null,
      }
      body.waiverSchedule = processingToRestore.waiverSchedule ?? Prisma.JsonNull
      if (processingToRestore.waiverProcessTime) body.waiverProcessTime = processingToRestore.waiverProcessTime
      priorProcessingToStore = null
    }
    dailyWaiverScheduleToStore = schedule
  }

  /*
   * The main draft's rules before the writes (lib/league-rules-explainer/loadDraftRules.ts), when this
   * save can move one: they live on LeagueSettings and the draft session, which the league-row diff
   * below cannot see. Dynamic import, best-effort: a failed read only drops the draft lines.
   */
  const draftRulesModule = await import('@/lib/league-rules-explainer/loadDraftRules').catch(() => null)
  const draftRules = draftRulesModule?.patchTouchesDraftRules(body) ? draftRulesModule : null
  const draftRulesBefore = draftRules ? await draftRules.loadDraftRulesSafe(leagueId) : null

  const updatedFieldNames: string[] = []

  /*
   * IR spots live in the saved roster layout, which is what lineups are checked against; the column is a summary
   * of it (lib/roster-engine/irSlotsColumn.ts). Write the layout first, through the roster editor's writer, so a
   * count the layout refuses leaves both unchanged.
   */
  if (body.irSlots != null && Number.isFinite(Number(body.irSlots)) && isNativePlatform(league.platform)) {
    const { applyIrSlotsToRosterLayout } = await import('@/lib/roster-engine/irSlotsColumn')
    const refused = await applyIrSlotsToRosterLayout(leagueId, Number(body.irSlots), actorUserId)
    if (refused) return jsonError(refused, 400)
  }
  // Taxi spots the same way (lib/taxi/taxiSlotsSync.ts).
  if (body.taxiSlots != null && Number.isFinite(Number(body.taxiSlots))) {
    const refused = await applyTaxiSizeToRosterLayout(leagueId, body.taxiSlots, actorUserId)
    if (refused) return jsonError(refused, 400)
  }

  const { data: leaguePatch, keys: leagueKeys } = buildLeagueUpdateFromBody(body)
  if (typeof body.leagueType === 'string' && isNativePlatform(league.platform)) {
    // A King of the Hill league passes itself in, so a patch that names its own base keeps the crown
    // (nativeFormatPatch). Every other league is patched exactly as before.
    Object.assign(leaguePatch, nativeFormatPatch(body.leagueType, league.settings, isKingOfTheHillLeague(league) ? league : undefined))
  }
  if (body.leagueSize != null && Number(body.leagueSize) !== league.leagueSize && isNativePlatform(league.platform)) {
    // An even league resized to an odd size starts with league median on, as a new odd league does:
    // otherwise the team without an opponent each week gets no result. A choice sent in the same
    // request wins, and an odd-to-odd resize keeps whatever the league already had.
    const scoringModeNow = String((league.settings as Record<string, unknown> | null)?.scoring_mode ?? 'points')
    if (body.medianGame == null && isOddTeamCount(Number(body.leagueSize)) && !isOddTeamCount(league.leagueSize) &&
        ODD_TEAM_MEDIAN_LEAGUE_TYPES.has(String(league.leagueType ?? 'redraft')) && scoringModeNow === 'points' &&
        !league.medianGame && !leagueKeys.includes('medianGame')) {
      leaguePatch.medianGame = true
      leagueKeys.push('medianGame')
    }
    // An untouched default bracket follows the new size; a commissioner's own is kept, clamped to it
    // (lib/league-defaults/redraftPlayoffFit.ts). Playoff fields saved in the same request win.
    if (body.playoffTeams == null && body.playoffStartWeek == null) {
      const playoffColumns = resizedPlayoffColumns({
        sport: String(league.sport ?? ''),
        leagueType: league.leagueType,
        settings: league.settings,
        oldSize: league.leagueSize ?? league.teams.length,
        newSize: Number(body.leagueSize),
        playoffTeams: league.playoffTeams,
        playoffStartWeek: league.playoffStartWeek,
        weeksPerRound: league.playoffWeeksPerRound,
        championshipLength: readChampionshipLength(league.settings),
      })
      if (playoffColumns) {
        Object.assign(leaguePatch, playoffColumns)
        for (const key of Object.keys(playoffColumns)) if (!leagueKeys.includes(key)) leagueKeys.push(key)
      }
    }
    try {
      if (dynastyExpansion) await expandDynastyLeague(leagueId, Number(body.leagueSize), leaguePatch, { actorUserId })
      else await resizeNativeLeague(leagueId, Number(body.leagueSize), leaguePatch)
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : 'Could not change league size', 409)
    }
    updatedFieldNames.push(...leagueKeys)
  } else if (Object.keys(leaguePatch).length > 0) {
    await prisma.league.update({
      where: { id: leagueId },
      data: leaguePatch,
    })
    updatedFieldNames.push(...leagueKeys)
  }
  /*
   * The four Chimmy helper columns are NOT NULL DEFAULT false, so a stored `false` cannot tell "the
   * commissioner turned it off" from "nobody chose". Sending the field is the evidence: record it,
   * and only then does a `false` switch the helper off (lib/league/chimmyHelperSwitches.ts).
   */
  const chimmyHelperChoices = CHIMMY_HELPER_OPT_OUT_COLUMNS.filter((column) => typeof body[column] === 'boolean')
  if (chimmyHelperChoices.length > 0) {
    const prev = await readCurrentLeagueSettings(leagueId)
    await prisma.league.update({
      where: { id: leagueId },
      data: { settings: withChimmyHelperChoices(prev, chimmyHelperChoices) as Prisma.InputJsonValue },
    })
  }
  // A changed keeper deadline moves an open keeper window with it; the lock reads only the window
  // (lib/keeper/keeperDeadline.ts). Only a future date moves it.
  if (leagueKeys.includes('keeperSelectionDeadline')) {
    await applyKeeperDeadlineToOpenWindow(leagueId, (leaguePatch as { keeperSelectionDeadline?: Date | null }).keeperSelectionDeadline ?? null)
  }

  /*
   * 🛑 A COMMISSIONER SAVE IS THE ONLY THING THAT CAN CONFIRM A DEFAULT VALUE.
   * `League.keeperCount @default(3)` means the column cannot distinguish "the
   * commissioner chose three" from "nobody chose anything", so a save that
   * SUBMITS a keeper field is recorded as provenance even when the value is
   * unchanged. Submitting the field is the evidence — comparing values would
   * miss exactly the case this exists for.
   *
   * ⚠ WRITTEN AS A READ-MODIFY-WRITE ON `settings`, like the sportConfig,
   * devyLeagueConfig and settingsMerge blocks below — each one re-reads the
   * stored copy first, so no block reverts another's write in the same save.
   */
  const keeperProv = keeperProvenanceFromCommissionerSave({ submittedKeys: leagueKeys, body })
  if (keeperProv) {
    const prevSettings = await readCurrentLeagueSettings(leagueId)
    const prevConcept =
      prevSettings.conceptRules && typeof prevSettings.conceptRules === 'object' && !Array.isArray(prevSettings.conceptRules)
        ? (prevSettings.conceptRules as Record<string, unknown>)
        : {}
    const prevExt =
      prevConcept.extensions && typeof prevConcept.extensions === 'object' && !Array.isArray(prevConcept.extensions)
        ? (prevConcept.extensions as Record<string, unknown>)
        : {}
    await prisma.league.update({
      where: { id: leagueId },
      data: {
        settings: {
          ...prevSettings,
          conceptRules: {
            ...prevConcept,
            extensions: { ...prevExt, keeperProvenance: keeperProv },
          },
        } as Prisma.InputJsonValue,
      },
    })
    updatedFieldNames.push('keeperProvenance')
  }

  if (body.sportConfig !== undefined) {
    if (body.sportConfig !== null && typeof body.sportConfig !== 'object') {
      return jsonError('sportConfig must be an object or null', 400)
    }
    const prev = await readCurrentLeagueSettings(leagueId)
    // The blob keeps the stored daily/weekly state; only `lineupMode` above may change it.
    const nextSportConfig = keepLineupModeFields(
      asPlainObject(prev.sportConfig),
      body.sportConfig as Record<string, unknown> | null,
      league.sport,
    )
    await prisma.league.update({
      where: { id: leagueId },
      data: {
        settings: {
          ...prev,
          sportConfig: nextSportConfig === null ? Prisma.JsonNull : (nextSportConfig as Prisma.InputJsonValue),
        } as Prisma.InputJsonValue,
      },
    })
    updatedFieldNames.push('sportConfig')
  }

  if (lineupModeToStore != null) {
    const prev = await readCurrentLeagueSettings(leagueId)
    await prisma.league.update({
      where: { id: leagueId },
      data: {
        settings: {
          ...prev,
          sportConfig: withLineupMode(asPlainObject(prev.sportConfig), lineupModeToStore, weeklyLockForLeague(prev, league.sport)),
        } as Prisma.InputJsonValue,
      },
    })
    updatedFieldNames.push('lineupMode')
  }

  if (body.devyLeagueConfig !== undefined) {
    if (body.devyLeagueConfig !== null && typeof body.devyLeagueConfig !== 'object') {
      return jsonError('devyLeagueConfig must be an object or null', 400)
    }
    const prev = await readCurrentLeagueSettings(leagueId)
    await prisma.league.update({
      where: { id: leagueId },
      data: {
        settings: {
          ...prev,
          devy_league_config:
            body.devyLeagueConfig === null ? Prisma.JsonNull : (body.devyLeagueConfig as Prisma.InputJsonValue),
        } as Prisma.InputJsonValue,
      },
    })
    updatedFieldNames.push('devy_league_config')
  }

  /** Shallow merge into `League.settings` for concept / theme / media keys. */
  if (body.settingsMerge !== undefined) {
    if (body.settingsMerge === null || typeof body.settingsMerge !== 'object' || Array.isArray(body.settingsMerge)) {
      return jsonError('settingsMerge must be a plain object', 400)
    }
    const prev = await readCurrentLeagueSettings(leagueId)
    const merge = { ...(body.settingsMerge as Record<string, unknown>) }
    // A `sportConfig` merged here keeps the stored daily/weekly state too (see the sportConfig block).
    if (merge.sportConfig === null || (merge.sportConfig && typeof merge.sportConfig === 'object' && !Array.isArray(merge.sportConfig))) {
      merge.sportConfig = keepLineupModeFields(
        asPlainObject(prev.sportConfig),
        merge.sportConfig as Record<string, unknown> | null,
        league.sport,
      )
    }
    await prisma.league.update({
      where: { id: leagueId },
      data: {
        settings: {
          ...prev,
          ...merge,
        } as Prisma.InputJsonValue,
      },
    })
    updatedFieldNames.push('settingsMerge')
  }

  if (body.gamesLimits !== undefined && gamesLimitsToStore !== undefined) {
    const prev = await readCurrentLeagueSettings(leagueId)
    await prisma.league.update({
      where: { id: leagueId },
      data: {
        settings: {
          ...prev,
          [GAMES_LIMITS_SETTINGS_KEY]: gamesLimitsToStore === null ? null : (gamesLimitsToStore as Prisma.InputJsonValue),
        } as Prisma.InputJsonValue,
      },
    })
    updatedFieldNames.push(GAMES_LIMITS_SETTINGS_KEY)
  }

  if (tiebreakerOrderToStore) {
    const prev = await readCurrentLeagueSettings(leagueId)
    await prisma.league.update({
      where: { id: leagueId },
      data: { settings: { ...prev, [TIEBREAKER_ORDER_KEY]: tiebreakerOrderToStore.value } as Prisma.InputJsonValue },
    })
    updatedFieldNames.push(TIEBREAKER_ORDER_KEY)
  }

  /*
   * Draft rounds are stored three times: `LeagueSettings.rounds` (the row below), the pre-draft
   * `DraftSession.rounds` (syncDraftSessionFromLeagueSettings below) and `League.settings.draft_rounds`,
   * which the draft-room config resolver reads. The draft settings PATCH writes all three; this
   * path wrote only the first two, so a rounds change saved here read back differently in the draft
   * room. Same read-modify-write as the blocks above.
   */
  if (body.rounds != null) {
    const prev = await readCurrentLeagueSettings(leagueId)
    await prisma.league.update({
      where: { id: leagueId },
      data: {
        settings: {
          ...prev,
          draft_rounds: Math.max(1, Math.min(50, Math.round(Number(body.rounds)))),
        } as Prisma.InputJsonValue,
      },
    })
    updatedFieldNames.push('draft_rounds')
  }

  if (leagueSkinToStore) {
    const prev = { ...(await readCurrentLeagueSettings(leagueId)) } as Record<string, unknown>
    if (leagueSkinToStore.value) prev[LEAGUE_CUSTOM_SKIN_SETTINGS_KEY] = leagueSkinToStore.value
    else delete prev[LEAGUE_CUSTOM_SKIN_SETTINGS_KEY]
    await prisma.league.update({ where: { id: leagueId }, data: { settings: prev as Prisma.InputJsonValue } })
    updatedFieldNames.push(LEAGUE_CUSTOM_SKIN_SETTINGS_KEY)
  }

  if (waiverExtrasToStore) {
    const prev = await readCurrentLeagueSettings(leagueId)
    await prisma.league.update({
      where: { id: leagueId },
      data: { settings: { ...prev, [WAIVER_EXTRAS_SETTINGS_KEY]: waiverExtrasToStore } as Prisma.InputJsonValue },
    })
    updatedFieldNames.push(WAIVER_EXTRAS_SETTINGS_KEY)
  }

  if (dailyWaiverScheduleToStore) {
    // Fresh read: the blocks above may already have rewritten `settings` this request.
    const prev = await readCurrentLeagueSettings(leagueId)
    if (priorProcessingToStore === null) delete prev[DAILY_WAIVER_PRIOR_PROCESSING_SETTINGS_KEY]
    else if (priorProcessingToStore) prev[DAILY_WAIVER_PRIOR_PROCESSING_SETTINGS_KEY] = priorProcessingToStore
    await prisma.league.update({
      where: { id: leagueId },
      data: {
        settings: {
          ...prev,
          [DAILY_WAIVER_SCHEDULE_SETTINGS_KEY]: dailyWaiverScheduleToStore,
        } as Prisma.InputJsonValue,
      },
    })
    updatedFieldNames.push(DAILY_WAIVER_SCHEDULE_SETTINGS_KEY)
  }

  // The season copy (`RedraftSeason.medianGame`, taken at the draft) is what the weekly history, the
  // season outlook and the next season's shell read. The timing rule above has already settled that no
  // running season has a final week, so its copy follows the league; a completed season keeps its own.
  if (medianGameChanged) {
    await prisma.redraftSeason.updateMany({
      where: { leagueId, status: { not: REDRAFT_SEASON_STATUS.COMPLETE } },
      data: { medianGame: body.medianGame as boolean },
    })
  }

  if (typeof body.allowMultiTeamManagers === 'boolean') {
    const prev = await readCurrentLeagueSettings(leagueId)
    await prisma.league.update({
      where: { id: leagueId },
      data: { settings: { ...prev, [ALLOW_MULTI_TEAM_MANAGERS_SETTINGS_KEY]: body.allowMultiTeamManagers } as Prisma.InputJsonValue },
    })
    updatedFieldNames.push(ALLOW_MULTI_TEAM_MANAGERS_SETTINGS_KEY)
  }

  if (typeof body.medianGameInPlayoffs === 'boolean') {
    const prev = await readCurrentLeagueSettings(leagueId)
    await prisma.league.update({
      where: { id: leagueId },
      data: { settings: { ...prev, [MEDIAN_GAME_IN_PLAYOFFS_SETTINGS_KEY]: body.medianGameInPlayoffs } as Prisma.InputJsonValue },
    })
    updatedFieldNames.push(MEDIAN_GAME_IN_PLAYOFFS_SETTINGS_KEY)
  }

  /*
   * Whether the weeks played before a late-starting league existed count toward records
   * (lib/redraft/preLeagueWeeksRules.ts). Open at any time, unlike the median switch: these weeks are
   * fixed history the commissioner is choosing to include, and every record is recomputed from them
   * right away so the board never shows the old count under the new rule.
   */
  if (typeof body.preLeagueWeeksCount === 'boolean') {
    const prev = await readCurrentLeagueSettings(leagueId)
    if (readPreLeagueWeeksCount(prev) !== body.preLeagueWeeksCount) {
      await prisma.league.update({
        where: { id: leagueId },
        data: { settings: { ...prev, [PRE_LEAGUE_WEEKS_COUNT_SETTINGS_KEY]: body.preLeagueWeeksCount } as Prisma.InputJsonValue },
      })
      const { recomputeStandingsForLeague } = await import('@/lib/redraft/preLeagueWeeks')
      await recomputeStandingsForLeague(leagueId)
      updatedFieldNames.push(PRE_LEAGUE_WEEKS_COUNT_SETTINGS_KEY)
    }
  }

  if (championshipLengthToStore != null) {
    const prev = await readCurrentLeagueSettings(leagueId)
    const prevStructure =
      prev.playoff_structure && typeof prev.playoff_structure === 'object' && !Array.isArray(prev.playoff_structure)
        ? (prev.playoff_structure as Record<string, unknown>)
        : {}
    await prisma.league.update({
      where: { id: leagueId },
      data: {
        settings: {
          ...prev,
          playoff_structure: { ...prevStructure, championship_length: championshipLengthToStore },
        } as Prisma.InputJsonValue,
      },
    })
    updatedFieldNames.push('championship_length')
  }

  if (playoffSeriesToStore) {
    const { [PLAYOFF_SERIES_SETTINGS_KEY]: _previousSeries, ...rest } = await readCurrentLeagueSettings(leagueId)
    const value = playoffSeriesSettingsValue(playoffSeriesToStore.value)
    await prisma.league.update({
      where: { id: leagueId },
      data: { settings: (value ? { ...rest, [PLAYOFF_SERIES_SETTINGS_KEY]: value } : rest) as Prisma.InputJsonValue },
    })
    updatedFieldNames.push(PLAYOFF_SERIES_SETTINGS_KEY)
  }

  if (thirdPlaceGameToStore != null) {
    const prev = await readCurrentLeagueSettings(leagueId)
    const prevStructure =
      prev.playoff_structure && typeof prev.playoff_structure === 'object' && !Array.isArray(prev.playoff_structure)
        ? (prev.playoff_structure as Record<string, unknown>)
        : {}
    await prisma.league.update({
      where: { id: leagueId },
      data: {
        settings: {
          ...prev,
          playoff_structure: { ...prevStructure, [THIRD_PLACE_GAME_SETTINGS_KEY]: thirdPlaceGameToStore },
        } as Prisma.InputJsonValue,
      },
    })
    updatedFieldNames.push(THIRD_PLACE_GAME_SETTINGS_KEY)
  }

  if (consolationPlaysForToStore != null || consolationPickGoesToStore != null) {
    const prev = await readCurrentLeagueSettings(leagueId)
    const prevStructure =
      prev.playoff_structure && typeof prev.playoff_structure === 'object' && !Array.isArray(prev.playoff_structure)
        ? (prev.playoff_structure as Record<string, unknown>)
        : {}
    await prisma.league.update({
      where: { id: leagueId },
      data: {
        settings: {
          ...prev,
          playoff_structure: {
            ...prevStructure,
            ...(consolationPlaysForToStore != null
              ? { [CONSOLATION_PLAYS_FOR_SETTINGS_KEY]: consolationPlaysForToStore, [CONSOLATION_PLAYS_FOR_DRAFT_ORDER_KEY]: true }
              : {}),
            ...(consolationPickGoesToStore != null ? { [CONSOLATION_PICK_GOES_TO_KEY]: consolationPickGoesToStore } : {}),
          },
        } as Prisma.InputJsonValue,
      },
    })
    if (consolationPlaysForToStore != null) updatedFieldNames.push(CONSOLATION_PLAYS_FOR_SETTINGS_KEY)
    if (consolationPickGoesToStore != null) updatedFieldNames.push(CONSOLATION_PICK_GOES_TO_KEY)
  }

  const derivedSyncKeys = new Set([
    'playoffStartWeek',
    'playoffTeams',
    'playoffWeeksPerRound',
    'playoffSeedingRule',
    'playoffLowerBracket',
    'waiverType',
    'waiverBudget',
    'waiverMinBid',
    'waiverClearAfterGames',
    'waiverHours',
    'customDailyWaivers',
    'waiverProcessTime',
    'waiverSchedule',
    // The hub's bench-drop toggle sets the waiver engine's enforced rule (commissioner-settings-derived-sync.ts).
    'preventBenchDrops',
  ])
  // One taxi squad size: the layout has it (above), and every other copy gets it here.
  if (leagueKeys.includes('taxiSlots')) await syncTaxiSize(leagueId, body.taxiSlots)
  // And the eligibility the dynasty settings page shows (lib/taxi/taxiEligibilitySync.ts).
  if (leagueKeys.includes('taxiAllowNonRookies') || leagueKeys.includes('taxiYearsLimit')) await syncTaxiEligibilityToDynastyConfig(leagueId)

  if (playoffStartSyncPlan.kind === 'apply') {
    try {
      const synced = await applySeasonPlayoffStartSync(playoffStartSyncPlan, userId)
      updatedFieldNames.push(synced.rebuilt ? 'season_playoff_start_and_schedule' : 'season_playoff_start')
    } catch (e) {
      console.warn('[executeLeagueSettingsPatch] season playoff start sync', e)
    }
  }

  if (leagueKeys.some((k) => derivedSyncKeys.has(k))) {
    try {
      // Only the columns this save wrote: the playoffs and waivers panels write the derived copies
      // directly, and mirroring an untouched (stale) column would revert what they saved.
      await syncCommissionerDerivedLeagueState(leagueId, leagueKeys)
      updatedFieldNames.push('derived_playoff_waiver_sync')
    } catch (e) {
      console.warn('[executeLeagueSettingsPatch] syncCommissionerDerivedLeagueState', e)
    }
  }

  if (hasHubWaiverOptions(hubWaiver.options)) {
    // After the derived sync, which rewrites waiverEngineConfig from the columns: re-read the row so
    // the engine keys merge into what that sync just wrote.
    const row = await prisma.leagueWaiverSettings.findUnique({ where: { leagueId }, select: { waiverEngineConfig: true } })
    const { tiebreakRule, waiverOrderResetPolicy } = hubWaiver.options
    // The $0-bid flag and the season-phase rules (lib/waiver-wire/season-phase-policy.ts) all live in
    // waiverEngineConfig, so they merge into one write.
    const engineKeys = hubWaiverEngineConfigPatch(hubWaiver.options)
    await upsertLeagueWaiverSettings(leagueId, {
      ...(Object.keys(engineKeys).length > 0
        ? { waiverEngineConfig: { ...parseWaiverEngineConfig(row?.waiverEngineConfig ?? null), ...engineKeys } }
        : {}),
      ...(tiebreakRule !== undefined ? { tiebreakRule } : {}),
      ...(waiverOrderResetPolicy !== undefined ? { waiverOrderResetPolicy } : {}),
    })
    updatedFieldNames.push(...HUB_WAIVER_OPTION_KEYS.filter((k) => body[k] !== undefined))
    // The free-agency mode moves a daily sport's run days (lib/waiver-wire/daily-sport-waiver-runs.ts):
    // reschedule now rather than at the next run under the old days. The per-day schedule's own
    // follow-up below refreshes it too when both change.
    if (hubWaiver.options.freeAgencyMode !== undefined && !dailyWaiverScheduleToStore) {
      try {
        await refreshLeagueWaiverNextRunAt(leagueId)
        updatedFieldNames.push('waiver_next_run_at')
      } catch (e) {
        console.warn('[executeLeagueSettingsPatch] free agency mode next run refresh', e)
      }
    }
  }

  if (dailyWaiverScheduleToStore) {
    try {
      // Turning the daily schedule off: the derived sync above keeps the old processing days when
      // the column is null, so the prior engine schedule is written back explicitly.
      if (processingToRestore) {
        await upsertLeagueWaiverSettings(leagueId, {
          processingDays: processingToRestore.processingDays ?? Prisma.JsonNull,
          processingTimeUtc: processingToRestore.processingTimeUtc ?? undefined,
        })
      }
      await refreshLeagueWaiverNextRunAt(leagueId)
      updatedFieldNames.push('waiver_next_run_at')
    } catch (e) {
      console.warn('[executeLeagueSettingsPatch] daily waiver schedule follow-up', e)
    }
  }

  const lsUpdate: Prisma.LeagueSettingsUpdateInput = { updatedBy: actorUserId }

  if (body.draftDateUtc !== undefined) {
    lsUpdate.draftDateUtc =
      body.draftDateUtc === null ? null : new Date(String(body.draftDateUtc as string))
  }
  if (body.timezone !== undefined) {
    const tz = body.timezone === null ? null : String(body.timezone)
    lsUpdate.timezone = tz
  }
  if (body.autostart !== undefined) lsUpdate.autostart = Boolean(body.autostart)
  if (body.slowDraftPause !== undefined) lsUpdate.slowDraftPause = Boolean(body.slowDraftPause)
  if (body.slowPauseFrom !== undefined) lsUpdate.slowPauseFrom = body.slowPauseFrom === null ? null : String(body.slowPauseFrom)
  if (body.slowPauseUntil !== undefined)
    lsUpdate.slowPauseUntil = body.slowPauseUntil === null ? null : String(body.slowPauseUntil)
  if (body.cpuAutoPick !== undefined) lsUpdate.cpuAutoPick = Boolean(body.cpuAutoPick)
  if (body.aiAutoPick !== undefined) lsUpdate.aiAutoPick = Boolean(body.aiAutoPick)
  if (body.draftType !== undefined) lsUpdate.draftType = String(body.draftType)
  if (body.pickTimerPreset !== undefined) lsUpdate.pickTimerPreset = String(body.pickTimerPreset)
  if (body.pickTimerCustomValue !== undefined)
    lsUpdate.pickTimerCustomValue =
      body.pickTimerCustomValue === null ? null : Number(body.pickTimerCustomValue)
  if (body.rounds !== undefined) lsUpdate.rounds = Number(body.rounds)
  if (body.draftOrderMethod !== undefined) lsUpdate.draftOrderMethod = String(body.draftOrderMethod)
  if (body.randomizeCount !== undefined)
    lsUpdate.randomizeCount = body.randomizeCount === null ? null : Number(body.randomizeCount)
  if (body.draftOrderSlots !== undefined)
    lsUpdate.draftOrderSlots =
      body.draftOrderSlots === null ? Prisma.JsonNull : (body.draftOrderSlots as Prisma.InputJsonValue)
  if (body.draftOrderLocked !== undefined) lsUpdate.draftOrderLocked = Boolean(body.draftOrderLocked)
  if (body.keeperCount !== undefined) lsUpdate.keeperCount = Number(body.keeperCount)
  if (body.keeperRoundCost !== undefined) lsUpdate.keeperRoundCost = Boolean(body.keeperRoundCost)
  if (body.keeperSlots !== undefined)
    lsUpdate.keeperSlots =
      body.keeperSlots === null ? Prisma.JsonNull : (body.keeperSlots as Prisma.InputJsonValue)
  if (body.dynastyCarryover !== undefined) lsUpdate.dynastyCarryover = Boolean(body.dynastyCarryover)
  if (body.playerPool !== undefined) lsUpdate.playerPool = String(body.playerPool)
  if (body.alphabeticalSort !== undefined) lsUpdate.alphabeticalSort = Boolean(body.alphabeticalSort)
  if (body.aiQueueSuggestions !== undefined) lsUpdate.aiQueueSuggestions = Boolean(body.aiQueueSuggestions)
  if (body.aiBestAvailable !== undefined) lsUpdate.aiBestAvailable = Boolean(body.aiBestAvailable)
  if (body.aiRosterGuidance !== undefined) lsUpdate.aiRosterGuidance = Boolean(body.aiRosterGuidance)
  if (body.aiScarcityAlerts !== undefined) lsUpdate.aiScarcityAlerts = Boolean(body.aiScarcityAlerts)
  if (body.aiDraftGrade !== undefined) lsUpdate.aiDraftGrade = Boolean(body.aiDraftGrade)
  if (body.aiSleeperAlerts !== undefined) lsUpdate.aiSleeperAlerts = Boolean(body.aiSleeperAlerts)
  if (body.aiByeAwareness !== undefined) lsUpdate.aiByeAwareness = Boolean(body.aiByeAwareness)
  if (body.aiStackSuggestions !== undefined) lsUpdate.aiStackSuggestions = Boolean(body.aiStackSuggestions)
  if (body.aiRiskUpsideNotes !== undefined) lsUpdate.aiRiskUpsideNotes = Boolean(body.aiRiskUpsideNotes)
  if (body.aiScope !== undefined) lsUpdate.aiScope = String(body.aiScope)

  const shouldPatchLs = hasLeagueSettingsRowPatch(body)
  let updated = league.leagueSettings

  if (shouldPatchLs) {
    const { updatedBy: _ignore, ...createFields } = lsUpdate
    updated = await prisma.leagueSettings.upsert({
      where: { leagueId },
      create: {
        leagueId,
        updatedBy: actorUserId,
        ...(createFields as Omit<Prisma.LeagueSettingsUncheckedCreateInput, 'leagueId' | 'updatedBy'>),
      },
      update: lsUpdate,
    })
    for (const k of LEAGUE_SETTINGS_ROW_PATCH_KEYS) {
      if (body[k] !== undefined) updatedFieldNames.push(k)
    }
  }

  if (shouldPatchLs && updated) {
    try {
      // Only the keys this request patched: a timezone or keeper-count save must not re-push
      // rounds, type and order over what the draft room set. The sync itself refuses a draft
      // that has started.
      const patchedKeys = new Set(
        [...LEAGUE_SETTINGS_ROW_PATCH_KEYS].filter((k) => body[k] !== undefined),
      )
      await syncDraftSessionFromLeagueSettings(leagueId, updated, teamCount, patchedKeys)
    } catch (e) {
      console.warn('[executeLeagueSettingsPatch] syncDraftSessionFromLeagueSettings', e)
    }
  }

  // The settings-JSON copies of the draft type and timer, which the draft-room config and the league rules read
  // (lib/league/league-settings-draft-sync.ts draftSettingsJsonCopies). Same read-modify-write as draft_rounds above.
  if (shouldPatchLs && updated && (body.draftType !== undefined || body.pickTimerPreset !== undefined || body.pickTimerCustomValue !== undefined)) {
    const { draftSettingsJsonCopies } = await import('@/lib/league/draftSettingsJsonCopies')
    const copies = draftSettingsJsonCopies(updated as never, {
      draftType: body.draftType !== undefined,
      timer: body.pickTimerPreset !== undefined || body.pickTimerCustomValue !== undefined,
    })
    if (Object.keys(copies).length > 0) {
      const prev = await readCurrentLeagueSettings(leagueId)
      await prisma.league.update({ where: { id: leagueId }, data: { settings: { ...prev, ...copies } as Prisma.InputJsonValue } })
    }
  }

  // A draft time set directly on a tournament conference league goes back onto the tournament's record
  // for that conference. Not when this patch IS the tournament → league sync (see `source`).
  if (shouldPatchLs && updated && body.draftDateUtc !== undefined && patchOptions?.source !== 'tournament') {
    try {
      await copyLeagueDraftTimeToTournament(leagueId, updated.draftDateUtc ?? null, actorUserId)
    } catch (e) {
      console.warn('[executeLeagueSettingsPatch] tournament draft time copy-back', e instanceof Error ? e.message : 'unknown error')
    }
  }

  const fresh = await prisma.league.findFirst({
    where: { id: leagueId },
    include: { leagueSettings: true },
  })
  const lsOut = fresh?.leagueSettings

  // Persist only the member-readable rules and numeric weights. Never serialize
  // the complete settings object, which can include private commissioner data.
  function versionedRules(row: NonNullable<typeof fresh>) {
    try {
      const { pointsByStat } = normalizeLeagueScoring({
        sport: String(row.sport), scoringColumn: row.scoring, starters: row.starters,
        settings: row.settings as Record<string, unknown> | null,
      })
      const rules = { season: row.season, ...ruleSnapshotFromLeague(row), pointsByStat }
      return { rules, rulesVersion: rulesVersion(rules) } as unknown as Prisma.InputJsonValue
    } catch {
      return undefined
    }
  }
  await logAction({
    leagueId,
    userId: actorUserId,
    beforeState: versionedRules(league),
    afterState: fresh ? versionedRules(fresh) : undefined,
    actionType: 'settings_patch',
    entityType: 'league',
    entityId: leagueId,
    metadata: {
      updatedFields: [...new Set(updatedFieldNames)],
      section: patchOptions?.section ?? null,
    },
  }).catch(() => {})

  for (const { section, decision } of confirmedMidSeason) {
    await recordMidSeasonSettingsChange(decision, {
      leagueId,
      userId: actorUserId,
      section,
      source: patchOptions?.section ? `settings-patch:${patchOptions.section}` : 'settings-patch',
      detail: { updatedFields: [...new Set(updatedFieldNames)].slice(0, 40) },
    })
  }

  /*
   * Before/after for the rules this save changed, for the league home's "What changed" card
   * (lib/league-rules-explainer). Only the explainer's own snapshot keys — non-secret league rules a
   * member can already read — never the request body. Computed from the row read BEFORE the writes
   * and the row read after them, with the same readers the rules popup uses.
   */
  let ruleChanges: ReturnType<typeof diffRuleSnapshots> = []
  try {
    if (fresh) ruleChanges = diffRuleSnapshots(ruleSnapshotFromLeague(league), ruleSnapshotFromLeague(fresh))
    if (draftRules && draftRulesBefore) {
      ruleChanges = [...ruleChanges, ...draftRules.draftRuleChanges(draftRulesBefore, await draftRules.loadDraftRulesSafe(leagueId))]
    }
  } catch (e) {
    console.warn('[executeLeagueSettingsPatch] rule change diff', e instanceof Error ? e.message : 'unknown error')
  }

  /*
   * A skin is decoration, and its picker saves on every tap: alerting on it sent the whole league an inbox
   * item, a push and an email for each skin a commissioner tried. Saved on its own it stays in the activity
   * feed and refreshes open pages, silently. Saved together with a real setting, the league is still told.
   */
  const savedFields = new Set(updatedFieldNames)
  const onlyTheSkin = savedFields.size === 1 && savedFields.has(LEAGUE_CUSTOM_SKIN_SETTINGS_KEY)

  void import('@/lib/league-events/publisher')
    .then(({ publishLeagueFanoutEvent }) =>
      publishLeagueFanoutEvent({
        leagueId,
        eventType: 'settings_changed',
        title: 'League settings updated',
        message: patchOptions?.section
          ? `Settings were updated (${patchOptions.section}).`
          : 'League settings were updated.',
        category: 'league_announcements',
        visibility: 'all_members',
        actorUserId,
        ...(onlyTheSkin ? { skipNotifications: true } : {}),
        meta: {
          section: patchOptions?.section ?? null,
          updatedFields: [...new Set(updatedFieldNames)].slice(0, 40),
          actorUserId,
          ...(ruleChanges.length ? { ruleChanges } : {}),
        },
      }),
    )
    .catch(() => {})

  recordProductEvent(ENGAGEMENT.COMMISSIONER_SETTINGS, {
    userId: actorUserId,
    meta: {
      leagueId,
      fieldCount: [...new Set(updatedFieldNames)].length,
      section: patchOptions?.section ?? null,
    },
  })

  if (body.draftDateUtc !== undefined && patchOptions?.source !== 'tournament' &&
      updated?.draftDateUtc && updated.draftDateUtc.getTime() !== league.leagueSettings?.draftDateUtc?.getTime()) {
    const { notifyDraftTimeSet } = await import('@/lib/draft-notifications')
    await notifyDraftTimeSet(leagueId, updated.draftDateUtc).catch((e) => console.error('[league/settings] draft time notification failed', e))
  }

  return NextResponse.json({
    success: true,
    updatedFields: [...new Set(updatedFieldNames)],
    // Commissioner edits on an imported league rewrite AllFantasy's twin only. The source
    // league's real settings on ESPN/Yahoo/Sleeper are unchanged, and the response says so.
    writeAuthority: buildWriteAuthorityEnvelope('settings', league),
    bestBallPoolWarnings,
    settings: lsOut
      ? {
          ...lsOut,
          draftDateUtc: lsOut.draftDateUtc?.toISOString() ?? null,
          updatedAt: lsOut.updatedAt.toISOString(),
        }
      : null,
  })
}
