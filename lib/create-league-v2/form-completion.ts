/**
 * Create League v2 — completion checks with user-facing messages.
 * Keeps parity with legacy `isFormComplete` rules while adding draft/scoring/team validation.
 */

import { MAX_NATIVE_TEAMS } from '@/lib/league/teamCountLimits'
import type { LeagueTypeId } from '@/lib/league-creation-wizard/types'
import type { CreateLeagueV2State } from './state'
import { MIN_CREATE_FAAB_BUDGET, createFaabBudget } from './faabBudget'
import { createPositionLimits } from './positionLimits'
import { faabBudgetRefusal } from '@/lib/waiver-wire/faabBudgetLimit'
import {
  getDefaultKeeperSetup,
  getEffectiveLeagueType,
  isDynastyConcept,
  isKingOfTheHillSelected,
  resolveBestBallSetupForWizard,
} from './state'
import { KOTH_MAX_TEAMS, KOTH_MIN_TEAMS, KOTH_TEAM_COUNTS, checkKothCreateSetup } from '@/lib/king-of-the-hill/creation'
import {
  getDraftTypeOptions,
  getIdpDraftTypeOptions,
  getScoringPresetOptionsForSelection,
  getTeamCountOptions,
  getSurvivorTribeOptions,
} from './rules-engine'
import { isUniversalTeamCount } from '@/lib/create-league-v2/simple-create'
import { buildSurvivorFullSeasonPlan, survivorSeasonDatesOnFile } from '@/lib/survivor/survivorFullSeasonPlan'
import { isSurvivorPlanSport } from '@/lib/survivor/survivorPlanCalendar'
import { SURVIVOR_CAST_SIZE_MIN } from '@/lib/league-creation-wizard/sport-team-limits'
import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import { normalizeSurvivorFoundationSettings } from '@/lib/survivor/survivorSettings'
import { readSurvivorLateSeasonSettings } from '@/lib/survivor/lateSeasonSettings'
import { resolveLeagueCreationSeason } from '@/lib/season-week/leagueCreationSeason'
import { toUtc } from '@/lib/timezone'
import { parseSurvivorDuesUsd } from '@/lib/survivor/survivorCreationAvailability'
import { bestBallMaxRegularWeeks } from '@/lib/bestball/rules'
import { bestBallCompetitionOf, bestBallHasPlayoffs } from '@/lib/create-league-v2/bestBallWizard'
import { checkNewBestBallLeaguePool, type BestBallPoolCheck } from '@/lib/bestball/poolCapacity'
import { checkNewLeaguePlayerSupply, type PlayerSupplyCheck } from '@/lib/league-creation/playerSupply'
import { sportOffersTePremium } from '@/lib/nfl-scoring/nflScoringSeedForCreate'

export type CreateLeagueCompletionIssue = {
  code: string
  message: string
}

export function survivorAvailabilityForWizard(sport: string, now = new Date()) {
  if (!isSurvivorPlanSport(sport)) return null
  const season = resolveLeagueCreationSeason(sport, now)
  if (!survivorSeasonDatesOnFile(sport, season)) return { reason: 'calendar_pending', season } as const
  return survivorPlanRefusal({ sport }, SURVIVOR_CAST_SIZE_MIN, undefined, now)
    ? { reason: 'season_ended', season: season + 1 } as const
    : null
}

const survivorAvailabilityMessages = defineMessages({
  en: {
    calendar_pending: (season: number, sport: string) => 'Available once the ' + season + ' ' + sport + ' schedule is confirmed.',
    season_ended: (season: number, sport: string) => 'Back for the ' + season + ' ' + sport + ' season.',
  },
  es: {
    calendar_pending: (season: number, sport: string) => 'Disponible cuando se confirme el calendario de ' + sport + ' ' + season + '.',
    season_ended: (season: number, sport: string) => 'Vuelve para la temporada ' + season + ' de ' + sport + '.',
  },
})

