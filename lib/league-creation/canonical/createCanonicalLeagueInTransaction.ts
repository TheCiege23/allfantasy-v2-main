import { resolveNativePickYears } from '@/lib/league-trade-engine/nativePickYears'
import { randomInt } from 'node:crypto'
import { pirateBaseFromSetup, PIRATE_TEAM_COUNT_OPTIONS } from '@/lib/pirate/creation'
import { isKothCreateConcept, kothStartingBonus } from '@/lib/king-of-the-hill/creation'
import { kothBestBallSettings } from '@/lib/king-of-the-hill/bestBall'
import { KOTH_RULES_KEY, KOTH_VARIANT, isKothBaseFormat, normalizeKingOfTheHillRules } from '@/lib/king-of-the-hill/rules'
import { isPirateProtectionLimit, newPirateLeagueRuleSettings } from '@/lib/pirate/rules'
import { LEAGUE_LOCAL_WAIVER_CLEAR_KEY, defaultLocalWaiverClear, engineScheduleFromLocalClear } from '@/lib/waivers/leagueLocalWaiverClock'
import { isSurvivorReleaseConcept, isSurvivorReleaseRestricted, SURVIVOR_RESERVED_RELEASE_SETTING } from '@/lib/survivor/reservedRelease'
import { careerXpLevel, decideCareerJoin } from '@/lib/league-join/careerJoinGate'
import { readSurvivorLateSeasonSettings, withNewLeagueLateSeasonDefaults } from '@/lib/survivor/lateSeasonSettings'
import { ODD_TEAM_MEDIAN_LEAGUE_TYPES, defaultMedianGameFor } from '@/lib/league/oddTeamLeagues'
import { buildSurvivorSettingsSnapshotPatch, buildSurvivorLeagueColumnPatch, normalizeSurvivorFoundationSettings } from '@/lib/survivor/normalizeSurvivorSettings'
import { buildSurvivorFullSeasonPlan, readSurvivorFullSeasonPlan } from '@/lib/survivor/survivorFullSeasonPlan'
import { isSurvivorTwistPresetId, SURVIVOR_TWIST_PRESET_DEFAULT, SURVIVOR_TWIST_PRESET_SETTING, survivorTwistFoundationPatch } from '@/lib/survivor/survivorTwistPresets'
import { withPlayoffStartWeekCopies } from '@/lib/playoff-settings/playoffStartWeekCopies'
import { isSurvivorPlanSport } from '@/lib/survivor/survivorPlanCalendar'
import { readSurvivorEntryFee, survivorDuesTrackerSeed } from '@/lib/survivor/survivorCreationAvailability'
import { buildScoringFromPresetId, isNativeCategoryScoringPreset, isScoringPresetValidForContext } from '@/lib/league-creation-preset/scoring-presets'
import { tournamentRoundEnds } from '@/lib/bestball/tournamentCalendar'
import { resolveLeagueCreationSeason } from '@/lib/season-week/leagueCreationSeason'
/**
 * Single-transaction canonical league creation (concept-first preset pipeline).
 * Mirrors redraft shell: League + settings + commissioner + draft + homepage + slots + draft session.
 */

