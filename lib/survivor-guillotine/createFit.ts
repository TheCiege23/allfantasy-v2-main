/**
 * Survivor Guilly from the create-league wizard.
 *
 * The wizard asks for a sport and a manager count; the season schedule (`buildSGSchedule`) has to
 * finish with exactly three finalists, so the rules are FITTED to the count rather than asked for.
 * The commissioner tunes everything else afterwards on `/survivor-guillotine/setup`, which edits
 * the same saved config.
 *
 * Every chop period removes one team except a Gauntlet period, which removes two, so a season of
 * `active` elimination periods with `gauntlet` of them in the Gauntlet removes `active + gauntlet`
 * teams. A count is fitted by keeping every period live (no `off` weeks) and growing the Gauntlet
 * for a large league; a small league instead starts eliminating later, with its first periods off.
 */

import { readEliminationOverrides } from '../season-week/eliminationCalendar'
import { resolveLeagueCreationSeason } from '../season-week/leagueCreationSeason'
import { isSurvivorPlanSport, SURVIVOR_PLAN_SPORTS, planRegularSeasonLastDay, planSeasonOpener, planWeekForInstant, planWeekWindow } from '../survivor/survivorPlanCalendar'
import { easternCalendarDay } from '../sports-data/easternGameDay'
import { wallClockToUtc } from '@/lib/timezone'
import type { SGCalendarEntry } from './operations'
import { normalizeConceptToFormat } from '@/lib/league-creation/canonical/normalizeConcept'
import { buildSGSchedule, defaultSGConfig, sgMaximumTribes } from './config'
import type { SGConfig, SGMode, SGSport } from './types'

/** The concept id the create wizard and `POST /api/leagues` use. */
const SG_CREATE_CONCEPT = 'survivor_guillotine'

export const SG_CREATE_SPORTS = SURVIVOR_PLAN_SPORTS
const SG_CREATE_MIN_TEAMS = 8
/** New leagues cap at 32 managers; NBA and MLB also at 30 clubs (lib/create-league-v2/rules-engine.ts). */
const SG_CREATE_MAX_TEAMS: Record<SGSport, number> = { NFL: 32, NBA: 30, NHL: 32, MLB: 30, NCAAF: 28, NCAAB: 32, SOCCER: 32 }
/** `defaultSGConfig` is a 22-team season: 10 tribal chops, a 3-period Gauntlet, 3 merged chops. */
export const SG_CREATE_DEFAULT_TEAMS = 22
export const SG_CREATE_TRIBE_COUNTS = [2, 3, 4] as const
const SG_CREATE_DEFAULT_TRIBES = 2

/** Merge lengths to try, closest to the default three first. */
const MERGE_PREFERENCE = [3, 2, 4, 1, 5, 6] as const

export function isSGCreateSport(sport: unknown): sport is SGSport {
  return isSurvivorPlanSport(sport)
}

/**
 * The default rules for `sport`, refitted to `teamCount` starting managers. `null` when no schedule
 * reaches three finalists — the caller refuses the count rather than saving a broken season.
 */
export function fitSGConfigForCreate(
  sport: SGSport,
  teamCount: number,
  tribeCount: number = SG_CREATE_DEFAULT_TRIBES,
): SGConfig | null {
  if (!Number.isInteger(teamCount) || !Number.isInteger(tribeCount)) return null
  const base = defaultSGConfig(sport)
  const slots = base.championshipPeriod - 1
  const chops = teamCount - 3
  for (let off = 0; off < slots; off++) {
    const active = slots - off
    const gauntletPeriods = chops - active
    if (gauntletPeriods < 0 || gauntletPeriods > 20) continue
    for (const mergedChopPeriods of MERGE_PREFERENCE) {
      if (mergedChopPeriods + gauntletPeriods > active) continue
      const periodOverrides: Record<number, SGMode> = {}
      for (let period = 1; period <= off; period++) periodOverrides[period] = 'off'
      const config: SGConfig = { ...base, teamCount, tribeCount, gauntletPeriods, mergedChopPeriods, periodOverrides }
      if (buildSGSchedule(config).errors.length === 0) return config
    }
  }
  return null
}

/** Starting manager counts the wizard offers and the create API accepts for `sport`. */
export function sgCreateTeamCounts(sport: SGSport): number[] {
  const counts: number[] = []
  for (let n = SG_CREATE_MIN_TEAMS; n <= SG_CREATE_MAX_TEAMS[sport]; n++) {
    if (fitSGConfigForCreate(sport, n)) counts.push(n)
  }
  return counts
}