export function survivorAvailabilityMessage(sport: string, availability: NonNullable<ReturnType<typeof survivorAvailabilityForWizard>>, language: string = 'en') {
  return messagesFor(survivorAvailabilityMessages, language)[availability.reason](availability.season, sport)
}

/** The plan's refusal for this cast and draft instant, or null when the season fits. */
function survivorPlanRefusal(state: Pick<CreateLeagueV2State, 'sport'>, castSize: number, draftAt?: Date, now = new Date()): string | null {
  try {
    const exile = normalizeSurvivorFoundationSettings({})
    buildSurvivorFullSeasonPlan({
      sport: state.sport,
      season: resolveLeagueCreationSeason(state.sport, now),
      castSize,
      now,
      draftAt,
      exileEnabled: exile.exileIslandEnabled,
      // The wizard has no return-week field, so the plan picks one that fits the remaining season.
      finalistCount: readSurvivorLateSeasonSettings({}).finalistCount,
    })
    return null
  } catch (error) {
    return error instanceof Error ? error.message : 'Not enough season remains for this cast.'
  }
}

/**
 * A refusal that is NOT about the season running out: that season's dates are not on file. Every
 * other refusal of a cast that no size fixes (too few voting weeks, or no room left for the Exile
 * return) comes down to the season being nearly over, and is said that way. Asked of the calendar
 * itself, not read out of the message, so rewording the message cannot change which one is shown.
 */
function survivorScheduleMissing(state: CreateLeagueV2State): boolean {
  const sport = state.sport.toUpperCase()
  return isSurvivorPlanSport(sport) && !survivorSeasonDatesOnFile(sport, resolveLeagueCreationSeason(state.sport))
}

function shiftDay(day: string, days: number): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

function dayLabel(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d)),
  )
}

/** Today's calendar day in the league's timezone, as YYYY-MM-DD; null for a zone Intl does not know. */
function todayIn(timeZone: string): string | null {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  } catch {
    return null
  }
}

/**
 * The last draft day that still fits this cast, at the time of day already chosen. A later draft
 * only ever leaves less season, so the days that fit are a run starting today: binary search it.
 */