import { resolveGuillotineEndgame } from '@/lib/guillotine/endgameRules'
import { randomUUID } from 'crypto'
import { resolveDynastyCreationRoster } from './dynastyCreationRoster'
import type { LeagueFormatId } from '@/lib/league/format-engine'
import { Prisma } from '@prisma/client'
import type { LeagueSport } from '@prisma/client'
import { DEFAULT_STARTUP_CAP_BY_SPORT, DEFAULT_CAP_GROWTH_BY_SPORT, DEFAULT_CONTRACT_MAX_YEARS_BY_SPORT, DEFAULT_ROOKIE_CONTRACT_YEARS_BY_SPORT, DEFAULT_ROLLOVER_MAX_BY_SPORT } from '@/lib/salary-cap/constants'
import { SETTINGS_SNAPSHOT_VERSION } from '@/lib/league-contract/types'
import { buildPostCreateLeagueHomeHref } from '@/lib/league/post-create-navigation'
import { getRedraftSportIntegration } from '@/lib/redraft-creation/sport-config'
import type { SoccerPipeline } from '@/lib/redraft-creation/sport-config'
import { soccerPipelineToPrismaVariant } from '@/lib/redraft-creation/create-redraft-league'
import { getGuillotineSportConfig } from '@/lib/guillotine/sportConfig'
import { guillotineCalendarFit, planGuillotineChopSchedule } from '@/lib/guillotine/calendarFit'
import { guillotineConfigDefaults } from '@/lib/guillotine/nativeGuillySetup'
import { PERIOD_WEEKS_KEY, readPeriodWeeks, supportsTwoWeekPeriods } from '@/lib/guillotine/eliminationPeriods'
import { DAILY_WAIVER_DAYS, GUILLOTINE_MODE_KEY } from '@/lib/guillotine/wipeout'
import { BYE_DAY_KEY, byeDaySettingFor, supportsByeDay } from '@/lib/guillotine/byeDay'
import { ADVANCED_KEY, readAdvanced } from '@/lib/guillotine/chopSchedule'
import { guillotineCreationDefaults, type GuillotineCreationChoices } from '@/lib/guillotine/sportCreationDefaults'
import { CHOP_SCORING_KEY } from '@/lib/guillotine/rotoChop'
import type { PresetEngineOutput } from '@/lib/league-creation/canonical/types'
import type { ValidatedCreateLeagueBody } from '@/lib/league-creation/canonical/validateCreateLeague'
import { mapCanonicalDraftTypeToEngineCore } from '@/lib/draft-types/draftTypeRegistry'
import { mapKeeperCreationFromWizard } from '@/lib/keeper/mapKeeperCreationFromWizard'
import { supportsIdpLeagueSport } from '@/lib/sport-scope'
import { isValidIanaTimeZone, toUtc } from '@/lib/timezone'
import { normalizeBestBallSettings } from '@/lib/bestball/rules'
import { bestBallSettingsHaveNoPlayoffs } from '@/lib/bestball/noPlayoffSeason'
import { GUILLOTINE_BEST_BALL_KEY } from '@/lib/guillotine/guillotineBestBall'
import { dynastyBestBallSettings } from '@/lib/dynasty/dynastyBestBall'
import { LEAGUE_CUSTOM_SKIN_SETTINGS_KEY, isLeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import { POSITION_LIMITS_SETTINGS_KEY, hasPositionLimits, parsePositionLimits } from '@/lib/league/positionLimits'
import { newLeagueStoredType } from '@/lib/league-creation/newLeagueRoster'
import { syncSavedLayoutCopies } from '@/lib/roster-engine/syncSavedLayoutCopies'
import { getLeagueDefaults as getFoundationLeagueDefaults } from '@/lib/league-defaults/getLeagueDefaults'
import { ncaafPlayoffWindow } from '@/lib/league-defaults/ncaafPlayoffWindow'
import { applyPlayoffShapeToSettings, redraftPlayoffShapeFor } from '@/lib/league-defaults/redraftPlayoffFit'
import { readChampionshipLength } from '@/lib/playoff-runtime/playoffRoundWeeks'
import { dynastyDefaultRegularSeasonWeeksFor } from '@/lib/dynasty-core/constants'
import { defaultProcessingDaysList } from '@/lib/waiver-wire/free-agent-unlock'
import { leagueTaxiRulesForEligibilityYears } from '@/lib/taxi/taxiEligibilitySync'
import { defaultTradeDeadlineWeek } from '@/lib/trade-deadline/tradeDeadlineDefaults'
import { maxPlayoffStartWeekFor } from '@/lib/redraft/regularSeasonCap'
import { planStartupDrafts, STARTUP_COLLEGE_DRAFT_SETTINGS_KEY, supportsSeparateStartupDrafts } from '@/lib/draft-defaults/startupCollegeDraft'
import { planSplitStartup, STARTUP_ROOKIE_DRAFT_SETTINGS_KEY, STARTUP_VETERAN_DRAFT_LABEL, wantsSplitStartup } from '@/lib/draft-defaults/startupRookieDraft'
import { dailyLineupTablesExist, defaultsToDailyLineups, lineupModesForSport, lockInTablesExist, parseLineupMode, withLineupMode } from '@/lib/redraft/lineupModeSwitch'
import { DEVY_COLLEGE_SCORING_KEY } from '@/lib/c2c/collegeLineupLeague'
import { planCollegeSidePatch } from '@/lib/c2c/campusSeason/collegeSideSettings'
import { sportOffersTePremium } from '@/lib/nfl-scoring/nflScoringSeedForCreate'
import { STARTUP_TAXI_ROUNDS_KEY } from '@/lib/taxi/startupTaxiRounds'
import { DEFAULT_DEVY_SLOTS_NBA, DEFAULT_TAXI_NBA } from '@/lib/devy/constants'
import { newLeagueRosterSlots } from '@/lib/bestball/poolCapacity'
import { startupDraftSeatsFromSlotMap } from '@/lib/draft/draftSettingsPolicy'

type Tx = Prisma.TransactionClient

/**
 * A bracket cannot seat more teams than the league has managers, and an odd bracket leaves a seed
 * the generator cannot pair. Values under 2 are opt-outs (guillotine 1, survivor 0), kept as set.
 */
function fitPlayoffTeamsToLeague(value: number | null | undefined, managerCount: number): number | null {
  if (value == null) return null
  const requested = Number(value)
  if (!Number.isFinite(requested)) return null
  if (requested < 2) return Math.floor(requested)
  const seats = Math.max(2, Math.floor(managerCount) || 2)
  const fitted = Math.min(Math.floor(requested), seats)
  return fitted % 2 === 0 ? fitted : fitted - 1
}

function secondsToPickTimerPreset(sec: number): string {
  const presets: [string, number][] = [
    ['30s', 30],
    ['60s', 60],
    ['90s', 90],
    ['120s', 120],
    ['300s', 300],
    ['600s', 600],
  ]
  let best = '120s'
  let bestDiff = Infinity
  for (const [k, v] of presets) {
    const d = Math.abs(v - sec)
    if (d < bestDiff) {
      bestDiff = d
      best = k
    }
  }
  return best
}

async function uniqueJoinCode(tx: Tx): Promise<string> {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  for (let attempt = 0; attempt < 12; attempt++) {
    let code = ''
    // A join code admits whoever holds it, so it comes from the CSPRNG, not Math.random (work order §7.9).
    for (let i = 0; i < 8; i++) code += chars[randomInt(chars.length)]
    try {
      const clash = await tx.league.findFirst({ where: { joinCode: code }, select: { id: true } })
      if (!clash) return code
    } catch (e) {
      console.warn('[uniqueJoinCode:canonical] joinCode query failed:', (e as Error).message?.slice(0, 100))
      return code
    }
  }
  throw new Error('Unable to generate join code')
}

function leagueModeColumns(formatId: LeagueFormatId): Partial<Prisma.LeagueUncheckedCreateInput> {
  const isDynasty = formatId === 'dynasty' || formatId === 'devy' || formatId === 'c2c' || formatId === 'salary_cap'
  return {
    isDynasty,
    // 🛑 `draftPickTrading` defaults to false, and nothing at create set it — so every native dynasty
    // league refused future-pick trades (PICK_TRADING_BLOCKED) until a commissioner found the toggle.
    // A league that holds a rookie draft every year trades its picks by default; the commissioner can
    // still switch it off. A redraft league trades its current draft's picks by default too (future
    // picks are refused there by the trade engine). Guillotine too (owner, 2026-11-28: "turn it on for guillotine
    // too"): it drafts like redraft. Keeper and the other specialty formats stay off.
    draftPickTrading: isDynasty || formatId === 'redraft' || formatId === 'guillotine',
    bestBallMode: formatId === 'best_ball',
    guillotineMode: formatId === 'guillotine',
    survivorMode: formatId === 'survivor',
  }
}

function resolvePreferredManagerName(input: {
  username?: string | null
  displayName?: string | null
  email?: string | null
}): string {
  const username = input.username?.trim()
  if (username) return username

  const displayName = input.displayName?.trim()
  if (displayName) return displayName

  return 'AllFantasy Manager'
}

function readNumber(
  source: Record<string, unknown> | null | undefined,
  key: string,
  fallback: number
): number {
  const value = source?.[key]
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function readString(
  source: Record<string, unknown> | null | undefined,
  key: string,
  fallback: string
): string {
  const value = source?.[key]
  return typeof value === 'string' && value.trim().length > 0 ? value : fallback
}

/**
 * Unlike `readNumber`, preserves an absent value as `null` rather than a fallback number.
 * `League.rosterSize` is a nullable column precisely so "we don't know" can be recorded honestly
 * instead of as a guessed default that reads as a real, commissioner-set roster size.
 */
function readNullableNumber(
  source: Record<string, unknown> | null | undefined,
  key: string,
): number | null {
  const value = source?.[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function buildOpenTeamName(slotNumber: number): string {
  return `Open Team ${slotNumber}`
}

type CanonicalCreateTransactionResult = {
  leagueId: string
  homepageUrl: string
  inviteUrl: string
}

/** The league invite link's claim limit: every team twice over (replaced managers rejoin), never under 50. */
export function inviteMaxUsesFor(teamCount: number): number {
  const n = Number.isFinite(teamCount) && teamCount > 0 ? Math.floor(teamCount) : 0
  return Math.max(50, n * 2)
}

/** The C2C standings model a new league starts with. NBA C2C scoring requires unified. */
function c2cStandingsModelFor(sport: string, requested: unknown): string {
  if (String(sport).toUpperCase() === 'NBA') return requested === 'separate' ? 'separate' : 'unified'
  if (String(sport).toUpperCase() !== 'NFL') return 'unified'
  return requested === 'unified' || requested === 'hybrid' ? requested : 'separate'
}

/** The formats whose new leagues start with the dynasty trade-deadline default (below). */
const DYNASTY_FAMILY_FORMATS: ReadonlySet<string> = new Set(['dynasty', 'devy', 'c2c'])

export async function createCanonicalLeagueInTransaction(
  tx: Tx,
  appUserId: string,
  body: ValidatedCreateLeagueBody,
  engine: PresetEngineOutput,
  log?: (event: string, payload: Record<string, unknown>) => void,
  serverContext?: { tenantId: string; season: number },
): Promise<CanonicalCreateTransactionResult> {
  const sport = body.sport as LeagueSport
  const soccerPipeline = (body.soccerPipeline ?? null) as SoccerPipeline | null
  const integration = getRedraftSportIntegration(sport, soccerPipeline)
  const soccerPrismaVariant = soccerPipelineToPrismaVariant(sport, soccerPipeline)

  const resolution = engine.formatResolution
  const formatId = engine.leagueFormatId as LeagueFormatId
  const pirateBase = formatId === 'pirate' ? pirateBaseFromSetup(body.conceptSetup?.pirate) : null
  const storedLeagueType = newLeagueStoredType(formatId, body.conceptSetup)
  if (pirateBase) {
    if (!PIRATE_TEAM_COUNT_OPTIONS[sport].includes(body.teamCount)) throw new Error('This team count is outside the Pirate range for the selected sport.')
    const selected = body.conceptSetup?.pirate
    if (selected && typeof selected === 'object' && 'protectionLimit' in selected &&
        !isPirateProtectionLimit(Number(selected.protectionLimit))) {
      throw new Error('Choose a Pirate protection limit from 2 to 5.')
    }
  }
  const draftDefaults = resolution.draftDefaults
  const waiverDefaults = resolution.waiverDefaults as {
    waiver_type: string
    processing_days?: number[]
    processing_time_utc?: string | null
    max_claims_per_period?: number | null
    FAAB_budget_default?: number | null
    claim_priority_behavior?: string
    game_lock_behavior?: string
    free_agent_unlock_behavior?: string
  }

  /*
   * King of the Hill (lib/king-of-the-hill/): the league is the Redraft or Keeper league `formatId` names,
   * with the crown rules stored beside it. Every rule is normalized here, so the stored copy holds the
   * defaults for whatever the request left out (the sport's own bonus, the matchup rule, three players, no
   * releases in the playoffs) and the league plays by exactly what its rules page shows.
   */
  const kingOfTheHillRules = isKothCreateConcept(body.concept) && isKothBaseFormat(formatId)
    ? normalizeKingOfTheHillRules({ crownBonus: kothStartingBonus(sport), ...(body.conceptSetup?.[KOTH_RULES_KEY] as Record<string, unknown> | undefined), baseFormat: formatId })
    : null
  if (kingOfTheHillRules) {
    // A dethroned King's players go to waivers for the league to bid on, so the league runs FAAB. Redraft and
    // Keeper already default to FAAB in every sport (getWaiverDefaults), so today this changes nothing: it
    // pins the rule here, where the crown is, so a later change to a sport's default cannot quietly put a
    // King of the Hill league on rolling waivers. koth-create-db.test.ts fails if creation writes anything else.
    waiverDefaults.waiver_type = 'faab'
    if (typeof waiverDefaults.FAAB_budget_default !== 'number' || waiverDefaults.FAAB_budget_default <= 0) waiverDefaults.FAAB_budget_default = 100
  }

  const coreDraft = mapCanonicalDraftTypeToEngineCore(body.draftType)
  const capSetup = formatId === 'salary_cap' ? body.conceptSetup : null
  const startupCap = readNumber(capSetup, 'totalCap', DEFAULT_STARTUP_CAP_BY_SPORT[sport] ?? 250)
  const auctionHoldback = coreDraft === 'auction' ? readNumber(capSetup, 'auctionHoldback', 50) : 0
  const isOffline = body.draftType.toLowerCase() === 'offline'
  const isAuto = body.draftType.toLowerCase() === 'auto'
  const bestBallSettings =
    storedLeagueType === 'best_ball'
      ? normalizeBestBallSettings({
          newLeague: true,
          teamCount: body.teamCount,
          sport,
          conceptSetup: pirateBase === 'best_ball'
            ? { bestBall: { scoringPeriod: 'weekly', matchupFormat: 'h2h', playoffFormat: 'bracket',
                contestStructure: 'season_long', tradesEnabled: true, waiversEnabled: true, tournamentEnabled: false } }
            : (body.conceptSetup ?? null) as Record<string, unknown> | null,
          draftType: body.draftType,
          timezone: body.timezone ?? null,
          language: body.language ?? null,
        })
      : null
  /*
   * 🛑 "NO PLAYOFFS" MUST SAVE NO PLAYOFFS. The normalizer keeps `playoffFormat: 'none'` beside the
   * team count it was given (6 by default), and that 6 reached League.playoffTeams and the playoff start
   * week below — so a season-long league was built a bracket it said it did not have. Either signal
   * (format none, or 0 teams) is no playoffs, saved one way everywhere; the season engine then crowns
   * the regular-season leader (lib/bestball/noPlayoffSeason.ts). A tournament's rounds are its
   * post-season and are untouched.
   */
  const bestBallNoPlayoffs = bestBallSettings != null && bestBallSettingsHaveNoPlayoffs(bestBallSettings)
  if (bestBallSettings && bestBallNoPlayoffs) {
    bestBallSettings.playoffTeams = 0
    bestBallSettings.playoffFormat = 'none'
  }
  const foundationDefaults = getFoundationLeagueDefaults({
    sport,
    format: storedLeagueType,
    draftType: body.draftType,
    managerCount: body.teamCount,
    scoringPreset: body.scoringPreset,
  })
  if ((sport === 'MLB' || sport === 'NHL') && isNativeCategoryScoringPreset(sport, body.scoringPreset)) {
    const ctx = { sport, leagueType: formatId as any, idpSelected: false }
    if (!isScoringPresetValidForContext(body.scoringPreset!, ctx)) throw new Error(`${sport} category scoring requires redraft, dynasty or keeper.`)
    Object.assign(foundationDefaults.scoringSettings, buildScoringFromPresetId(body.scoringPreset!, ctx).scoringSettings)
  }
  // The lock a category league uses when its lineups are WEEKLY: the whole lineup, at the week's first game. New ones
  // start daily (owner, 2027-01-02; the lineup mode is written below), which reads the daily lock instead.
  if (
    (sport === 'NBA' && foundationDefaults.scoringSettings.scoringMode === 'h2h_category') ||
    (sport === 'NHL' && ['h2h_category', 'roto'].includes(String(foundationDefaults.scoringSettings.scoringMode)))
  ) {
    Object.assign(foundationDefaults.scoringSettings, { lineupLockType: 'first_game_of_week' })
    foundationDefaults.scheduleSettings.lineupLockType = 'first_game_of_week'
  }
  if (foundationDefaults.scoringSettings.scoringMode === 'roto') Object.assign(foundationDefaults.playoffSettings, { playoffTeams: 0, playoff_team_count: 0, playoffStartWeek: null, playoff_start_week: null, seedingRule: 'points_only' })
  const managerCount = foundationDefaults.managerCount
  const draftSettings = foundationDefaults.draftSettings
  const dynastySetup = formatId === 'dynasty' ? body.conceptSetup ?? {} : {}
  /*
   * A Devy or C2C startup is as long as the roster this league will save has seats (startupDraftSeats), never a preset's
   * own count: football Devy's preset said 21 rounds for 22 pro spots, and C2C had no count of its own at all, so it
   * drafted a redraft roster. Two drafts fill the pro seats, then the college ones; one merged draft fills both. Counted
   * here, before anything stores a round count. A college-sport Devy league runs one draft for its active roster
   * (`startupCapacity`, lib/draft/computedDraftRounds.ts).
   */
  const twoSided = supportsSeparateStartupDrafts(formatId, sport)
  // An IDP league drafts its defenders too, so its first draft is as long as the lineup it will save (lib/idp/idpLineup.ts).
  const idpSlots = resolution.modifiers.includes('idp') && supportsIdpLeagueSport(sport) ? newLeagueRosterSlots(sport, 'idp') : null
  const savedSlots = idpSlots ?? (twoSided || (formatId === 'devy' && sport === 'NCAAF') ? newLeagueRosterSlots(sport, formatId) : null)
  const startupSeats = savedSlots ? startupDraftSeatsFromSlotMap(savedSlots) : null
  const startupSetup = (body.conceptSetup ?? {}) as Record<string, unknown>
  const mergedStartup = startupSetup.mergedCollegeDraft === true || startupSetup.startupFormat === 'merged'
  const startupPlan = twoSided && startupSeats
    ? planStartupDrafts({
        format: formatId === 'c2c' ? 'c2c' : 'devy',
        seats: startupSeats,
        devyConfig: (draftSettings.devyConfig as Record<string, unknown> | null | undefined) ?? null,
        c2cConfig: (draftSettings.c2cConfig as Record<string, unknown> | null | undefined) ?? null,
        merged: mergedStartup,
      })
    : null
  const draftRounds = startupPlan?.first.rounds ?? startupSeats?.pro ??
    readNumber(dynastySetup, 'startupRosterDepth', readNumber(draftSettings, 'rounds', draftDefaults.rounds_default))
  if (startupSeats) foundationDefaults.draftSettings.rounds = draftRounds
  if (startupPlan) Object.assign(foundationDefaults.draftSettings, { devyConfig: startupPlan.first.devyConfig, c2cConfig: startupPlan.first.c2cConfig })
  if (idpSlots) {
    const roster = foundationDefaults.rosterSettings
    foundationDefaults.rosterSettings = syncSavedLayoutCopies(sport, { rosterSettings: roster }, idpSlots).rosterSettings as typeof roster
  }
  if (formatId === 'dynasty') {
    const roster = resolveDynastyCreationRoster(sport, dynastySetup, body.scoringPreset)
    Object.assign(foundationDefaults.rosterSettings, {
      starter_slots: roster.starters, starterSlots: roster.starters,
      rosterSlots: Object.values(roster.starters).reduce((sum, count) => sum + count, 0),
      benchSlots: roster.benchSlots, irSlots: roster.irSlots, taxiSlots: roster.taxiSlots,
      totalRosterSlots: roster.totalRosterSlots,
    })
    if (typeof dynastySetup.regularSeasonWeeks === 'number') {
      foundationDefaults.playoffSettings.playoffStartWeek = dynastySetup.regularSeasonWeeks + 1
      foundationDefaults.playoffSettings.playoff_start_week = dynastySetup.regularSeasonWeeks + 1
    }
    if (typeof dynastySetup.playoffTeamCount === 'number') {
      foundationDefaults.playoffSettings.playoffTeams = dynastySetup.playoffTeamCount
      foundationDefaults.playoffSettings.playoff_team_count = dynastySetup.playoffTeamCount
    }
    foundationDefaults.draftSettings.rounds = draftRounds
    foundationDefaults.waiverSettings.waiverType = dynastySetup.waiverTypeRecommended ?? foundationDefaults.waiverSettings.waiverType
    foundationDefaults.waiverSettings.waiver_type = foundationDefaults.waiverSettings.waiverType
    if (typeof dynastySetup.waiverTypeRecommended === 'string') waiverDefaults.waiver_type = dynastySetup.waiverTypeRecommended
  }
  /*
   * The FAAB budget the commissioner typed on the create form (lib/create-league-v2/faabBudget.ts), in EVERY format
   * that starts on FAAB. Only a dynasty league read it before; every other league was created on its format's default
   * whatever was sent. Checked in validateCreateLeague. A league that does not bid keeps its own defaults, except
   * dynasty, which has always kept the budget it was sent for a later switch to FAAB.
   */
  const typedFaabBudget = body.conceptSetup?.faabBudget
  if (typeof typedFaabBudget === 'number' && (waiverDefaults.waiver_type === 'faab' || formatId === 'dynasty')) {
    waiverDefaults.FAAB_budget_default = typedFaabBudget
    foundationDefaults.waiverSettings.faabBudget = typedFaabBudget
    foundationDefaults.waiverSettings.FAAB_budget_default = typedFaabBudget
  }
  const timerSeconds = readNumber(draftSettings, 'timerSeconds', draftDefaults.timer_seconds_default ?? 90)
  const pickTimerPreset = secondsToPickTimerPreset(timerSeconds)
  // Reversal at any round, chosen at create (owner 2026-12-03: "snake with 3RR–7RR"). `reversalRound` 3 is 3RR,
  // 7 is 7RR; the draft engine already reads it (lib/draft-order/pickOrder.ts). A round outside 2..rounds is ignored.
  const requestedReversalRound = (() => {
    const n = Number(body.conceptSetup?.reversalRound)
    return Number.isInteger(n) && n >= 2 && n <= Math.max(2, draftRounds) ? n : null
  })()
  const thirdRoundReversal = coreDraft === 'snake' &&
    (requestedReversalRound != null || (bestBallSettings?.thirdRoundReversal ?? body.conceptSetup?.thirdRoundReversal === true))
  const reversalRound = thirdRoundReversal ? requestedReversalRound : null

  const tradeReview =
    bestBallSettings && !bestBallSettings.tradesEnabled
      ? 'none'
      : body.tradeReviewMode === 'none'
        ? 'instant'
        : body.tradeReviewMode ?? 'commissioner'

  log?.('canonical_transaction_start', { appUserId, sport, formatId })

  const [userProfile, appUser] = await Promise.all([
    tx.userProfile.findUnique({
      where: { userId: appUserId },
      select: { displayName: true, xpLevel: true, xpTotal: true },
    }),
    tx.appUser.findUnique({
      where: { id: appUserId },
      select: { username: true, email: true },
    }),
  ])

  const managerName = resolvePreferredManagerName({
    username: appUser?.username,
    displayName: userProfile?.displayName,
    email: appUser?.email,
  })
  const creatorRankLevel = careerXpLevel(userProfile)
  const { band: [minRankLevel, maxRankLevel] } = decideCareerJoin(creatorRankLevel, creatorRankLevel)

  /*
   * 🛑 NCAAF PLAYOFFS END ON WEEK 13 — see lib/league-defaults/ncaafPlayoffWindow.ts. Every NCAAF
   * format started its bracket at week 13, so finals landed on conference-championship week (14) or
   * Army-Navy week (15), where nearly nobody plays. Decided here, once the bracket size is final,
   * because the start depends on it (4 teams -> 12, 6 -> 11), and applied to every copy the league
   * stores: the playoff settings (-> League.playoffStartWeek), best ball's regular-season length,
   * and dynasty's regular-season weeks. A dynasty commissioner's explicit season length still wins,
   * and guillotine and tournaments have no bracket to place.
   */
  let ncaafRegularSeasonEndWeek: number | null = null
  if (
    sport === 'NCAAF' &&
    formatId !== 'guillotine' &&
    bestBallSettings?.contestStructure !== 'tournament' &&
    typeof dynastySetup.regularSeasonWeeks !== 'number'
  ) {
    const bracketTeams = fitPlayoffTeamsToLeague(
      typeof dynastySetup.playoffTeamCount === 'number'
        ? dynastySetup.playoffTeamCount
        : bestBallSettings?.playoffTeams ?? readNumber(foundationDefaults.playoffSettings, 'playoffTeams', 6),
      managerCount,
    )
    const window = ncaafPlayoffWindow(bracketTeams ?? 0, readNumber(foundationDefaults.playoffSettings, 'playoffWeeksPerRound', 1))
    if (window) {
      Object.assign(foundationDefaults.playoffSettings, {
        playoffStartWeek: window.playoffStartWeek,
        playoff_start_week: window.playoffStartWeek,
        regularSeasonEndWeek: window.regularSeasonEndWeek,
        championshipWeek: window.championshipWeek,
      })
      if (bestBallSettings && bestBallSettings.playoffTeams > 0) bestBallSettings.regularSeasonLength = window.regularSeasonEndWeek
      ncaafRegularSeasonEndWeek = window.regularSeasonEndWeek
    }
  }

  const collegeSetup = body.conceptSetup ?? {}
  const separateCollege = (sport === 'NFL' && formatId === 'devy' && collegeSetup.devyCollegeScoring !== false) ||
    (formatId === 'c2c' && c2cStandingsModelFor(sport, collegeSetup.standingsModel) === 'separate')
  const hasCollegeSchedule = collegeSetup.collegeRegularSeasonWeeks !== undefined || collegeSetup.collegePlayoffTeams !== undefined
  const collegeSchedule = separateCollege && hasCollegeSchedule ? planCollegeSidePatch({
    kind: formatId === 'devy' ? 'devy' : 'c2c',
    teamCount: managerCount,
    seasonCreated: false,
    basketball: sport === 'NBA',
    patch: { regularSeasonWeeks: collegeSetup.collegeRegularSeasonWeeks, playoffTeams: collegeSetup.collegePlayoffTeams },
  }) : null
  if (collegeSchedule && !collegeSchedule.ok) throw new Error(collegeSchedule.error)

  const mergedSettings: Record<string, unknown> = {
    ...engine.settingsSnapshot,
    scoring_mode: foundationDefaults.scoringSettings.scoringMode ?? 'points',
    category_preset_id: foundationDefaults.scoringSettings.categoryPresetId ?? null,
    category_record_mode: foundationDefaults.scoringSettings.categoryRecordMode ?? 'most',
    league_type: storedLeagueType,
    leagueType: storedLeagueType,
    sport_type: sport,
    trade_review_mode: tradeReview,
    requested_draft_type: body.draftType,
    ...(formatId === 'salary_cap' ? { total_cap: startupCap, totalCap: startupCap, salary_cap_startup_cap: startupCap, auction_holdback: auctionHoldback, auction_budget_per_team: startupCap - auctionHoldback } : {}),
    ...(foundationDefaults.scoringSettings.scoringMode !== 'points' && (sport === 'MLB' || sport === 'NBA' || sport === 'NHL') ? {sportConfig:{...((engine.settingsSnapshot.sportConfig as Record<string,unknown>)??{}),lineupLockType:'first_game_of_week'}} : {}),
    canonical_draft_mode: body.draftType,
    third_round_reversal: thirdRoundReversal,
    draft_third_round_reversal: thirdRoundReversal,
    draft_reversal_round: reversalRound,
    draftSettings: { ...engine.settingsSnapshot.draftSettings, rounds: draftRounds, thirdRoundReversal },
    ...(startupSeats ? { draft_rounds: draftRounds } : {}),
    // Owner's decision, 2026-11-24: a new NFL devy league's college lineup scores, as its own college season
    // (lib/c2c/collegeLineupLeague.ts). A league made before this stays stash-only until its commissioner opts in.
    ...(formatId === 'devy' && sport === 'NFL' ? { [DEVY_COLLEGE_SCORING_KEY]: separateCollege } : {}),
    ...(collegeSchedule?.ok ? collegeSchedule.settingsPatch : {}),
    ...(formatId === 'dynasty' ? {
      starter_slots: foundationDefaults.rosterSettings.starter_slots,
      bench_slots: foundationDefaults.rosterSettings.benchSlots,
      ir_slots: foundationDefaults.rosterSettings.irSlots,
      taxi_slots: foundationDefaults.rosterSettings.taxiSlots,
      regular_season_weeks: dynastySetup.regularSeasonWeeks,
      playoff_team_count: dynastySetup.playoffTeamCount,
      rosterSettings: foundationDefaults.rosterSettings,
      waiverSettings: foundationDefaults.waiverSettings,
      playoffSettings: foundationDefaults.playoffSettings,
    } : {}),
    language: body.language ?? 'en',
    default_team_count: managerCount,
    foundation_defaults: {
      roster: foundationDefaults.rosterSettings,
      scoring: foundationDefaults.scoringSettings,
      draft: foundationDefaults.draftSettings,
      waiver: foundationDefaults.waiverSettings,
      playoff: foundationDefaults.playoffSettings,
      schedule: foundationDefaults.scheduleSettings,
      redraftContract: foundationDefaults.redraftContract ?? undefined,
      keeperContract: foundationDefaults.keeperContract ?? undefined,
      devyContract: foundationDefaults.devyContract ?? undefined,
      keeperPolicy: foundationDefaults.keeperPolicy ?? undefined,
      devySettings: foundationDefaults.devySettings ?? undefined,
      devyConfig: foundationDefaults.devyConfig ?? undefined,
      playerPoolRules: foundationDefaults.playerPoolRules ?? undefined,
      proPlayerPoolRules: foundationDefaults.proPlayerPoolRules ?? undefined,
      devyPlayerPoolRules: foundationDefaults.devyPlayerPoolRules ?? undefined,
      rookiePlayerPoolRules: foundationDefaults.rookiePlayerPoolRules ?? undefined,
      tabsEnabled: foundationDefaults.tabsEnabled ?? undefined,
      mockDraftRules: foundationDefaults.mockDraftRules ?? undefined,
      liveDraftRules: foundationDefaults.liveDraftRules ?? undefined,
      tradeSettings: foundationDefaults.tradeSettings ?? undefined,
      conceptPreset: foundationDefaults.conceptPreset,
    },
    soccer_pipeline: sport === 'SOCCER' ? soccerPipeline : undefined,
    canonical_creation_source: 'post_api_leagues_v1',
    // The request's setup is kept as sent (the snapshot above); the crown rules in it are replaced by the complete,
    // normalized set, so the league's own record never has a missing rule or a base the league was not built on.
    ...(kingOfTheHillRules ? { conceptSetup: { ...(body.conceptSetup ?? {}), [KOTH_RULES_KEY]: kingOfTheHillRules } } : {}),
    // Both stored copies of the Pirate rules, checked: see `newPirateLeagueRuleSettings` for why one was not enough.
    ...(pirateBase ? newPirateLeagueRuleSettings({ conceptSetup: body.conceptSetup, conceptRules: engine.settingsSnapshot.conceptRules, baseFormat: pirateBase }) : {}),
    constitution_request: {
      requestedAt: new Date().toISOString(),
      notes: '',
    },
    best_ball_settings: bestBallSettings ?? undefined,
    league_finder_rank_window: {
      creatorRankLevel,
      minRankLevel,
      maxRankLevel,
    },
  }

  // Every copy of the lineup the preset wrote says the plain Redraft one; the Team screen reads these first.
  if (idpSlots) {
    const seats = Object.entries(idpSlots).reduce((sum, [slot, count]) => (slot === 'IR' ? sum : sum + count), 0)
    Object.assign(mergedSettings, syncSavedLayoutCopies(sport, mergedSettings, idpSlots), { roster_size: seats, rosterSize: seats })
  }

  if (bestBallNoPlayoffs) {
    mergedSettings.playoff_team_count = 0
    mergedSettings.playoffSettings = { ...foundationDefaults.playoffSettings, playoffTeams: 0, playoff_team_count: 0, playoffStartWeek: null, playoff_start_week: null, ...(bestBallSettings!.matchupFormat === 'cumulative' ? { seedingRule: 'points_only' } : {}) }
  }

  if (bestBallSettings?.contestStructure === 'tournament') {
    const end = tournamentRoundEnds(bestBallSettings).at(-1)!
    mergedSettings.playoff_team_count = 0
    mergedSettings.playoffSettings = { ...foundationDefaults.playoffSettings, playoff_team_count: 0, playoff_start_week: end + 1 }
  }

  /*
   * HOW LINEUPS WORK: what the commissioner picked on the create screen (`conceptSetup.lineupMode`: daily,
   * weekly or Lock-In; validateCreatePayload already checked it), else the default. Daily is the default for a new
   * NBA, NHL, MLB or NCAAB redraft or guillotine points league, and for every category or roto league
   * (`defaultsToDailyLineups`). Written by the same helper the commissioner's switch uses, so both halves of the
   * daily gate land together. Only new leagues — nothing here touches one that exists. Without the per-day tables
   * a daily league fails every lineup save (P2021), so it stays weekly until the migration is applied, exactly as
   * the switch refuses daily then. A dynasty best ball league sets its own lineups, so it has no mode to pick.
   */
  const lineupsSetThemselves = formatId === 'dynasty' && body.conceptSetup?.dynastyBestBall === true
  const pickedLineupMode = parseLineupMode(body.conceptSetup?.lineupMode)
  const lineupMode = lineupsSetThemselves
    ? null
    : pickedLineupMode && lineupModesForSport(sport).includes(pickedLineupMode)
      ? pickedLineupMode
      : defaultsToDailyLineups({ sport, leagueType: formatId, scoringMode: String(mergedSettings.scoring_mode ?? 'points') })
        ? 'daily'
        : null
  if (
    lineupMode &&
    (lineupMode === 'weekly' || (await dailyLineupTablesExist(tx))) &&
    (lineupMode !== 'lock_in' || (await lockInTablesExist(tx)))
  ) {
    const sportConfig = mergedSettings.sportConfig
    mergedSettings.sportConfig = withLineupMode(
      sportConfig && typeof sportConfig === 'object' && !Array.isArray(sportConfig) ? (sportConfig as Record<string, unknown>) : {},
      lineupMode,
    )
  }

  // The concept choice must replace the preset's inherited standings mode before bootstrap.
  if (bestBallSettings && (bestBallSettings.matchupFormat === 'cumulative' || bestBallSettings.playoffFormat === 'advancement')) {
    const structure = mergedSettings.playoff_structure
    mergedSettings.playoff_structure = {
      ...(structure && typeof structure === 'object' && !Array.isArray(structure) ? structure : {}),
      seeding_rules: 'points_only',
    }
  }
  const keeperBootstrap =
    storedLeagueType === 'keeper'
      ? mapKeeperCreationFromWizard({
          draftType: body.draftType,
          sport,
          settings: mergedSettings,
          conceptSetup: (body.conceptSetup ?? null) as Record<string, unknown> | null,
        })
      : null
  if (keeperBootstrap) {
    mergedSettings.keeper_policy_snapshot = {
      maxKeepers: keeperBootstrap.draftKeeperConfig.maxKeepers,
      deadline: keeperBootstrap.draftKeeperConfig.deadline ?? null,
      maxKeepersPerPosition: keeperBootstrap.draftKeeperConfig.maxKeepersPerPosition ?? null,
    }
  }

  /**
   * Privacy and the invite code are written onto the league row itself, because that is where
   * everything that reads them looks. Before, the choice lived only in `conceptSetup` and the
   * finder listing — so discovery and the privacy resolver saw every league as private — and
   * `settings.inviteCode` was left unset, so the `/join?code=` link the league page shows right
   * after creation (built from this invite's token) matched no league: "invalid code" until the
   * commissioner happened to open the invite panel, which minted a different code.
   */
  const conceptSetupForPrivacy = (body.conceptSetup ?? {}) as Record<string, unknown>
  const reservedSurvivor = isSurvivorReleaseRestricted() && isSurvivorReleaseConcept(body.concept)
  const leagueVisibility: 'public' | 'private' = reservedSurvivor ? 'private' :
    bestBallSettings?.visibility === 'public' ||
    conceptSetupForPrivacy.visibility === 'public' ||
    conceptSetupForPrivacy.isPublic === true
      ? 'public'
      : 'private'
  if (reservedSurvivor) {
    mergedSettings[SURVIVOR_RESERVED_RELEASE_SETTING] = true
    mergedSettings.publicDashboard = false
  }
  const inviteToken = randomUUID()
  mergedSettings.league_privacy_visibility = leagueVisibility
  mergedSettings.inviteCode = inviteToken
  // TE premium (NFL, NCAAF): extra points per tight-end catch. The bootstrap seeds it into the sport's
  // scoring store and turns the engine's TE_PREMIUM toggle on; validateCreatePayload already checked it.
  if (sportOffersTePremium(sport) && typeof conceptSetupForPrivacy.tePremiumPoints === 'number') {
    mergedSettings.te_premium_points = conceptSetupForPrivacy.tePremiumPoints
  }
  // Waivers clear at a time in the LEAGUE'S zone (owner, 2026-11-25), daylight saving included
  // (lib/waivers/leagueLocalWaiverClock.ts). Redraft and keeper first — the anchor formats; others
  // keep the UTC schedule until they are moved deliberately.
  const leagueLocalClear =
    formatId === 'redraft' || formatId === 'keeper'
      ? defaultLocalWaiverClear({ dailyRuns: (waiverDefaults.processing_days?.length ?? 0) > 1 })
      : null
  if (leagueLocalClear) mergedSettings[LEAGUE_LOCAL_WAIVER_CLEAR_KEY] = leagueLocalClear

  const joinCode = await uniqueJoinCode(tx)
  const platformLeagueId = `manual-${randomUUID()}`
  /** Calendar season year for list badges / filters (must not rely on Prisma's static default). */
  const seasonYear = serverContext?.season ?? resolveLeagueCreationSeason(sport)

  if (formatId === 'survivor') {
    const setup = body.conceptSetup ?? {}
    const tribeCount = setup.survivorTribeCount ?? normalizeSurvivorFoundationSettings(mergedSettings).tribeCount
    // The twist preset sets the twist switches; anything the payload names itself still wins.
    const preset = isSurvivorTwistPresetId(setup.survivorTwistPreset) ? setup.survivorTwistPreset : SURVIVOR_TWIST_PRESET_DEFAULT
    const settings = normalizeSurvivorFoundationSettings({ ...mergedSettings, ...survivorTwistFoundationPatch(preset, Number(tribeCount)), ...setup, defaultTeamCount: managerCount, tribeCount })
    Object.assign(mergedSettings, buildSurvivorSettingsSnapshotPatch({ ...settings }))
    mergedSettings[SURVIVOR_TWIST_PRESET_SETTING] = preset
    // Free/paid is a label; validateCreatePayload already refused a bad amount. A paid league
    // starts with League Dues on so the commissioner can mark managers paid (dues are off-app).
    const fee = readSurvivorEntryFee(setup.survivorEntryFeeMode ?? setup.survivor_entry_fee_mode,
      setup.survivorEntryFeeAmountCents ?? setup.survivor_entry_fee_amount_cents)
    if (!('error' in fee)) {
      mergedSettings.survivor_entry_fee_mode = fee.mode
      mergedSettings.survivor_entry_fee_amount_cents = fee.amountCents
      if (fee.mode === 'paid') mergedSettings.dues_tracker = survivorDuesTrackerSeed(fee.amountCents)
    }
    // A new league defaults to the score boss (median); a missing value would read as legacy Chimmy.
    Object.assign(mergedSettings, withNewLeagueLateSeasonDefaults(mergedSettings))
  }

  if (formatId === 'survivor' && isSurvivorPlanSport(sport)) {
    const setup = body.conceptSetup ?? {}
    const draftAt = typeof setup.draftDate === 'string' && typeof setup.draftTime === 'string'
      ? toUtc(setup.draftDate, setup.draftTime, String(setup.draftTimezone ?? body.timezone ?? 'America/New_York')) : undefined
    const exileSettings = normalizeSurvivorFoundationSettings({ ...mergedSettings, ...setup })
    const plan = buildSurvivorFullSeasonPlan({ exileEnabled: exileSettings.exileIslandEnabled, exileReturnWeek: typeof setup.exileReturnWeek === 'number' || typeof setup.survivorExileReturnWeek === 'number' ? exileSettings.exileReturnWeek : undefined, finalistCount: readSurvivorLateSeasonSettings({ ...mergedSettings, ...setup }).finalistCount, sport, season: seasonYear, castSize: managerCount, draftAt,
      eliminationOverrides: setup.survivorEliminationOverrides,
      endWeek: typeof setup.survivorSeasonEndWeek === 'number' ? setup.survivorSeasonEndWeek : undefined })
    // Persist the same slots consumed by the draft, lineup, waivers, and readiness resolver. NFL
    // keeps its existing roster path; only the daily sports carry this per-sport slot record.
    if (sport === 'NBA' || sport === 'NHL' || sport === 'MLB') mergedSettings[sport.toLowerCase() + '_roster_config'] = { slots: {
      ...(foundationDefaults.rosterSettings.starter_slots as Record<string, number>),
      BN: readNumber(foundationDefaults.rosterSettings, 'benchSlots', 0),
      [sport === 'NHL' ? 'IR' : 'IL']: readNumber(foundationDefaults.rosterSettings, 'irSlots', 0),
    } }
    // Keep creation-time Exile choices consistent with the saved season calendar.
    Object.assign(mergedSettings, { exileIslandEnabled: exileSettings.exileIslandEnabled, exileReturnWeek: plan.exileReturnWeek ?? exileSettings.exileReturnWeek, exileReturnTokens: exileSettings.exileReturnTokens })
    mergedSettings.survivor_full_season_plan = plan
    mergedSettings.regular_season_weeks = plan.endWeek
    mergedSettings.playoff_team_count = 0
    mergedSettings.playoffSettings = { ...foundationDefaults.playoffSettings, playoffTeams: 0, playoff_team_count: 0, playoffStartWeek: plan.endWeek + 1 }
  }

  if (sport === 'NCAAB' && formatId === 'zombie') {
    mergedSettings.ncaab_roster_config = {
      slots: {
        ...(foundationDefaults.rosterSettings.starter_slots as Record<string, number>),
        BN: readNumber(foundationDefaults.rosterSettings, 'benchSlots', 0),
      },
    }
  }

  const isGuillotine = formatId === 'guillotine'
  const guillotineEndgame = resolveGuillotineEndgame({ settings: { ...mergedSettings, conceptSetup: body.conceptSetup } })
  if (isGuillotine) mergedSettings.guillotineEndgame = guillotineEndgame.format
  /*
   * A GUILLY LEAGUE HAS NO PLAYOFFS (owner, 2026-12-21): the last team standing wins. The league columns were
   * already empty, but the settings kept the default bracket every format starts from (6 teams, 3 rounds), and
   * anything reading settings saw a playoff field. Cleared the way season-total best ball's is, above.
   */
  if (isGuillotine) {
    mergedSettings.playoff_team_count = 0
    mergedSettings.playoffSettings = { ...foundationDefaults.playoffSettings, playoffTeams: 0, playoff_team_count: 0, playoffStartWeek: null, playoff_start_week: null }
    const structure = mergedSettings.playoff_structure
    if (structure && typeof structure === 'object' && !Array.isArray(structure)) {
      mergedSettings.playoff_structure = { ...structure, playoff_team_count: 0, playoff_start_week: null }
    }
  }
  // Best ball Guilly: lineups set themselves (lib/guillotine/guillotineBestBall.ts). The settings flag,
  // never `bestBallMode`, which would make this a Best Ball league everywhere.
  if (isGuillotine && body.conceptSetup?.guillotineBestBall === true) mergedSettings[GUILLOTINE_BEST_BALL_KEY] = true
  // Dynasty best ball (lib/dynasty/dynastyBestBall.ts): both keys, never `bestBallMode`, so it stays a dynasty
  // league (rookie drafts, taxi, picks, trades) and only its lineups set themselves. Pro dynasty only: a
  // devy or C2C league has a college side whose lineup is its own.
  if (formatId === 'dynasty' && body.conceptSetup?.dynastyBestBall === true) Object.assign(mergedSettings, dynastyBestBallSettings())
  // King of the Hill best ball (lib/king-of-the-hill/bestBall.ts): the lineup flag beside the rule saved above, never
  // `bestBallMode`, so it stays a King of the Hill league with its waivers and trades.
  if (kingOfTheHillRules?.bestBall) Object.assign(mergedSettings, kothBestBallSettings(true))
  // League skin picked in the wizard. The plan check is in createLeagueHandler; an unknown value is dropped.
  if (isLeagueCustomSkin(body.conceptSetup?.leagueSkin)) mergedSettings[LEAGUE_CUSTOM_SKIN_SETTINGS_KEY] = body.conceptSetup.leagueSkin
  // Position limits set on the form, already checked against this league's roster (validateCreateLeague.ts).
  const positionLimits = parsePositionLimits(sport, body.conceptSetup?.positionLimits)
  if (positionLimits && hasPositionLimits(positionLimits)) mergedSettings[POSITION_LIMITS_SETTINGS_KEY] = positionLimits
  // Guilly: two-week elimination periods (lib/guillotine/eliminationPeriods.ts), any sport. Anything else is
  // refused by validateCreateLeague; the default (no key) is one week.
  // MLB (lib/guillotine/sportCreationDefaults.ts): two-week periods and roto chops unless the creator chose
  // otherwise; every other sport keeps one week and points unless asked. A period is one to four weeks
  // (lib/guillotine/eliminationPeriods.ts); one week is the default and is not stored.
  if (isGuillotine) {
    const guillyDefaults = guillotineCreationDefaults(sport, body.conceptSetup as GuillotineCreationChoices | undefined)
    if (supportsTwoWeekPeriods(sport) && guillyDefaults.periodWeeks > 1) mergedSettings[PERIOD_WEEKS_KEY] = guillyDefaults.periodWeeks
    if (guillyDefaults.chopScoring === 'roto') mergedSettings[CHOP_SCORING_KEY] = 'roto'
  }
  // The bye day (lib/guillotine/byeDay.ts): on by default for a Guilly league in a sport with several games a week,
  // so the chop lands on a day that counts for no one and the chopped players are claimed before the next game.
  // The setup may turn it off; the commissioner can change it on the League rules page until the first chop.
  if (isGuillotine && supportsByeDay(sport)) {
    mergedSettings[BYE_DAY_KEY] = byeDaySettingFor(body.conceptSetup?.guillotineByeDay !== false, 1)
  }
  const guillotineProfile = isGuillotine ? getGuillotineSportConfig(sport) : undefined
  /*
   * 🛑 A LARGE GUILLY COULD NOT FINISH. The config below is one chop a week from week 1 to the sport's
   * last regular-season week, whatever the team count, so an NFL league of 20+ ended week 18 with
   * several teams alive. When that schedule cannot reach the endgame, plan the fewest opening
   * double-chop weeks that can (lib/guillotine/calendarFit.ts) — the "double-elimination weeks" the
   * team-count limits already promise. Refuse only when even four chops every week cannot finish.
   */
  // Wipeout (lib/guillotine/wipeout.ts): the lowest teams lose their rosters and stay, so nobody has to be eliminated
  // by the end of the season and there is no chop schedule to plan.
  const guillotineWipeout = isGuillotine && body.conceptSetup?.guillotineMode === 'wipeout'
  if (guillotineWipeout) mergedSettings[GUILLOTINE_MODE_KEY] = 'wipeout'
  if (isGuillotine && !guillotineWipeout && guillotineProfile?.regularSeasonWeeks) {
    const calendar = {
      teamCount: managerCount,
      startWeek: 1,
      endWeek: guillotineProfile.regularSeasonWeeks,
      baseChops: 1,
      threshold: guillotineEndgame.threshold,
      finalPeriods: guillotineEndgame.cumulativePeriods,
      periodWeeks: readPeriodWeeks(mergedSettings),
    }
    if (!guillotineCalendarFit({ ...calendar, advanced: readAdvanced(mergedSettings) }).fits) {
      const planned = planGuillotineChopSchedule(calendar)
      if (!planned) {
        throw new Error(
          `A ${managerCount}-team Guilly league cannot reach a champion in ${calendar.endWeek} weeks, even with four chops every ${calendar.periodWeeks > 1 ? `${calendar.periodWeeks}-week period` : 'week'}. Choose fewer teams.`,
        )
      }
      mergedSettings[ADVANCED_KEY] = planned
    }
  }
  const scoringSettings = foundationDefaults.scoringSettings
  const playoffSettings = foundationDefaults.playoffSettings
  const scoringFormat = String(
    scoringSettings.scoringFormat ?? scoringSettings.preset ?? body.scoringPreset ?? 'standard',
  )
  const scoringMode = String(scoringSettings.scoringMode ?? 'points')

  /**
   * 🛑 A bracket cannot seat more teams than the league has managers.
   *
   * `validateCreateLeague` already states this rule in words ("Playoff teams
   * cannot exceed the number of teams in the league") but enforces it ONLY on
   * the best-ball path, so every other concept could commit an impossible
   * bracket — a two-manager redraft was persisted with four playoff places.
   *
   * Clamped HERE, at the one point the value is actually persisted, rather than
   * in each `*Defaults` module: those are five separate derivations and fixing
   * them one at a time is how this rule ended up with two implementations in
   * the first place.
   */
  const clampPlayoffTeams = (value: number | null | undefined): number | null => fitPlayoffTeamsToLeague(value, managerCount)

  /*
   * 🛑 A REDRAFT BRACKET IS SIZED TO THE LEAGUE AND ITS FINAL LANDS IN THE SEASON'S LAST WEEK
   * (lib/league-defaults/redraftPlayoffFit.ts). NFL, NBA, NHL and MLB: the field comes from the league
   * size (a 6-team daily-sport league no longer sends all six), the start week from the bracket's
   * length (a 4-team NFL bracket plays weeks 16-17, not 15-16 with week 17 unplayed), and the one
   * shape is written to the columns AND every JSON copy — they used to say 4 teams and 6 teams / 2
   * byes about the same league.
   *
   * Keeper leagues play the same season and get the same field, start week and one shape.
   */
  const redraftShape =
    (formatId === 'redraft' || formatId === 'keeper' || (pirateBase && pirateBase !== 'best_ball')) && scoringMode !== 'roto'
      ? redraftPlayoffShapeFor({
          sport,
          leagueSize: managerCount,
          leagueType: pirateBase === 'redraft' ? 'redraft' : storedLeagueType,
          weeksPerRound: readNumber(playoffSettings, 'playoffWeeksPerRound', 1),
          championshipLength: readChampionshipLength(mergedSettings),
        })
      : null
  if (redraftShape) {
    Object.assign(playoffSettings, {
      playoffTeams: redraftShape.playoffTeams,
      playoff_team_count: redraftShape.playoffTeams,
      playoffStartWeek: redraftShape.playoffStartWeek,
      playoff_start_week: redraftShape.playoffStartWeek,
    })
    Object.assign(mergedSettings, applyPlayoffShapeToSettings(mergedSettings, redraftShape))
    // The schedule hands over to the playoffs in the week the bracket opens.
    foundationDefaults.scheduleSettings.playoff_transition_point = redraftShape.playoffStartWeek
    if (mergedSettings.schedule_playoff_transition_point != null) {
      mergedSettings.schedule_playoff_transition_point = redraftShape.playoffStartWeek
    }
  }
  const playoffTeamsDefault = readNumber(playoffSettings, 'playoffTeams', isGuillotine ? 1 : 6)
  const playoffStartWeekRaw = playoffSettings.playoffStartWeek
  const playoffStartWeekParsed =
    playoffStartWeekRaw == null ? null : Number.isFinite(Number(playoffStartWeekRaw)) ? Number(playoffStartWeekRaw) : null
  // A redraft or keeper regular season is capped (lib/redraft/regularSeasonCap.ts). The fitted sports'
  // shape already respects it; soccer's playoff default (week 36) would start past its 34-week cap.
  const playoffStartWeekCap =
    (formatId === 'redraft' || formatId === 'keeper') && scoringMode !== 'roto' ? maxPlayoffStartWeekFor({ leagueType: formatId, sport }) : null
  const playoffStartWeekDefault =
    playoffStartWeekParsed != null && playoffStartWeekCap != null ? Math.min(playoffStartWeekParsed, playoffStartWeekCap) : playoffStartWeekParsed
  /*
   * 🛑 THE COLUMN IS WHAT THE RESOLVER READS FIRST, SO EVERY JSON COPY IS WRITTEN FROM IT
   * (lib/playoff-settings/playoffStartWeekCopies.ts). Per format:
   *  - a bracket league: its fitted start (redraft/keeper) or the sport default;
   *  - best ball: the week after its own regular season (`best_ball_settings.regularSeasonLength`),
   *    and a tournament the week after its last round;
   *  - survivor has NO playoffs — the season is the full-season plan through `endWeek`. The week after
   *    it, as the season builder writes (finalizeDraftToRedraftSeason), so no reader finds a playoff
   *    start inside the season. A sport without a plan keeps its default;
   *  - guillotine, zombie and roto have no bracket: null everywhere.
   */
  const survivorPlanEnd = formatId === 'survivor' ? readSurvivorFullSeasonPlan(mergedSettings)?.endWeek ?? null : null
  const playoffStartWeekColumn: number | null =
    scoringMode === 'roto' || isGuillotine || bestBallNoPlayoffs
      ? null
      : survivorPlanEnd != null
        ? survivorPlanEnd + 1
        : bestBallSettings?.contestStructure === 'tournament'
          ? tournamentRoundEnds(bestBallSettings).at(-1)! + 1
          : bestBallSettings && bestBallSettings.playoffTeams > 0
            ? bestBallSettings.regularSeasonLength + 1
            : playoffStartWeekDefault
  Object.assign(mergedSettings, withPlayoffStartWeekCopies(mergedSettings, playoffStartWeekColumn))
  const playoffWeeksPerRoundDefault = readNumber(playoffSettings, 'playoffWeeksPerRound', 1)
  const playoffSeedingRuleDefault = readString(playoffSettings, 'seedingRule', 'record_then_points')
  const playoffLowerBracketDefault = readString(playoffSettings, 'lowerBracket', 'consolation')

  const league = await tx.league.create({
    data: {
      ...(serverContext ? { tenantId: serverContext.tenantId } : {}),
      userId: appUserId,
      isCommissioner: true,
      name: body.leagueName.trim(),
      platform: 'manual',
      platformLeagueId,
      season: seasonYear,
      leagueSize: managerCount,
      sport,
      leagueType: storedLeagueType,
      /*
       * ⚠ THE LEAGUE ROW CARRIES ITS OWN COPY OF THE WAIVER TYPE, AND IT DEFAULTS TO "rolling".
       * The engine reads `leagueWaiverSettings` (written below from `waiverDefaults`), but the
       * commissioner's waiver panel and the league constitution read these columns. Left unset, a
       * redraft league that runs FAAB told its commissioner "rolling" and hid the FAAB budget field.
       * Zombie keeps its own override after this.
       */
      waiverType: waiverDefaults.waiver_type,
      ...(waiverDefaults.waiver_type === 'faab' && typeof waiverDefaults.FAAB_budget_default === 'number'
        ? { waiverBudget: waiverDefaults.FAAB_budget_default }
        : {}),
      ...(formatId === 'zombie' ? { waiverType: 'fcfs', waiverHours: 0 } : {}),
      /*
       * 🛑 A ZOMBIE LEAGUE WAS CREATED WITH `leagueVariant: null`, AND EVERY ZOMBIE SURFACE KEYS ON THE
       * VARIANT — the Zombie tab and its landing (`LeagueShell`), the trades tab, Chimmy's zombie context,
       * the clip overlay. The legacy create route set it; this path never did, so a new zombie league
       * looked like plain redraft. IDP keeps precedence because its scoring format reads the variant
       * (an NFL IDP zombie league is a known gap). Survivor sets its own variant below.
       */
      leagueVariant:
        resolution.modifiers.includes('idp') && supportsIdpLeagueSport(sport)
          ? 'idp'
          : formatId === 'zombie'
            ? 'zombie'
            : formatId === 'salary_cap'
              ? 'salary_cap'
              : formatId === 'pirate'
                ? 'pirate'
              // King of the Hill: the crown engine, the settings card and the league page all key on this.
              : kingOfTheHillRules
                ? KOTH_VARIANT
              // A pro-sport C2C league carries the C2C variant every C2C surface keys on (2026-11-24: a wizard
              // C2C league had none, so it had no college lineup). A college-sport C2C league keeps none.
              : formatId === 'c2c' && (sport === 'NFL' || sport === 'NBA')
                ? 'c2c'
                : null,
      timezone: body.timezone ?? 'America/New_York',
      language: body.language ?? 'en',
      joinCode,
      status: 'setup',
      lifecycleState: 'setup',
      settings: mergedSettings as Prisma.InputJsonValue,
      syncStatus: 'manual',
      scoring: scoringFormat,
      /**
       * ⚠ THE OLD LOOKUP HERE COULD NEVER SUCCEED. It read `roster_size` / `rosterSize` off
       * rosterSettings, but no producer under lib/league-defaults or lib/league-concepts has ever
       * written either key — `getLeagueDefaults` resolves `rosterSlots` / `benchSlots` / `irSlots`
       * / `taxiSlots` individually and never summed them. Every call missed both keys, the
       * `readNumber` fallback of 0 was then collapsed by `|| null`, and this column was written
       * NULL on every manual-league creation with no error anywhere to say so.
       *
       * `totalRosterSlots` is the sum getLeagueDefaults now computes from those same resolved
       * slot counts (see the comment there). Still nullable on purpose: a concept whose preset
       * carries no roster-slot data at all should record "unknown", not a guessed 0.
       */
      rosterSize: readNullableNumber(foundationDefaults.rosterSettings, 'totalRosterSlots'),
      presetKey: engine.presetKey,
      scoringPresetId: body.scoringPreset,
      settingsSnapshotVersion: SETTINGS_SNAPSHOT_VERSION,
      bestBallVariant:
        bestBallSettings == null
          ? undefined
          : bestBallSettings.contestStructure === 'tournament'
            ? 'tournament'
            : 'standard',
      bbWaiversEnabled: bestBallSettings?.waiversEnabled,
      bbTradesEnabled: bestBallSettings?.tradesEnabled,
      bbFaEnabled: bestBallSettings?.waiversEnabled,
      bbIrEnabled: false,
      bbTaxiEnabled: false,
      bbScoringPeriod: bestBallSettings?.scoringPeriod,
      bbMatchupFormat: bestBallSettings?.matchupFormat,
      bbTiebreaker: bestBallSettings?.tieRule,
      bbOptimizerTiming: 'period_end',
      playoffTeams: typeof dynastySetup.playoffTeamCount === 'number'
        ? dynastySetup.playoffTeamCount
        : clampPlayoffTeams(bestBallSettings?.playoffTeams ?? playoffTeamsDefault),
      playoffSeedingRule:
        bestBallSettings?.matchupFormat === 'cumulative'
          ? 'points_only'
          : bestBallSettings?.playoffFormat === 'advancement'
            ? 'points_only'
            : playoffSeedingRuleDefault,
      playoffStartWeek: playoffStartWeekColumn,
      playoffWeeksPerRound:
        bestBallSettings && bestBallSettings.playoffTeams > 0 && bestBallSettings.playoffFormat !== 'none'
          ? 1
          : playoffWeeksPerRoundDefault,
      playoffLowerBracket: playoffLowerBracketDefault,
      /*
       * A redraft or keeper league starts with a trade deadline three weeks before its own playoffs
       * (lib/trade-deadline/tradeDeadlineDefaults.ts). Every native league was created with NULL here —
       * no deadline at all — while the sport configs carried defaults nothing read. The commissioner
       * changes or clears it in settings; roto and other formats keep no default.
       */
      ...(redraftShape ? { tradeDeadlineWeek: defaultTradeDeadlineWeek(redraftShape.playoffStartWeek) } : {}),
      /*
       * And a dynasty league (owner's decision, 2026-12-02): the same three weeks before its own playoffs. Every
       * dynasty league was created with no trade deadline — all 4 created here (measured 2026-12-01) — so its trades
       * stayed open through the playoffs, while every redraft and keeper league closed them. Devy and C2C are
       * dynasty leagues too. Roto has no playoffs and keeps none; the commissioner changes or clears it in settings.
       */
      // And an NCAAF redraft or keeper league: college football has its own playoff window, so it has no
      // `redraftShape` and was created with no deadline while its settings said week 9.
      // And a Pirate League with no `redraftShape`: every NCAAF one, and every Pirate Best Ball (it plays a weekly
      // head-to-head bracket with trades on). Both were created with no deadline, so their trades stayed open
      // through the playoffs, while a Pirate Redraft or Keeper league in any other sport closed them.
      ...(!redraftShape && (DYNASTY_FAMILY_FORMATS.has(formatId) || ['redraft', 'keeper', 'pirate'].includes(String(formatId))) && scoringMode !== 'roto'
        ? { tradeDeadlineWeek: defaultTradeDeadlineWeek(playoffStartWeekColumn) }
        : {}),
      // `keeperCount` defaults to 3 in the schema, so a league that says nothing reads as a
      // three-keeper league to every consumer that trusts the column. A league created here
      // without keepers has decided: none.
      ...(keeperBootstrap ? keeperBootstrap.league : { keeperCount: 0 }),
      // League-median game — the standings engine plays it when this is on. An odd redraft or keeper
      // league starts with it on when the request says nothing (lib/league/oddTeamLeagues.ts).
      medianGame: scoringMode === 'points' && (ODD_TEAM_MEDIAN_LEAGUE_TYPES.has(String(formatId))
        ? defaultMedianGameFor(managerCount, typeof conceptSetupForPrivacy.medianGame === 'boolean' ? conceptSetupForPrivacy.medianGame : null)
        : conceptSetupForPrivacy.medianGame === true),
      ...(scoringMode === 'roto' ? {playoffTeams:0} : {}),
      ...(isGuillotine
        ? {
            playoffStartWeek: null,
            playoffTeams: null,
            playoffWeeksPerRound: null,
            playoffSeedingRule: null,
            playoffLowerBracket: null,
            guillotineEndgame: guillotineEndgame.format,
            guillotineEndgameThreshold: guillotineEndgame.threshold,
            // The rest of a Guilly league's rules live in GuillotineLeagueConfig and `settings`. Six older columns
            // (chops per period, protected week 1, tiebreaker, pickups, waiver delay, final scoring) were written
            // here and read by nothing; they keep their schema defaults.
          }
        : {}),
      ...leagueModeColumns(storedLeagueType),
      ...(formatId === 'survivor' ? { ...buildSurvivorLeagueColumnPatch(normalizeSurvivorFoundationSettings(mergedSettings)), leagueVariant: 'survivor', survivorPhase: 'pre_draft' } : {}),
    },
  })

  await tx.scoringSettingsSnapshot.create({
    data: {
      leagueId: league.id,
      season: seasonYear,
      week: null,
      formatKey: formatId,
      scoringMode,
      scoringFormat,
      templateId: body.scoringPreset,
      modifiers: resolution.modifiers.map((modifier) => String(modifier)),
      effectiveRules: scoringSettings as Prisma.InputJsonValue,
      overrides: Prisma.JsonNull,
    },
  })

  if (isGuillotine) {
    await tx.guillotineLeagueConfig.upsert({
      where: { leagueId: league.id },
      create: {
        leagueId: league.id,
        // Shared with the switch from another platform (lib/guillotine/nativeGuillySetup.ts), so the two cannot drift.
        ...guillotineConfigDefaults(sport),
      },
      update: {
        eliminationEndWeek: guillotineProfile?.regularSeasonWeeks ?? null,
        statCorrectionHours: guillotineProfile?.correctionWindowHours ?? 48,
      },
    })
  }

  const isIdpLeague = resolution.modifiers.includes('idp') && supportsIdpLeagueSport(sport)
  if (isIdpLeague) {
    await tx.idpLeagueConfig.upsert({
      where: { leagueId: league.id },
      create: {
        leagueId: league.id,
        positionMode: 'standard',
        rosterPreset: 'standard',
        scoringPreset: body.scoringPreset.toLowerCase().includes('idp') ? 'balanced' : 'balanced',
        bestBallEnabled: formatId === 'best_ball',
        draftType: coreDraft,
        benchSlots: readNumber(foundationDefaults.rosterSettings, 'benchSlots', 7),
        irSlots: readNumber(foundationDefaults.rosterSettings, 'irSlots', 2),
      },
      update: {
        draftType: coreDraft,
        benchSlots: readNumber(foundationDefaults.rosterSettings, 'benchSlots', 7),
        irSlots: readNumber(foundationDefaults.rosterSettings, 'irSlots', 2),
      },
    })
  }

  if (formatId === 'devy') {
    const setup = (body.conceptSetup ?? {}) as Record<string, unknown>
    const devyConfig = foundationDefaults.devyConfig ?? {}
    const devySettings = foundationDefaults.devySettings ?? {}
    const rosterSettings = foundationDefaults.rosterSettings
    const collegeSportsRaw = devySettings.collegeSports ?? devyConfig.collegeSports
    const collegeSports = Array.isArray(collegeSportsRaw)
      ? collegeSportsRaw.map((entry) => String(entry)).filter(Boolean)
      : sport === 'NBA' ? ['NCAAB'] : ['NCAAF']
    // Basketball has no devy settings snapshot (the preset engine builds one for football only), so its defaults
    // come from the same constants `defaultCommissionerSettings` uses (lib/devy/DevyLeagueConfig.ts).
    const devySlotCount = readNumber(
      setup,
      'devySlotCount',
      twoSided && startupSeats
        ? startupSeats.college
        : readNumber(devyConfig, 'devySlotCount', readNumber(rosterSettings, 'collegeRosterSlots', sport === 'NBA' ? DEFAULT_DEVY_SLOTS_NBA : 6)),
    )
    // The wizard sends `taxiSlots` (lib/create-league-v2/submit.ts); `taxiSize` is the stored name.
    const taxiSize = readNumber(
      setup,
      'taxiSize',
      readNumber(setup, 'taxiSlots', readNumber(devyConfig, 'taxiSize', readNumber(rosterSettings, 'taxiSlots', sport === 'NBA' ? DEFAULT_TAXI_NBA : 6))),
    )
    const devyIRSlots = readNumber(
      setup,
      'devyIRSlots',
      readNumber(devyConfig, 'devyIRSlots', readNumber(rosterSettings, 'devyIRSlots', 2)),
    )
    const rookieDraftRounds = readNumber(setup, 'rookieDraftRounds', readNumber(devyConfig, 'rookieDraftRounds', 4))
    const devyDraftRounds = readNumber(setup, 'devyDraftRounds', readNumber(devyConfig, 'devyDraftRounds', 4))
    const startupVetRounds = startupSeats?.pro ?? readNumber(devyConfig, 'startupVetRounds', draftRounds)
    const startupDraftType = readString(devyConfig, 'startupDraftType', coreDraft)
    const rookieDraftType = readString(devyConfig, 'rookieDraftType', 'linear')
    const devyDraftType = readString(devyConfig, 'devyDraftType', coreDraft === 'auction' ? 'auction' : 'linear')
    await tx.devyLeagueConfig.upsert({
      where: { leagueId: league.id },
      create: {
        leagueId: league.id,
        dynastyOnly: true,
        supportsStartupVetDraft: true,
        supportsRookieDraft: true,
        supportsDevyDraft: true,
        supportsBestBall: true,
        supportsSnakeDraft: true,
        supportsLinearDraft: true,
        supportsTaxi: true,
        supportsFuturePicks: true,
        supportsTradeableDevyPicks: true,
        supportsTradeableRookiePicks: true,
        devySlotCount,
        taxiSize,
        devyIRSlots,
        collegeSports: collegeSports as Prisma.InputJsonValue,
        rookieDraftRounds,
        devyDraftRounds,
        startupVetRounds,
        bestBallEnabled: false,
        startupDraftType,
        rookieDraftType,
        devyDraftType,
        rookiePickOrderMethod: readString(devyConfig, 'rookiePickOrderMethod', 'max_pf'),
        devyPickOrderMethod: readString(devyConfig, 'devyPickOrderMethod', 'reverse_standings'),
        devyPickTradeRules: readString(devyConfig, 'devyPickTradeRules', 'allowed'),
        rookiePickTradeRules: readString(devyConfig, 'rookiePickTradeRules', 'allowed'),
        nflDevyExcludeKDST: Boolean(devyConfig.nflDevyExcludeKDST ?? true),
        promotionTiming: readString(devyConfig, 'promotionTiming', 'manager_choice_before_rookie_draft'),
        returnToSchoolHandling: readString(devyConfig, 'returnToSchoolHandling', 'restore_rights'),
      },
      update: {
        devySlotCount,
        taxiSize,
        devyIRSlots,
        collegeSports: collegeSports as Prisma.InputJsonValue,
        rookieDraftRounds,
        devyDraftRounds,
        startupVetRounds,
        startupDraftType,
        rookieDraftType,
        devyDraftType,
        rookiePickOrderMethod: readString(devyConfig, 'rookiePickOrderMethod', 'max_pf'),
        devyPickOrderMethod: readString(devyConfig, 'devyPickOrderMethod', 'reverse_standings'),
        devyPickTradeRules: readString(devyConfig, 'devyPickTradeRules', 'allowed'),
        rookiePickTradeRules: readString(devyConfig, 'rookiePickTradeRules', 'allowed'),
        nflDevyExcludeKDST: Boolean(devyConfig.nflDevyExcludeKDST ?? true),
        promotionTiming: readString(devyConfig, 'promotionTiming', 'manager_choice_before_rookie_draft'),
        returnToSchoolHandling: readString(devyConfig, 'returnToSchoolHandling', 'restore_rights'),
      },
    })
  }

  if (formatId === 'c2c') {
    const setup = (body.conceptSetup ?? {}) as Record<string, unknown>
    const c2cSeparateDrafts =
      supportsSeparateStartupDrafts('c2c', sport) && !(setup.mergedCollegeDraft === true || setup.startupFormat === 'merged')
    await tx.c2CLeagueConfig.upsert({
      where: { leagueId: league.id },
      create: {
        leagueId: league.id,
        // Two drafts unless the commissioner chose one merged draft, where the pool can keep them apart
        // (lib/draft-defaults/startupCollegeDraft.ts); a college-sport league keeps its one draft.
        startupFormat: c2cSeparateDrafts ? 'separate' : 'merged',
        mergedStartupDraft: !c2cSeparateDrafts,
        separateStartupCollegeDraft: c2cSeparateDrafts,
        // The seats the roster has: it caps the college players a team may hold after a trade (tradeOfferRules.ts).
        collegeRosterSize: readNumber(setup, 'collegeRosterSize', startupSeats?.college ?? readNumber(foundationDefaults.rosterSettings, 'collegeRosterSlots', 20)),
        // The COLLEGE sport (an NFL league's college side is NCAAF); it stored the pro sport before 2026-11-24.
        collegeSports: [sport === 'NFL' ? 'NCAAF' : sport === 'NBA' ? 'NCAAB' : sport] as Prisma.InputJsonValue,
        collegeScoringSystem: readString(setup, 'collegeScoringSystem', sport === 'NBA' || sport === 'NCAAB' ? 'points' : 'ppr'),
        mixProPlayers: setup.mixProPlayers !== false,
        // The wizard sends `taxiSlots` (lib/create-league-v2/submit.ts); `taxiSize` is the stored name.
        taxiSize: readNumber(setup, 'taxiSize', readNumber(setup, 'taxiSlots', readNumber(foundationDefaults.rosterSettings, 'taxiSlots', 6))),
        startupDraftType: coreDraft,
        rookieDraftType: 'linear',
        collegeDraftType: 'snake',
        // Owner's decision, 2026-11-24: an NFL C2C league plays its college and pro sides as separate
        // matchups and records (lib/c2c/campusSeason); one combined score is the commissioner's opt-in.
        standingsModel: c2cStandingsModelFor(sport, setup.standingsModel),
      },
      update: {
        startupDraftType: coreDraft,
      },
    })
  }

  const isDynastyFormat = formatId === 'dynasty' || formatId === 'devy' || formatId === 'c2c'
  if (isDynastyFormat) {
    const ds = (body.conceptSetup ?? {}) as Record<string, unknown>
    const num = (v: unknown, fallback: number) => (v !== undefined && v !== null ? Number(v) : fallback)
    const str = (v: unknown, fallback: string) => (v !== undefined && v !== null ? String(v) : fallback)
    const dynastyFallbackTaxiSlots =
      formatId === 'devy' ? readNumber(foundationDefaults.rosterSettings, 'taxiSlots', 6) : 4
    // Every sport, NHL and MLB included, starts with a taxi squad (owner 2026-11-30; prospectStashPolicy.ts).
    const taxiSlotsForCreate = num(ds.taxiSlots, dynastyFallbackTaxiSlots)
    const dynastyFallbackRookieRounds =
      formatId === 'devy' ? readNumber(foundationDefaults.devyConfig, 'rookieDraftRounds', 4) : 4
    // NCAAF's bracket window first, then the sport's own season length (dailySportSeasonShape.ts for
    // NBA/NHL/MLB) — never a flat 14, which left a daily sport's playoff start past its season's end.
    const dynastyFallbackRegularSeasonWeeks = ncaafRegularSeasonEndWeek ?? dynastyDefaultRegularSeasonWeeksFor(sport)
    const rookieOrderMethod = str(ds.rookieDraftOrderMethod, 'max_pf') === 'lottery' ? 'weighted_lottery' : str(ds.rookieDraftOrderMethod, 'max_pf')
    const dynastyFallbackRookieDraftType =
      formatId === 'devy' ? readString(foundationDefaults.devyConfig, 'rookieDraftType', 'linear') : 'linear'
    await tx.dynastyLeagueConfig.upsert({
      where: { leagueId: league.id },
      create: {
        leagueId: league.id,
        regularSeasonWeeks: num(ds.regularSeasonWeeks, dynastyFallbackRegularSeasonWeeks),
        rookiePickOrderMethod: rookieOrderMethod,
        useMaxPfForNonPlayoff: true,
        rookieDraftRounds: num(ds.rookieDraftRounds, dynastyFallbackRookieRounds),
        rookieDraftType: str(ds.rookieDraftType, dynastyFallbackRookieDraftType),
        divisionsEnabled: num(ds.divisionCount, 0) > 0,
        futurePicksYearsOut: resolveNativePickYears(num(ds.futurePicksYearsOut, 3)),
        waiverTypeRecommended: str(ds.waiverTypeRecommended, 'faab'),
        taxiSlots: taxiSlotsForCreate,
        taxiEligibilityYears: num(ds.taxiEligibilityYears, 1),
        taxiLockBehavior: 'once_promoted_no_return',
        taxiInSeasonMoves: true,
        taxiPostseasonMoves: false,
        taxiScoringOn: false,
        taxiDeadlineWeek: ds.taxiLockDeadlineWeek != null ? num(ds.taxiLockDeadlineWeek, 0) || null : null,
      },
      update: {
        regularSeasonWeeks: num(ds.regularSeasonWeeks, dynastyFallbackRegularSeasonWeeks),
        rookiePickOrderMethod: rookieOrderMethod,
        rookieDraftRounds: num(ds.rookieDraftRounds, dynastyFallbackRookieRounds),
        rookieDraftType: str(ds.rookieDraftType, dynastyFallbackRookieDraftType),
        divisionsEnabled: num(ds.divisionCount, 0) > 0,
        futurePicksYearsOut: resolveNativePickYears(num(ds.futurePicksYearsOut, 3)),
        waiverTypeRecommended: str(ds.waiverTypeRecommended, 'faab'),
        taxiSlots: taxiSlotsForCreate,
        taxiEligibilityYears: num(ds.taxiEligibilityYears, 1),
        taxiDeadlineWeek: ds.taxiLockDeadlineWeek != null ? num(ds.taxiLockDeadlineWeek, 0) || null : null,
      },
    })
    /*
     * 🛑 THE LEAGUE COLUMN TOO. The taxi squad size has two stores (lib/taxi/taxiSlotsSync.ts): this
     * config, and `League.taxiSlots`, which lineup validation, the rollover housekeeping and the rookie
     * taxi placement read. Creation wrote only the config, so a new dynasty league said "4" in its
     * settings and 0 on the column: no lineup save could put a player on the taxi squad, and drafted
     * rookies stayed on the bench, until the commissioner re-saved the size (found re-walking a
     * dynasty league, 2026-11-19). A Devy or C2C league takes its size from its roster layout, which is
     * saved after this transaction (createDefaultLeagueRosterConfig).
     */
    // And the eligibility the league chose, in the columns the taxi checks read (lib/taxi/taxiEligibilitySync.ts).
    const taxiRules = leagueTaxiRulesForEligibilityYears(num(ds.taxiEligibilityYears, 1))
    if (formatId === 'dynasty') await tx.league.update({ where: { id: league.id }, data: { taxiSlots: taxiSlotsForCreate, ...(taxiRules ?? {}) } })
    else if (taxiRules) await tx.league.update({ where: { id: league.id }, data: taxiRules })
  }

  /**
   * The wizard collects the draft slot as a LOCAL date, a local time and an
   * IANA zone, and stashes all three in `conceptSetup`. Nothing downstream
   * converted them, so `LeagueSettings.draftDateUtc` stayed null and the league
   * had no scheduled draft — the review screen showed a time that existed only
   * on that screen. `draftDateUtc` is the column the draft surfaces and the
   * Decision-OS "drafts approaching" counters actually read.
   *
   * Converted with the shared `toUtc` (date-fns `fromZonedTime`), NOT by hand:
   * a hand-rolled offset is wrong across a DST boundary, and both NHL and NBA
   * drafts sit near the November transition.
   */
  const draftScheduleSetup = (body.conceptSetup ?? {}) as Record<string, unknown>
  const draftLocalDate = readString(draftScheduleSetup, 'draftDate', '').trim()
  const draftLocalTime = readString(draftScheduleSetup, 'draftTime', '').trim()
  const draftZone = readString(draftScheduleSetup, 'draftTimezone', '').trim() || (body.timezone ?? 'America/New_York')
  let draftDateUtc: Date | null = null
  if (draftLocalDate && draftLocalTime && isValidIanaTimeZone(draftZone)) {
    const converted = toUtc(draftLocalDate, draftLocalTime, draftZone)
    // An unparseable date yields Invalid Date; persist null rather than a
    // column that throws on read.
    if (!Number.isNaN(converted.getTime())) draftDateUtc = converted
  }

  await tx.leagueSettings.create({
    data: {
      leagueId: league.id,
      timezone: body.timezone ?? 'America/New_York',
      draftType: coreDraft,
      rounds: draftRounds,
      pickTimerPreset,
      pickTimerCustomValue: null,
      cpuAutoPick: true,
      aiAutoPick: isAuto,
      draftOrderMethod: bestBallSettings?.orderMethod === 'randomize' ? 'random' : 'manual',
      draftDateUtc,
      ...(formatId === 'survivor' ? { autostart: true } : {}),
    },
  })

  const defaultWaiverDaysList = defaultProcessingDaysList(waiverDefaults.processing_days)
  // A league-time clear writes the UTC engine fields it stands for today, so every reader of those
  // fields agrees; the waiver clock re-derives the real instant each week (DST-correct).
  const localEngine = leagueLocalClear
    ? engineScheduleFromLocalClear(leagueLocalClear, body.timezone ?? 'America/New_York', new Date())
    : null
  await tx.leagueWaiverSettings.create({
    data: {
      leagueId: league.id,
      waiverType: waiverDefaults.waiver_type,
      processingDayOfWeek: localEngine ? localEngine.processingDayOfWeek : waiverDefaults.processing_days?.[0] ?? null,
      processingTimeUtc: localEngine ? localEngine.processingTimeUtc : waiverDefaults.processing_time_utc ?? null,
      claimLimitPerPeriod: waiverDefaults.max_claims_per_period ?? null,
      faabBudget: waiverDefaults.FAAB_budget_default ?? null,
      tiebreakRule: (waiverDefaults.claim_priority_behavior as string) ?? null,
      lockType: (waiverDefaults.game_lock_behavior as string) ?? null,
      instantFaAfterClear: waiverDefaults.free_agent_unlock_behavior === 'instant',
      // Daily sports run on every default day; single-day sports (NFL) write no list — unchanged.
      // A Wipeout league runs every day, so a wiped team can rebuild before its next lineup lock.
      ...(guillotineWipeout
        ? { processingDays: [...DAILY_WAIVER_DAYS] }
        : localEngine && localEngine.processingDays.length > 1
        ? { processingDays: localEngine.processingDays }
        : !localEngine && defaultWaiverDaysList
          ? { processingDays: defaultWaiverDaysList }
          : {}),
    },
  })

  await tx.redraftLeagueExtendedSettings.create({
    data: {
      leagueId: league.id,
      commissionerTradeReviewType: tradeReview,
      languageCode: body.language ?? 'en',
      scoringTypeDefault: body.scoringPreset,
      waiverTypeDefault: waiverDefaults.waiver_type,
      rosterPresetKey: `default-${sport}-${formatId}`,
      playoffPresetKey: 'default',
      draftTimerSecondsDefault: timerSeconds,
      isPublic: leagueVisibility === 'public',
      allowInviteLinks: true,
      allowMemberInviteRankBypass: false,
      settingsJson: {
        tradeReviewMode: tradeReview,
        canonicalFormatId: formatId,
        bestBallSettings: bestBallSettings ?? undefined,
      },
    },
  })

  await tx.redraftLeagueDraftProfile.create({
    data: {
      leagueId: league.id,
      draftType: body.draftType,
      isOffline,
      isAuto,
      rounds: draftRounds,
      timerSeconds,
      orderMode: coreDraft,
      auctionBudget: coreDraft === 'auction' ? (formatId === 'salary_cap' ? startupCap - auctionHoldback : 200) : null,
      draftStatus: isOffline ? 'offline' : 'pre_draft',
      configJson: {
        coreDraftSessionType: coreDraft,
        canonicalCreate: true,
        presetKey: engine.presetKey,
        ...(bestBallSettings ? { bestBallSettings } : {}),
        ...(foundationDefaults.keeperPolicy ? { keeperPolicy: foundationDefaults.keeperPolicy } : {}),
        ...(foundationDefaults.devyConfig ? { devyConfig: foundationDefaults.devyConfig } : {}),
        ...(foundationDefaults.playerPoolRules ? { playerPoolRules: foundationDefaults.playerPoolRules } : {}),
      } as Prisma.InputJsonValue,
    },
  })

  await tx.redraftLeagueHomepageState.create({
    data: {
      leagueId: league.id,
      activeTab: 'overview',
      onboardingComplete: false,
      chatEnabled: true,
      draftRoomEnabled: !isOffline,
      paymentEnabled: false,
      homepageConfigJson: { createdVia: 'canonical_v1' },
    },
  })

  await tx.redraftLeagueSportIntegration.create({
    data: {
      leagueId: league.id,
      sport,
      soccerPipelineVariant: soccerPrismaVariant,
      standingsEnabled: integration.standingsEnabled,
      schedulesEnabled: integration.schedulesEnabled,
      injuriesEnabled: integration.injuriesEnabled,
      newsEnabled: integration.newsEnabled,
      weatherEnabled: integration.weatherEnabled,
      playerPoolSource: integration.playerPoolSource,
      gameFeedSource: integration.gameFeedSource,
      integrationConfigJson: { source: 'canonical_v1', soccerPipeline: soccerPipeline ?? undefined },
    },
  })

  await tx.redraftLeagueChatRoom.create({
    data: {
      leagueId: league.id,
      roomType: 'league',
      title: 'League chat',
    },
  })

  const nonPlayingHost = formatId === 'survivor' && normalizeSurvivorFoundationSettings(mergedSettings).commissionerParticipationMode === 'non_participating_host'
  const roster = await tx.roster.create({
    data: {
      leagueId: league.id,
      platformUserId: nonPlayingHost ? `open-slot-${league.id}-1` : appUserId,
      playerData: {
        draftPicks: [],
        foundation: {
          slotNumber: 1,
          openTeam: nonPlayingHost,
          createdBy: 'canonical_create',
        },
      },
      settings: {
        openSlot: nonPlayingHost,
        commissioner: !nonPlayingHost,
      },
    },
  })

  await tx.leagueTeam.create({
    data: {
      leagueId: league.id,
      externalId: roster.id,
      ownerName: nonPlayingHost ? buildOpenTeamName(1) : managerName,
      teamName: nonPlayingHost ? buildOpenTeamName(1) : `${managerName}'s Team`,
      claimedByUserId: nonPlayingHost ? null : appUserId,
      platformUserId: nonPlayingHost ? `open-slot-${league.id}-1` : appUserId,
      isOrphan: nonPlayingHost,
      isCommissioner: !nonPlayingHost,
      role: nonPlayingHost ? 'member' : 'commissioner',
    },
  })

  await tx.redraftLeagueMember.create({
    data: {
      leagueId: league.id,
      userId: appUserId,
      role: 'COMMISSIONER',
      teamNumber: nonPlayingHost ? null : 1,
    },
  })

  const draftSlotOrder: Prisma.InputJsonValue[] = [
    {
      slot: 1,
      rosterId: roster.id,
      displayName: nonPlayingHost ? buildOpenTeamName(1) : managerName,
      open: nonPlayingHost,
    },
  ]
  const slotData: Prisma.LeagueEntrySlotCreateManyInput[] = []
  slotData.push({
    id: randomUUID(),
    leagueId: league.id,
    slotNumber: 1,
    status: nonPlayingHost ? 'OPEN' : 'FILLED',
    rosterId: roster.id,
  })

  for (let slot = 2; slot <= managerCount; slot++) {
    const openTeamName = buildOpenTeamName(slot)
    const openRoster = await tx.roster.create({
      data: {
        leagueId: league.id,
        platformUserId: `open-slot-${league.id}-${slot}`,
        playerData: {
          draftPicks: [],
          foundation: {
            slotNumber: slot,
            openTeam: true,
            label: openTeamName,
            createdBy: 'canonical_create',
          },
        },
        settings: {
          openSlot: true,
          aiManaged: false,
        },
      },
    })

    await tx.leagueTeam.create({
      data: {
        leagueId: league.id,
        externalId: openRoster.id,
        ownerName: openTeamName,
        teamName: openTeamName,
        claimedByUserId: null,
        platformUserId: openRoster.platformUserId,
        isOrphan: true,
        isCommissioner: false,
        role: 'member',
      },
    })

    slotData.push({
      id: randomUUID(),
      leagueId: league.id,
      slotNumber: slot,
      status: 'OPEN',
      rosterId: openRoster.id,
    })
    draftSlotOrder.push({
      slot,
      rosterId: openRoster.id,
      displayName: openTeamName,
      open: true,
    })
  }
  await tx.leagueEntrySlot.createMany({ data: slotData })

  const auctionBudget = body.draftType.toLowerCase().includes('auction') ? 200 : null
  // Dynasty devy-rounds opt-in (Option B slice): the trailing startup rounds become
  // devy-only, mirroring the devy format's default (getLeagueDefaults writes
  // devyRounds = [rounds - 1, rounds]). The live-draft engine keys off
  // DraftSession.devyConfig, not leagueType, so no DevyLeagueConfig row is created
  // and the build-excluded /devy surfaces stay untouched.
  const dynastyDevySetup = (body.conceptSetup ?? {}) as Record<string, unknown>
  const dynastyDevyRoundCount =
    formatId === 'dynasty' &&
    sport === 'NFL' &&
    coreDraft !== 'auction' &&
    draftRounds > 1 &&
    dynastyDevySetup.devyRoundsEnabled === true
      ? Math.max(1, Math.min(4, Math.floor(readNumber(dynastyDevySetup, 'devyRoundCount', 2)), draftRounds - 1))
      : 0
  const dynastyDevyConfig =
    dynastyDevyRoundCount > 0
      ? {
          enabled: true,
          devyRounds: Array.from(
            { length: dynastyDevyRoundCount },
            (_, i) => draftRounds - dynastyDevyRoundCount + 1 + i,
          ),
        }
      : null
  const sessionDevyConfig =
    (draftSettings.devyConfig as Record<string, unknown> | null | undefined) ?? dynastyDevyConfig
  /*
   * Devy and C2C: a pro draft, then a college draft, unless the commissioner chose one merged draft
   * (lib/draft-defaults/startupCollegeDraft.ts, planned above). Only where the pool keeps pro and college apart (NFL,
   * NBA); a college-sport league keeps one draft, as before.
   */
  if (startupPlan) {
    // The row this transaction just created carries the settings to extend.
    const created = (league as { settings?: unknown }).settings ?? mergedSettings
    const settings = created && typeof created === 'object' ? (created as Record<string, unknown>) : {}
    await tx.league.update({
      where: { id: league.id },
      data: { settings: { ...settings, [STARTUP_COLLEGE_DRAFT_SETTINGS_KEY]: startupPlan.state } as Prisma.InputJsonValue },
    })
  }
  /*
   * Plain dynasty: one startup draft, or (the commissioner's choice) a veterans draft then a rookie draft
   * in the same season (lib/draft-defaults/startupRookieDraft.ts). The rookie draft opens when the
   * veteran draft completes.
   */
  const splitStartup = formatId === 'dynasty' && wantsSplitStartup((body.conceptSetup ?? {}) as Record<string, unknown>)
    ? planSplitStartup({ startupRounds: draftRounds, rookieRounds: ((body.conceptSetup ?? {}) as Record<string, unknown>).rookieDraftRounds })
    : null
  if (splitStartup) {
    const created = (league as { settings?: unknown }).settings ?? mergedSettings
    const settings = created && typeof created === 'object' ? (created as Record<string, unknown>) : {}
    await tx.league.update({
      where: { id: league.id },
      data: { settings: { ...settings, [STARTUP_ROOKIE_DRAFT_SETTINGS_KEY]: splitStartup.state } as Prisma.InputJsonValue },
    })
  }
  /*
   * Taxi spots as startup rounds (lib/taxi/startupTaxiRounds.ts), off unless chosen: a plain dynasty league with one
   * startup draft. The round count grows after creation (executeCanonicalLeagueCreation reads this key).
   */
  const startupTaxiRoundsChosen = formatId === 'dynasty' && !splitStartup &&
    ((body.conceptSetup ?? {}) as Record<string, unknown>).startupTaxiRounds === true &&
    ((body.conceptSetup ?? {}) as Record<string, unknown>).devyRoundsEnabled !== true
  if (startupTaxiRoundsChosen) {
    const current = await tx.league.findUnique({ where: { id: league.id }, select: { settings: true } })
    const settings = current?.settings && typeof current.settings === 'object' ? (current.settings as Record<string, unknown>) : {}
    await tx.league.update({
      where: { id: league.id },
      data: { settings: { ...settings, [STARTUP_TAXI_ROUNDS_KEY]: true } as Prisma.InputJsonValue },
    })
  }
  const firstDraftDevyConfig = startupPlan ? startupPlan.first.devyConfig : sessionDevyConfig
  const firstDraftC2cConfig = startupPlan ? startupPlan.first.c2cConfig : (draftSettings.c2cConfig as Record<string, unknown> | null | undefined) ?? null
  await tx.draftSession.create({
    data: {
      leagueId: league.id,
      status: 'pre_draft',
      draftType: coreDraft,
      rounds: startupPlan ? startupPlan.first.rounds : splitStartup ? splitStartup.veteranRounds : draftRounds,
      ...(startupPlan?.first.draftModeLabel ? { draftModeLabel: startupPlan.first.draftModeLabel } : {}),
      ...(splitStartup ? { draftModeLabel: STARTUP_VETERAN_DRAFT_LABEL, playerPool: 'veterans_only' } : {}),
      teamCount: managerCount,
      timerSeconds,
      slotOrder: draftSlotOrder as Prisma.InputJsonValue,
      auctionBudgetPerTeam: auctionBudget,
      sportType: sport,
      sessionKind: 'live',
      thirdRoundReversal,
      reversalRound,
      cpuAutoPick: true,
      aiAutoPick: isAuto,
      ...(firstDraftDevyConfig ? { devyConfig: firstDraftDevyConfig as Prisma.InputJsonValue } : {}),
      ...(firstDraftC2cConfig ? { c2cConfig: firstDraftC2cConfig as Prisma.InputJsonValue } : {}),
      ...(keeperBootstrap
        ? {
            keeperConfig: keeperBootstrap.draftKeeperConfig as unknown as Prisma.InputJsonValue,
            keeperSelections: [] as Prisma.InputJsonValue,
          }
        : {}),
    },
  })

  // ── Salary cap league config ──────────────────────────────────────────────
  if (formatId === 'salary_cap') {
    const cs = (body.conceptSetup ?? {}) as Record<string, unknown>
    const num = (v: unknown, fallback: number) =>
      v !== undefined && v !== null && !Number.isNaN(Number(v)) ? Number(v) : fallback
    const bool = (v: unknown, fallback: boolean) =>
      v !== undefined && v !== null ? Boolean(v) : fallback
    const startupDraftType = coreDraft === 'auction' ? 'auction' : 'snake'
    const rolloverMax = DEFAULT_ROLLOVER_MAX_BY_SPORT[sport] ?? 25

    await tx.salaryCapLeagueConfig.upsert({
      where: { leagueId: league.id },
      create: {
        leagueId: league.id,
        mode: 'dynasty',
        startupCap,
        capGrowthPercent: DEFAULT_CAP_GROWTH_BY_SPORT[sport] ?? 5,
        contractMinYears: 1,
        contractMaxYears: num(cs.maxContractYears, DEFAULT_CONTRACT_MAX_YEARS_BY_SPORT[sport] ?? 4),
        rookieContractYears: num(cs.defaultContractYears, DEFAULT_ROOKIE_CONTRACT_YEARS_BY_SPORT[sport] ?? 3),
        minimumSalary: num(cs.minSalary, 1),
        deadMoneyEnabled: bool(cs.deadMoneyEnabled, true),
        deadMoneyPercentPerYear: 25,
        rolloverEnabled: bool(cs.capRolloverEnabled, rolloverMax > 0),
        rolloverMax: num(cs.rolloverMax, rolloverMax),
        capFloorEnabled: bool(cs.capFloorEnabled, false),
        capFloorAmount: null,
        extensionsEnabled: true,
        franchiseTagEnabled: bool(cs.franchiseTagEnabled, false),
        rookieOptionEnabled: false,
        startupDraftType,
        futureDraftType: 'snake',
        auctionHoldback,
        weightedLotteryEnabled: false,
        lotteryOddsConfig: undefined,
        compPickEnabled: false,
        compPickFormula: undefined,
        offseasonPhase: null,
        offseasonPhaseEndsAt: null,
      },
      update: { startupDraftType },
    })

    log?.('salary_cap_config_upserted', {
      leagueId: league.id,
      startupDraftType,
    })
  }

  const invite = await tx.leagueInvite.create({
    data: {
      token: inviteToken,
      leagueId: league.id,
      createdBy: appUserId,
      createdByRole: 'COMMISSIONER',
      // Enough claims for every team plus spares; a flat 50 stopped a 100+ team league's link halfway (2026-11-24).
      maxUses: inviteMaxUsesFor(managerCount),
      isActive: true,
      bypassRankGate: false,
    },
  })
  const inviteUrl = `/join/${invite.token}`

  const visibility = leagueVisibility
  const isFinderListingActive = visibility === 'public'
  const finderListingHeadline = `${body.leagueName.trim()} | Rank ${minRankLevel}-${maxRankLevel}`
  const finderListingBody = JSON.stringify({
    leagueId: league.id,
    leagueName: body.leagueName.trim(),
    concept: formatId,
    sport,
    draftType: body.draftType,
    scoringPreset: body.scoringPreset,
    currentTeams: 1,
    maxTeams: managerCount,
    creatorRankLevel,
    minRankLevel,
    maxRankLevel,
    visibility,
    teamCount: managerCount,
    timezone: body.timezone ?? 'America/New_York',
    language: body.language ?? 'en',
    inviteUrl,
  })

  await tx.findLeagueListing.upsert({
    where: {
      leagueId_rosterId: {
        leagueId: league.id,
        rosterId: roster.id,
      },
    },
    create: {
      leagueId: league.id,
      rosterId: roster.id,
      sport,
      creatorRankLevel,
      minRankLevel,
      maxRankLevel,
      isActive: isFinderListingActive,
      headline: finderListingHeadline,
      body: finderListingBody,
    },
    update: {
      sport,
      creatorRankLevel,
      minRankLevel,
      maxRankLevel,
      isActive: isFinderListingActive,
      headline: finderListingHeadline,
      body: finderListingBody,
    },
  })

  const zombieTier =
    formatId === 'zombie' && body.conceptSetup && typeof body.conceptSetup === 'object'
      ? (body.conceptSetup.universe === 'MULTI_TIER' ? 'beta_trio' : 'single_gamma')
      : null

  const homepageUrl = buildPostCreateLeagueHomeHref({
    leagueId: league.id,
    leagueType: formatId,
    allowInviteLink: true,
    zombieUniverseTier: zombieTier,
  })

  if (bestBallSettings?.contestStructure === 'tournament') {
    const ends = tournamentRoundEnds(bestBallSettings)
    const contest = await tx.bestBallContest.create({ data: {
      name: league.name ?? 'Best Ball Tournament', sport, variant: 'tournament',
      podSize: bestBallSettings.podSize, rosterSize: draftRounds,
      rounds: ends.length, advancersPerPod: bestBallSettings.advancersPerPod ?? 1,
      cumulativeScoring: bestBallSettings.cumulativeScoring,
      resetBetweenRounds: bestBallSettings.resetBetweenRounds,
      scoringPeriod: bestBallSettings.scoringPeriod, draftType: coreDraft,
    } })
    await tx.league.update({ where: { id: league.id }, data: { bbContestId: contest.id, playoffTeams: 0, playoffStartWeek: ends.at(-1)! + 1 } })
  }

  log?.('canonical_transaction_success', { leagueId: league.id })

  return { leagueId: league.id, homepageUrl, inviteUrl }
}