function readSGCreateTribeCount(conceptSetup: Record<string, unknown> | null | undefined): number | null {
  const raw = conceptSetup?.survivorGuillotineTribeCount
  if (raw == null) return SG_CREATE_DEFAULT_TRIBES
  return (SG_CREATE_TRIBE_COUNTS as readonly unknown[]).includes(raw) ? (raw as number) : null
}

type SGCreateResolution =
  | { kind: 'not_sg' }
  | { kind: 'ok'; config: SGConfig; calendar?: Record<number, SGCalendarEntry> }
  | { kind: 'invalid'; path: string; message: string }

/**
 * Decides, BEFORE any write, whether a create request is a Survivor Guilly league and what rules it
 * will be saved with. An invalid request is refused whole: the league row and its rules commit in
 * one transaction, so there is never a plain redraft league left behind without its rules.
 */
export function resolveSGCreateConfig(body: {
  concept: string
  sport: unknown
  teamCount: number
  conceptSetup?: Record<string, unknown> | null
  draftAt?: Date
}): SGCreateResolution {
  if (!normalizeConceptToFormat(body.concept)?.aliasTags.includes(SG_CREATE_CONCEPT)) return { kind: 'not_sg' }
  if (!isSGCreateSport(body.sport)) {
    return { kind: 'invalid', path: 'sport', message: 'Choose a sport with a supported Survivor Guillotine calendar.' }
  }
  const usePlan = body.conceptSetup?.survivorGuillotineEliminationOverrides !== undefined
  const tribeCount = usePlan
    ? body.conceptSetup?.survivorGuillotineTribeCount ?? sgPlannedTribeOptions(body.sport, body.teamCount)[0]
    : readSGCreateTribeCount(body.conceptSetup)
  if (typeof tribeCount !== 'number') {
    return { kind: 'invalid', path: 'conceptSetup.survivorGuillotineTribeCount', message: 'Choose 2, 3 or 4 tribes.' }
  }
  if (usePlan) {
    const setup = body.conceptSetup
    try {
      const plan = planSGSeason({ sport: body.sport, teamCount: body.teamCount, tribeCount,
        draftAt: body.draftAt, overrides: setup?.survivorGuillotineEliminationOverrides })
      return { kind: 'ok', ...plan, config: withTypedFaabBudget(plan.config, setup) }
    } catch (error) {
      return { kind: 'invalid', path: 'conceptSetup.survivorGuillotineEliminationOverrides',
        message: error instanceof Error ? error.message : 'Invalid Survivor Guillotine season calendar.' }
    }
  }
  const config = body.teamCount <= SG_CREATE_MAX_TEAMS[body.sport] && body.teamCount >= SG_CREATE_MIN_TEAMS
    ? fitSGConfigForCreate(body.sport, body.teamCount, tribeCount)
    : null
  if (!config) {
    return {
      kind: 'invalid',
      path: 'teamCount',
      // The largest size the season can finish (NCAAF's 14 periods stop at 28, under its 32 cap).
      message: `Survivor Guilly needs ${SG_CREATE_MIN_TEAMS}–${Math.max(...sgCreateTeamCounts(body.sport))} managers for ${body.sport}.`,
    }
  }
  return { kind: 'ok', config: withTypedFaabBudget(config, body.conceptSetup) }
}

/** The budget typed on the create form (validateCreateLeague has checked it); these rules set every balance from it. */
function withTypedFaabBudget(config: SGConfig, setup: Record<string, unknown> | null | undefined): SGConfig {
  return typeof setup?.faabBudget === 'number' ? { ...config, faabBudget: setup.faabBudget } : config
}