function latestSurvivorDraftDay(state: CreateLeagueV2State, timeZone: string): string | null {
  const today = todayIn(timeZone)
  const chosen = state.draftDate.trim()
  if (!today || !/^\d{4}-\d{2}-\d{2}$/.test(chosen) || chosen <= today) return null
  const fitsOn = (day: string) => survivorPlanRefusal(state, state.teamCount, toUtc(day, state.draftTime, timeZone)) === null
  if (!fitsOn(today)) return null
  let lo = 0 // fits
  let hi = Math.round((Date.parse(`${chosen}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) // refused
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    if (fitsOn(shiftDay(today, mid))) lo = mid
    else hi = mid
  }
  return shiftDay(today, lo)
}

/** The Survivor season check, phrased for the step that can fix it (see the call site). */
function survivorSeasonIssue(state: CreateLeagueV2State): CreateLeagueCompletionIssue | null {
  const timeZone = state.timezone.trim() || 'America/New_York' // the server's fallback zone
  const dated = state.draftScheduleLater !== true && Boolean(state.draftDate.trim()) && Boolean(state.draftTime.trim())
  const draftAt = dated ? toUtc(state.draftDate, state.draftTime, timeZone) : undefined
  const sport = state.sport.toUpperCase()

  if (draftAt && draftAt.getTime() <= Date.now()) {
    return { code: 'survivor_draft_in_past', message: 'Pick a Survivor draft date and time that has not passed yet.' }
  }
  if (survivorPlanRefusal(state, state.teamCount, draftAt) === null) return null

  // Does the cast fit a draft today? Then the DATE is the problem, and the Draft step can fix it.
  const todayRefusal = survivorPlanRefusal(state, state.teamCount)
  if (draftAt && todayRefusal === null) {
    const latest = latestSurvivorDraftDay(state, timeZone)
    return {
      code: 'survivor_season_too_short',
      message: latest
        ? `${state.teamCount} managers need more of the ${sport} season than a ${dayLabel(state.draftDate.trim())} draft leaves. Draft by ${dayLabel(latest)}, or pick a smaller cast.`
        : `${state.teamCount} managers need more of the ${sport} season than that draft date leaves. Pick an earlier date, or a smaller cast.`,
    }
  }

  /*
   * Too big for any draft from today on: the cast size is the problem, on Basics. When SOME size
   * still fits, the team-count options already leave this one out (rules-engine
   * survivorCastSizesThatFitNow), so `team_count_invalid` has said which sizes work and a second
   * message on the same field would only repeat it. Speak only when no size fits, where the
   * options keep the full list and nothing else explains the refusal.
   */
  if (!getTeamCountOptions(state.sport, 'survivor', state.soccerPipeline).includes(state.teamCount)) return null
  const message = todayRefusal ?? 'Not enough season remains for this cast.'
  return {
    code: 'survivor_cast_too_large',
    message: survivorScheduleMissing(state) ? message : `There is not enough of the ${sport} season left to start a Survivor league.`,
  }
}

function isKeeperSetupValid(k: ReturnType<typeof getDefaultKeeperSetup>): boolean {
  if (k.keeperMaxKeepers < 1 || k.keeperMaxKeepers > 32) return false
  if (k.keeperMaxYears < 0 || k.keeperMaxYears > 20) return false
  if (k.keeperRoundPenalty < -1 || k.keeperRoundPenalty > 10) return false
  return true
}

/**
 * Returns blocking issues that prevent POST /api/leagues (or tournament create).
 */
export function analyzeCreateLeagueCompletion(state: CreateLeagueV2State): CreateLeagueCompletionIssue[] {
  const issues: CreateLeagueCompletionIssue[] = []
  const lt = getEffectiveLeagueType(state)

  if (!lt) {
    issues.push({ code: 'concept_required', message: 'Choose a league concept to continue.' })
    return issues
  }

  if (lt === 'survivor' && !getSurvivorTribeOptions(state.teamCount).includes(state.survivorTribeCount)) {
    issues.push({ code: 'survivor_tribes_invalid', message: 'Choose a valid starting tribe count for this cast size.' })
  }
  if (lt === 'survivor' && state.survivorEntryFeeMode === 'paid' && parseSurvivorDuesUsd(state.survivorDuesUsd ?? '') === 'invalid') {
    issues.push({ code: 'survivor_dues_invalid', message: 'Enter a dues amount greater than zero, or leave it blank.' })
  }

  if (!state.sport) {
    issues.push({ code: 'sport_required', message: 'Select a sport.' })
  }

  if (!state.scoringPresetId?.trim()) {
    issues.push({ code: 'scoring_required', message: 'Choose a scoring preset.' })
  } else {
    const presetOpts = getScoringPresetOptionsForSelection({
      leagueType: lt,
      sport: state.sport,
      idpSelected: state.idpSelected,
      kothSelected: isKingOfTheHillSelected(state),
    })
    if (presetOpts.length > 0 && !presetOpts.some((p) => p.id === state.scoringPresetId)) {
      issues.push({
        code: 'scoring_invalid',
        message: 'This scoring preset is not available for the selected sport and concept. Pick another preset.',
      })
    }
  }

  if (!(state.teamCount > 0)) {
    issues.push({ code: 'team_count_required', message: 'Choose a valid team or pool size.' })
  } else if (lt === 'redraft' && !isUniversalTeamCount(state.teamCount)) {
    issues.push({
      code: 'team_count_invalid',
      message: `Team count must be from 2 through ${MAX_NATIVE_TEAMS}.`,
    })
  } else {
    const allowedTeams = getTeamCountOptions(state.sport, lt, state.soccerPipeline)
    if (!allowedTeams.includes(state.teamCount)) {
      issues.push({
        code: 'team_count_invalid',
        message: `Team count must be one of the supported sizes for this format (${allowedTeams.slice(0, 6).join(', ')}${allowedTeams.length > 6 ? ', …' : ''}).`,
      })
    }
  }

  if (isKingOfTheHillSelected(state)) {
    // The same checks the server runs (lib/king-of-the-hill/creation.ts), so the form never sends a refusal.
    if (state.teamCount > 0 && !KOTH_TEAM_COUNTS.includes(state.teamCount) && !issues.some((issue) => issue.code === 'team_count_invalid')) {
      issues.push({ code: 'team_count_invalid', message: `A King of the Hill league has ${KOTH_MIN_TEAMS} to ${KOTH_MAX_TEAMS} teams.` })
    }
    const refused = checkKothCreateSetup({ kingOfTheHill: { ...state.kingOfTheHill, baseFormat: lt } })
    if (refused) issues.push({ code: 'koth_rules_invalid', message: refused.message })
  }

  const faabBudget = createFaabBudget(state)
  if (faabBudget && !faabBudget.ok) {
    issues.push({ code: 'faab_budget_invalid', message: faabBudgetRefusal(MIN_CREATE_FAAB_BUDGET) })
  }

  const positionLimitsProblem = createPositionLimits(state)?.problem
  if (positionLimitsProblem) issues.push({ code: 'position_limits_invalid', message: positionLimitsProblem })

  const nameLen = state.name.trim().length
  if (nameLen < 3 || nameLen > 100) {
    issues.push({
      code: 'league_name_invalid',
      message: nameLen === 0 ? 'Give your league a name.' : 'League name must be between 3 and 100 characters.',
    })
  }

  if (!state.draftType) {
    issues.push({ code: 'draft_required', message: 'Choose a draft type.' })
  } else {
    const allowedDraftIds = new Set(
      (state.idpSelected ? getIdpDraftTypeOptions() : getDraftTypeOptions(lt, state.sport)).map((o) => o.id),
    )
    if (!allowedDraftIds.has(state.draftType)) {
      issues.push({
        code: 'draft_invalid',
        message: 'This draft type is not valid for the selected sport and league format.',
      })
    }
  }

  // "Schedule later" is a real answer, not a missing one: the date is set after creation.
  if (state.draftScheduleLater !== true) {
    if (!state.draftDate.trim()) {
      issues.push({ code: 'draft_date_required', message: 'Choose a draft date, or pick "Schedule later".' })
    }

    if (!state.draftTime.trim()) {
      issues.push({ code: 'draft_time_required', message: 'Choose a draft time, or pick "Schedule later".' })
    }
  }

  if (!state.timezone.trim()) {
    issues.push({ code: 'timezone_required', message: 'Choose a timezone.' })
  }

  /*
   * Survivor eliminates at most one manager per scoring period, so a cast needs roughly one
   * period per manager: 24 in the NBA's 25-week season fits only when the draft lands in the
   * opening week. The server refuses such a league (validateCreateLeague builds the same plan);
   * this mirror surfaces the refusal on the wizard, where the cast and the draft date can
   * still change. Same inputs as the server: the wizard sends no Exile or finalist overrides,
   * so the foundation defaults apply on both sides.
   *
   * ⚠ IT RUNS WITH OR WITHOUT A DRAFT DATE, BECAUSE THE SERVER DOES. With "Schedule later" (or a
   * date not filled in yet) the wizard sends no date and the server plans from today, so this
   * check used to stay silent and the refusal arrived only when Create was pressed. And WHICH
   * step owns the problem depends on its cause (lib/create-league-v2/step-validation.ts):
   * - too big even for a draft today → `survivor_cast_too_large`, on Basics beside the team count;
   * - fits today but not on the chosen date → `survivor_season_too_short`, on Draft beside the date.
   * The second used to be filed under Basics, so Next on the Draft step never saw it and it first
   * appeared on Review.
   */
  if (lt === 'survivor' && isSurvivorPlanSport(state.sport)) {
    const availability = survivorAvailabilityForWizard(state.sport)
    if (availability) issues.push({ code: 'survivor_unavailable', message: survivorAvailabilityMessage(state.sport, availability) })
    else {
      const issue = survivorSeasonIssue(state)
      if (issue) issues.push(issue)
    }
  }

  // TE premium turned on must say how much: the commissioner picks the per-catch amount.
  if (sportOffersTePremium(state.sport) && state.tePremium === true && typeof state.tePremiumPoints !== 'number') {
    issues.push({ code: 'te_premium_points_required', message: 'Choose how many extra points a tight end gets per catch, or turn TE premium off.' })
  }

  if (lt === 'tournament') {
    const poolOpts = getTeamCountOptions(state.sport, lt, state.soccerPipeline)
    if (!poolOpts.includes(state.teamCount)) {
      issues.push({
        code: 'tournament_pool_invalid',
        message: 'Pick a valid tournament participant pool size.',
      })
    }
    if (state.tournamentPoolSize !== state.teamCount) {
      issues.push({
        code: 'tournament_pool_mismatch',
        message: 'Tournament pool size must match the selected tier. Re-select your pool size.',
      })
    }
  }

  if (isDynastyConcept(lt)) {
    const d = state.dynasty
    if (d.draftMode === 'scheduled' && !d.draftDateUtc.trim()) {
      issues.push({
        code: 'dynasty_draft_date',
        message: 'Set a startup draft date/time, or switch draft mode to Offline.',
      })
    }
    if (d.playoffTeamCount < 2 || d.playoffTeamCount > state.teamCount) {
      issues.push({
        code: 'dynasty_playoff_teams',
        message: `Playoff teams must be between 2 and your league size (${state.teamCount}).`,
      })
    }
    if (d.playoffByeCount < 0 || d.playoffByeCount >= d.playoffTeamCount) {
      issues.push({
        code: 'dynasty_playoff_byes',
        message: 'Playoff byes must be less than the number of playoff teams.',
      })
    }
    if (d.benchCount < 0 || d.irCount < 0 || d.taxiSlotCount < 0) {
      issues.push({
        code: 'dynasty_roster_counts',
        message: 'Bench, IR, and taxi counts cannot be negative.',
      })
    }
    if (d.rookieDraftRounds < 1 || d.futurePickTradeYears < 1) {
      issues.push({
        code: 'dynasty_rookie_future',
        message: 'Rookie draft rounds and future pick trade years must be at least 1.',
      })
    }
  }

  if (lt === 'keeper') {
    const k = state.keeper ?? getDefaultKeeperSetup()
    if (!isKeeperSetupValid(k)) {
      issues.push({
        code: 'keeper_settings',
        message: 'Adjust the keeper rules (keepers 1–32, years 0–20).',
      })
    }
  }

  if (lt === 'best_ball') {
    const bb = resolveBestBallSetupForWizard(state)
    if (!bb.lineupTemplateId.trim() || !bb.rosterTemplateId.trim()) {
      issues.push({
        code: 'best_ball_templates',
        message: 'Choose lineup and roster templates for Best Ball.',
      })
    }
    if (bb.regularSeasonLength < 1 || bb.regularSeasonLength > 60) {
      issues.push({
        code: 'best_ball_season',
        message: 'Regular season length must be between 1 and 60 weeks.',
      })
    }
    if (bestBallCompetitionOf(bb) !== 'tournament') {
      const playoffTeams = bestBallHasPlayoffs(bb) ? bb.playoffTeams : 0
      const maxWeeks = bestBallMaxRegularWeeks(state.sport, playoffTeams)
      if ((state.sport !== 'NCAAF' || playoffTeams < 2) && bb.regularSeasonLength > maxWeeks) {
        issues.push({ code: 'best_ball_calendar', message: "The regular season and playoffs must fit in the sport's season." })
      }
    }
    if (bb.playoffTeams < 0 || bb.playoffTeams > state.teamCount) {
      issues.push({
        code: 'best_ball_playoffs',
        message: 'Playoff team count cannot exceed league size.',
      })
    }
    if (bb.draftMode === 'snake' && bb.thirdRoundReversal && state.draftType !== 'snake') {
      issues.push({
        code: 'best_ball_3rr',
        message: 'Third-round reversal requires a snake draft type.',
      })
    }
  }

  // The same pool check POST /api/leagues refuses on (validateCreateLeague.ts), so the wizard says why first.
  const pool = bestBallPoolCheckForWizard(state)
  for (const refusal of pool?.refusals ?? []) {
    issues.push({ code: 'best_ball_pool', message: refusal.message })
  }
  const supply = playerSupplyCheckForWizard(state)
  if (supply && !supply.ok && supply.message) issues.push({ code: 'player_supply', message: supply.message })

  return issues
}

/**
 * The best ball pool check for the league the wizard is about to create (lib/bestball/poolCapacity.ts):
 * Classic Best Ball, or a Guilly league with best ball lineups. Null for every other league. Its
 * `warnings` are shown beside the team count; its `refusals` block creation (above).
 */
export function bestBallPoolCheckForWizard(state: CreateLeagueV2State): BestBallPoolCheck | null {
  const lt = getEffectiveLeagueType(state)
  const leagueType = lt === 'best_ball' && !state.idpSelected ? 'best_ball' : lt === 'guillotine' && state.guillotineBestBall === true ? 'guillotine' : null
  if (!leagueType || !(state.teamCount > 0)) return null
  return checkNewBestBallLeaguePool({ sport: state.sport, leagueType, teamCount: state.teamCount })
}

/**
 * The player supply check for the league the wizard is about to create (lib/league-creation/
 * playerSupply.ts): a pro-sport Redraft or Dynasty league. Null for every other league.
 */
export function playerSupplyCheckForWizard(state: CreateLeagueV2State): PlayerSupplyCheck | null {
  const lt = getEffectiveLeagueType(state)
  if ((lt !== 'redraft' && lt !== 'dynasty') || !(state.teamCount > 0)) return null
  const check = checkNewLeaguePlayerSupply({ sport: state.sport, leagueType: state.idpSelected ? 'idp' : lt, teamCount: state.teamCount })
  return check.verified ? check : null
}

export function isFormComplete(state: CreateLeagueV2State): boolean {
  return analyzeCreateLeagueCompletion(state).length === 0
}

/** Defaults sanity — used by tests / tooling (not all concepts have bespoke wizard fields yet). */
export function getConceptDefaultNotes(leagueType: LeagueTypeId): string {
  const map: Partial<Record<LeagueTypeId, string>> = {
    redraft: 'Seasonal refresh; typical snake or auction startup.',
    dynasty: 'Multi-year rosters; taxi + rookie drafts in Advanced.',
    keeper: 'Hold a limited number of players each season.',
    best_ball: 'Weekly optimal lineup scoring; draft modes vary by sport.',
    guillotine: 'Weekly elimination until one champion remains.',
    survivor: 'Tribe-based elimination brackets.',
    survivor_guillotine: 'Tribes compete for immunity; the lowest score is chopped each period.',
    zombie: 'Thematic elimination league format.',
    tournament: 'Large participant pool split into feeder leagues.',
    salary_cap: 'Cap-based roster construction.',
    devy: 'College prospects carried through to the NFL.',
    c2c: 'College-to-pros progression league.',
    big_brother: 'Nomination-style weekly gameplay.',
  }
  return map[leagueType] ?? 'Configure draft and scoring, then review before create.'
}