/** Build the persisted calendar from the same, verified fantasy weeks as Survivor. */
export function planSGSeason(input: { sport: SGSport; teamCount: number; tribeCount: number; draftAt?: Date;
  now?: Date; overrides?: unknown; season?: number; endPeriod?: number }): { config: SGConfig; calendar: Record<number, SGCalendarEntry> } {
  const { sport, teamCount, tribeCount } = input
  if (!Number.isInteger(teamCount) || teamCount < SG_CREATE_MIN_TEAMS || teamCount > SG_CREATE_MAX_TEAMS[sport]) {
    throw new Error('Choose a supported manager count for this sport.')
  }
  if (!sgPlannedTribeOptions(sport, teamCount).includes(tribeCount)) throw new Error('Choose an equal starting tribe split with at least three managers per tribe.')
  const now = input.now ?? new Date()
  const season = input.season ?? resolveLeagueCreationSeason(sport, now)
  const opener = planSeasonOpener(sport, season)
  const lastDay = planRegularSeasonLastDay(sport, season)
  if (!opener || !lastDay) throw new Error('This sport’s season calendar has not been verified yet.')
  const cutoff = planWeekForInstant(sport, season, new Date(lastDay + 'T12:00:00Z'))
  if (!cutoff) throw new Error('The championship scoring period is unavailable.')
  const defaultEndPeriod = sport === 'NFL' ? Math.min(17, cutoff) : cutoff
  const championshipPeriod = input.endPeriod ?? defaultEndPeriod
  if (!Number.isInteger(championshipPeriod) || championshipPeriod < 1 || championshipPeriod > cutoff) {
    throw new Error('Choose a championship period within the verified regular season.')
  }
  const instant = input.draftAt && input.draftAt > now ? input.draftAt : now
  const current = planWeekForInstant(sport, season, instant)
  const beforeOpener = (easternCalendarDay(instant)?.getTime() ?? Infinity) < Date.parse(opener)
  const firstPeriod = beforeOpener ? 1 : (current ?? cutoff) + 1
  const config: SGConfig = { ...defaultSGConfig(sport, championshipPeriod), teamCount, tribeCount, gauntletPeriods: 0,
    tribeFormation: 'random', eliminationPlan: { firstPeriod, overrides: readEliminationOverrides(input.overrides === undefined ? {} : input.overrides, firstPeriod, championshipPeriod) } }
  const schedule = buildSGSchedule(config)
  if (schedule.errors.length) throw new Error(schedule.errors.join(' '))
  const calendar: Record<number, SGCalendarEntry> = {}
  for (const row of schedule.periods) {
    const window = sgScoringWindow(sport, season, row.period)
    if (!window) throw new Error('A scoring period is missing its verified dates.')
    calendar[row.period] = { scoringStartsAt: window.start.toISOString(), scoringEndsAt: window.end.toISOString(),
      ceremonyAt: new Date(window.end.getTime() + 2 * 3_600_000).toISOString() }
  }
  return { config, calendar }
}

/** Daily sport windows are Eastern calendar dates. Football periods already use kickoff instants. */
export function sgScoringWindow(sport: SGSport, season: number, period: number) {
  const window = planWeekWindow(sport, season, period)
  if (!window || sport === 'NFL' || sport === 'NCAAF') return window
  const start = wallClockToUtc(window.start.toISOString().slice(0, 10), '00:00', 'America/New_York')
  const end = wallClockToUtc(window.end.toISOString().slice(0, 10), '00:00', 'America/New_York')
  return start && end ? { start, end } : null
}

export function sgPlannedTribeOptions(sport: SGSport, teamCount: number): number[] {
  const choices = Array.from({ length: sgMaximumTribes(sport, true) - 1 }, (_, index) => index + 2)
  return choices.filter(tribes => teamCount % tribes === 0 && teamCount / tribes >= 3)
}

export type SGHandsOffFit = { tribeOptions: number[]; reason: null | 'no_dates' | 'uneven_tribes' | 'season_too_short' }

/**
 * Whether AllFantasy can run this season by itself, and with which starting tribe counts: it forms the tribes, dates
 * every period, chops and crowns one winner. `reason` says why it cannot, for the create screen.
 */
export function sgHandsOffFit(input: { sport: SGSport; teamCount: number; draftAt?: Date; now?: Date }): SGHandsOffFit {
  const now = input.now ?? new Date()
  const season = resolveLeagueCreationSeason(input.sport, now)
  if (!planSeasonOpener(input.sport, season) || !planRegularSeasonLastDay(input.sport, season)) return { tribeOptions: [], reason: 'no_dates' }
  const equal = sgPlannedTribeOptions(input.sport, input.teamCount)
  if (!equal.length) return { tribeOptions: [], reason: 'uneven_tribes' }
  const tribeOptions = equal.filter((tribeCount) => {
    try {
      planSGSeason({ ...input, tribeCount, now })
      return true
    } catch {
      return false
    }
  })
  return tribeOptions.length ? { tribeOptions, reason: null } : { tribeOptions, reason: 'season_too_short' }
}

export function sgSetupHref(leagueId: string): string {
  return `/survivor-guillotine/setup?leagueId=${encodeURIComponent(leagueId)}`
}
