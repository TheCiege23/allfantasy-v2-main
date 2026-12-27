import { isBestBallNoPlayoffLeague } from '@/lib/bestball/noPlayoffSeason'
import { isNativeTournamentLeague } from '@/lib/bestball/tournamentCalendar'
/**
 * The week roller: the caller `advance_week` never had.
 *
 * 🛑 `advance_week` HAS EXISTED, CORRECT AND GUARDED, WITH NO CALLER BUT A TEST.
 * `planCanonicalScheduleWeekTransition` refuses an incomplete week, rolls into
 * `regular_season_complete` at the end of the regular season, and auto-generates
 * the playoff bracket when it does. Nothing in the product invoked it: not a
 * cron, not a button — the only client reference to `/api/redraft/schedule` is a
 * GET. So every season in production sits at `currentWeek = 1` forever, and the
 * bracket generator that fires on `regular_season_complete` has never run.
 *
 * This module supplies the caller and nothing else. It deliberately adds no
 * guard of its own: the "every matchup finalized" rule already lives in the
 * schedule runtime and duplicating it here is the two-implementations bug. What
 * this decides is only *whether the real-world week is over*, which the schedule
 * runtime cannot know — and then it asks, and reports what it was told.
 */

import { prisma as defaultPrisma } from '@/lib/prisma'
import type { PrismaClient } from '@prisma/client'
import { advanceNflRedraftScheduleWeek } from '@/lib/schedule-runtime'
import {
  advanceNflRedraftPlayoffRuntimeRound,
  generateNflRedraftPlayoffRuntimeBracket,
} from '@/lib/playoff-runtime'
import { finalizeSeasonAndEnterOffseason } from '@/lib/redraft/offseason/finalizeSeasonAndEnterOffseason'
import { REDRAFT_SEASON_STATUS, engineSeasonScope } from '@/lib/redraft/seasonStatus'
import { collegeWeekSettlesAt } from '@/lib/redraft/ncaabWeekEvidence'
import { resolveRegularSeasonEndWeek } from './leagueSeasonWeek'
import { activateImportedMlbSeasons } from './activateImportedMlbSeasons'
import { activateDynastyNewSeasonsAtKickoff, type KickoffActivationOutcome } from '@/lib/redraft/offseason/startDynastyNewSeason'
import { openDynastyRookieDraftsOnCalendar, type RookieDraftOpenOutcome } from '@/lib/redraft/offseason/openRookieDraftsOnCalendar'
import { NATIVE_PLATFORM_VALUES } from '@/lib/dashboard/platform-label'
import { resolveSeasonWeekForRedraftSeason } from './seasonWeekService'
import type { LeagueSeasonWeekResolution } from './types'

/** Why a season was left where it is. Every one is a normal outcome, not an error. */
export type WeekRollHoldReason =
  /** The sport has not kicked off, or the league starts later than the sport. */
  | 'PRESEASON'
  /** The resolver declined to name a week — unsupported sport, no schedule, bad data. */
  | 'WEEK_UNRESOLVED'
  /** The real-world slate for the league's current week is still being played. */
  | 'SLATE_IN_PROGRESS'
  /** The regular season is over; the playoff machine owns the league from here. */
  | 'REGULAR_SEASON_ENDED'
  /** The schedule runtime refused — most often because a matchup has not finalized. */
  | 'RUNTIME_REFUSED'
  /**
   * A college basketball week inside the provider's correction period (`collegeWeekSettlesAt`).
   *
   * The finalizer waits up to seven days for corrected box scores, and by then the next week has just
   * ended, so a league is in this wait almost all season. Reported as a refusal it marked this job
   * `partial` every hour (measured 2026-12-27: week 7 closed at 00:01Z, week 8 "failed" at 01:01Z).
   * Once the period ends an unfinished week is a RUNTIME_REFUSED failure again.
   */
  | 'WEEK_SETTLING'
  /**
   * The schedule runtime does not cover this league's format at all.
   *
   * ⚠ THIS IS A SEPARATE REASON FROM `RUNTIME_REFUSED` BECAUSE IT IS PERMANENT.
   * `resolveNflRedraftScheduleRuntime` covers `runsStandardWeeklySeason` — a
   * season-capable sport in a standard weekly format (redraft, keeper, dynasty,
   * best ball, …). A guillotine, survivor, zombie or tournament league, which runs
   * its own engine but DOES carry a `RedraftSeason`, is refused every single time.
   * (Until 2026-09-24 it also refused every keeper, dynasty and best-ball league
   * and every non-NFL sport, which left them on week 1 forever.)
   * Counting that as a failure would mark this job `partial` on every hourly run
   * forever, which is how a real signal gets trained out of a dashboard. It is a
   * coverage gap to be reported once, not an incident to be raised hourly.
   */
  | 'FORMAT_NOT_SUPPORTED'

export type WeekRollPlan =
  | { action: 'advance'; fromWeek: number; toWeek: number }
  | { action: 'hold'; reason: WeekRollHoldReason; detail?: string }

export type PlanWeekRollInput = {
  resolution: LeagueSeasonWeekResolution
  /** `RedraftSeason.currentWeek` as stored. */
  currentWeek: number
  totalWeeks: number
  playoffStartWeek: number
  /** Which sport week the league's fantasy week 1 maps to. Defaults to 1. */
  anchorSportWeek?: number
}

/**
 * Decide whether a league's week is over, from the schedule alone.
 *
 * ⚠ ON THE SPORT-WEEK COMPARISON, AND A CLAIM THAT WAS RETRACTED HERE. This
 * comment first said comparing `fantasyWeek > currentWeek` instead "is right
 * only when the anchor is 1". That is false. Since
 * `fantasyWeek = sportWeek - anchor + 1` and `leagueSportWeek = currentWeek +
 * anchor - 1`, the two comparisons are algebraically the same expression; a
 * sweep of anchor 1-6 against weeks 1-20 finds zero cases where they disagree,
 * and the mutation swapping one for the other failed to turn a single test red —
 * which is how the wrong claim was caught.
 *
 * The sport-week form is kept for a smaller, true reason: `thisWeekFinished`
 * on the next line MUST compare sport weeks, so expressing both in the same
 * units keeps one unit inside one function.
 *
 * ⚠ The real hazard is a mismatch, not a formulation: `anchorSportWeek` here has
 * to be the same anchor that produced `resolution.fantasyWeek`, or the two halves
 * of this function are measuring different seasons. Today nothing passes one and
 * both default to 1, so it cannot bite yet — it will the moment a late-starting
 * league gets a stored anchor.
 */
export function planWeekRoll(input: PlanWeekRollInput): WeekRollPlan {
  const { resolution, currentWeek } = input

  if (!resolution.ok) {
    return { action: 'hold', reason: 'WEEK_UNRESOLVED', detail: resolution.reason }
  }
  if (resolution.phase === 'preseason') {
    return { action: 'hold', reason: 'PRESEASON' }
  }

  const regularSeasonEndWeek = resolveRegularSeasonEndWeek(input)
  if (currentWeek > regularSeasonEndWeek) {
    return { action: 'hold', reason: 'REGULAR_SEASON_ENDED' }
  }

  const anchor = Math.max(1, input.anchorSportWeek ?? 1)
  const leagueSportWeek = Math.max(1, currentWeek) + anchor - 1

  // The sport has moved past the league's week: that week is finished whatever
  // its own slate rows now say.
  const sportMovedOn = resolution.sportWeek > leagueSportWeek
  // Still on the league's week, and every game in it is played.
  const thisWeekFinished =
    resolution.sportWeek === leagueSportWeek && resolution.sportWeekComplete

  if (!sportMovedOn && !thisWeekFinished) {
    return { action: 'hold', reason: 'SLATE_IN_PROGRESS', detail: resolution.state }
  }

  return {
    action: 'advance',
    fromWeek: Math.max(1, currentWeek),
    // `advance_week` clamps to the regular-season length itself and flips the
    // season to `regular_season_complete` when it does; this is the expected
    // landing week, reported for the log rather than sent as an instruction.
    toWeek: Math.min(regularSeasonEndWeek, Math.max(1, currentWeek) + 1),
  }
}

export type SeasonRollOutcome = {
  seasonId: string
  leagueId: string
  sport: string
  currentWeek: number
  plan: WeekRollPlan
  /** Set only when an advance was attempted. */
  applied?: { ok: boolean; status?: string; currentWeek?: number; code?: string; message?: string }
}

export type WeekRollSummary = {
  considered: number
  advanced: number
  held: number
  failed: number
  outcomes: SeasonRollOutcome[]
  /** Dynasty seasons started at their sport's week 1 this run — see `activateDynastyNewSeasonsAtKickoff`. */
  dynastyKickoff?: KickoffActivationOutcome[]
  /** Dynasty rookie drafts opened on their sport's calendar this run — see `openDynastyRookieDraftsOnCalendar`. */
  rookieDraftsOpened?: RookieDraftOpenOutcome[]
}

export type RollSeasonWeeksOptions = {
  prisma?: PrismaClient
  now?: Date
  /** Cap per run, so one sweep cannot run unbounded as league count grows. */
  limit?: number
  /**
   * Decide and report without writing. The cron uses this for its first
   * production runs — a roller that has never been observed deciding should not
   * have its first observed act be a write.
   */
  dryRun?: boolean
  /** See `engineSeasonScope`; defaults to native leagues only. */
  includeShadowLeagues?: boolean
}

export async function rollSeasonWeeks(
  options: RollSeasonWeeksOptions = {},
): Promise<WeekRollSummary> {
  const db = options.prisma ?? defaultPrisma
  const now = options.now ?? new Date()
  if (!options.dryRun) await activateImportedMlbSeasons(db, now, options.limit ?? 200)
  /*
   * A dynasty league's next season sits in `setup` until something starts it, and this scope only
   * reads running seasons — so without this a league that skipped its rookie draft was never
   * scored. Runs BEFORE the read below so a season started now is rolled in the same pass. It never
   * starts a season while a draft is open; a failure here must not stop the roller.
   */
  const resolveWeek = async (seasonId: string) => {
    const r = await resolveSeasonWeekForRedraftSeason(seasonId, { prisma: db, now })
    return r.ok ? { ok: true, phase: r.phase } : { ok: false, reason: r.reason }
  }
  const dynastyKickoff = options.dryRun
    ? []
    : await activateDynastyNewSeasonsAtKickoff({
        now,
        limit: options.limit ?? 200,
        actorUserId: WEEK_ROLLER_ACTOR,
        nativePlatforms: NATIVE_PLATFORM_VALUES,
        resolveWeek,
      }).catch((error) => {
        console.error('[season-week-roll] dynasty kickoff activation failed', error)
        return [] as KickoffActivationOutcome[]
      })
  /*
   * AFTER kickoff, so a season that started this pass is no longer a `setup` candidate. Opens a
   * rookie draft (pre-draft, never started) for a league that turned auto-open on, once its sport's
   * window has opened and its week 1 has not. A failure here must not stop the roller.
   */
  const rookieDraftsOpened = options.dryRun
    ? []
    : await openDynastyRookieDraftsOnCalendar({
        now,
        limit: options.limit ?? 200,
        actorUserId: WEEK_ROLLER_ACTOR,
        nativePlatforms: NATIVE_PLATFORM_VALUES,
        resolveWeek,
      }).catch((error) => {
        console.error('[season-week-roll] rookie draft auto-open failed', error)
        return [] as RookieDraftOpenOutcome[]
      })

  const seasons = await db.redraftSeason.findMany({
    where: engineSeasonScope({ includeShadowLeagues: options.includeShadowLeagues }),
    select: {
      id: true,
      leagueId: true,
      sport: true,
      season: true,
      currentWeek: true,
      totalWeeks: true,
      playoffStartWeek: true,
      league: { select: { leagueVariant: true, leagueType: true, bbContestId: true, bestBallMode: true, settings: true, lifecycleState: true } },
    },
    take: options.limit ?? 200,
  })

  const outcomes: SeasonRollOutcome[] = []
  let advanced = 0
  let held = 0
  let failed = 0

  for (const season of seasons) {
    if (season.league?.leagueVariant === 'survivor_guillotine' || season.league?.leagueType === 'survivor_guillotine') {
      held += 1
      outcomes.push({ ...seasonFields(season), plan: { action: 'hold', reason: 'FORMAT_NOT_SUPPORTED', detail: 'survivor_guillotine_period_calendar' } })
      continue
    }
    if (isNativeTournamentLeague(season.league)) {
      held += 1
      outcomes.push({ ...seasonFields(season), plan: { action: 'hold', reason: 'FORMAT_NOT_SUPPORTED', detail: 'contest_advancement_owns_season' } })
      continue
    }
    const resolution = await resolveSeasonWeekForRedraftSeason(season.id, { prisma: db, now })

    // `SEASON_NOT_FOUND` cannot happen here (we just read the row) but is part of
    // that function's union; fold it into the same hold rather than casting.
    const plan =
      'reason' in resolution && resolution.reason === 'SEASON_NOT_FOUND'
        ? ({ action: 'hold', reason: 'WEEK_UNRESOLVED', detail: 'SEASON_NOT_FOUND' } as WeekRollPlan)
        : planWeekRoll({
            resolution: resolution as LeagueSeasonWeekResolution,
            currentWeek: season.currentWeek,
            totalWeeks: season.totalWeeks,
            playoffStartWeek: season.playoffStartWeek,
          })

    if (plan.action === 'hold' || options.dryRun) {
      if (plan.action === 'hold') held += 1
      outcomes.push({ ...seasonFields(season), plan })
      continue
    }

    const applied = await advanceNflRedraftScheduleWeek({
      seasonId: season.id,
      action: 'advance_week',
      week: plan.fromWeek,
      actorUserId: WEEK_ROLLER_ACTOR,
      // Never override. The runtime's own refusal — an unfinalized matchup — is
      // exactly the case a human should look at, not one a scheduled job should
      // steamroll. It is reported as RUNTIME_REFUSED and left alone.
      commissionerOverride: false,
    })

    const settlesAt = collegeWeekSettlesAt(season.sport, season.season, plan.fromWeek)
    if (applied.ok) {
      advanced += 1
      outcomes.push({
        ...seasonFields(season),
        plan,
        applied: { ok: true, status: applied.status, currentWeek: applied.currentWeek },
      })
    } else if (applied.code === 'not_nfl_redraft') {
      // Permanent, expected, and not this job's problem — see FORMAT_NOT_SUPPORTED.
      held += 1
      outcomes.push({
        ...seasonFields(season),
        plan: { action: 'hold', reason: 'FORMAT_NOT_SUPPORTED', detail: applied.code },
      })
    } else if (applied.code === 'INCOMPLETE_WEEK' && settlesAt && now < settlesAt) {
      held += 1
      outcomes.push({
        ...seasonFields(season),
        plan: { action: 'hold', reason: 'WEEK_SETTLING', detail: settlesAt.toISOString() },
      })
    } else {
      failed += 1
      outcomes.push({
        ...seasonFields(season),
        plan: { action: 'hold', reason: 'RUNTIME_REFUSED', detail: applied.code },
        applied: { ok: false, code: applied.code, message: applied.message },
      })
    }
  }

  return { considered: seasons.length, advanced, held, failed, outcomes, dynastyKickoff, rookieDraftsOpened }
}

/** Recorded on every audit row and event the advance emits. */
export const WEEK_ROLLER_ACTOR = 'system:week-roller'

function seasonFields(season: {
  id: string
  leagueId: string
  sport: string
  currentWeek: number
}): Pick<SeasonRollOutcome, 'seasonId' | 'leagueId' | 'sport' | 'currentWeek'> {
  return {
    seasonId: season.id,
    leagueId: season.leagueId,
    sport: season.sport,
    currentWeek: season.currentWeek,
  }
}


/* ------------------------------------------------------------------------- *
 * Postseason
 * ------------------------------------------------------------------------- */

export type PostseasonStep = 'generated_bracket' | 'advanced_round' | 'finalized' | 'held'

export type PostseasonOutcome = {
  seasonId: string
  leagueId: string
  status: string
  step: PostseasonStep
  detail?: string
  championRosterId?: string | null
  offseasonEntered?: boolean
}

export type PostseasonRollSummary = {
  considered: number
  generated: number
  advanced: number
  finalized: number
  held: number
  outcomes: PostseasonOutcome[]
}

/**
 * Carry a league through its own postseason.
 *
 * 🛑 EVERY STEP HERE ALREADY EXISTED AND WAS COMMISSIONER-MANUAL. Generate,
 * advance, finalize each have a real engine and a real button, and production
 * holds **zero playoff brackets** — because no league has ever reached the
 * regular-season boundary that starts the sequence. Automating the boundary
 * without automating what follows would move the dead end one step later.
 *
 * ⚠ IT ADDS NO GUARD OF ITS OWN, EXACTLY LIKE THE WEEK ROLLER.
 * `advanceNflRedraftPlayoffRound` already refuses with `MATCHUPS_INCOMPLETE` or
 * `TIE_UNRESOLVED` until every matchup in the active round has a winner, and
 * `finalize` refuses until the final round is done. Those refusals are the
 * safety; this reports them and moves on. A tie in particular MUST reach a
 * human — a scheduled job must never pick a winner.
 *
 * ⚠ ONE STEP PER SEASON PER RUN, DELIBERATELY. A loop that advanced every
 * available round in one pass would collapse a three-week postseason into one
 * tick the moment a bracket had stale scores. The cron runs hourly; a real
 * postseason has a week between rounds.
 */
export async function rollPostseason(
  options: RollSeasonWeeksOptions = {},
): Promise<PostseasonRollSummary> {
  const db = options.prisma ?? defaultPrisma

  const seasons = await db.redraftSeason.findMany({
    where: { AND: [engineSeasonScope({
      includeShadowLeagues: options.includeShadowLeagues,
      statuses: [REDRAFT_SEASON_STATUS.REGULAR_SEASON_COMPLETE, REDRAFT_SEASON_STATUS.PLAYOFFS, REDRAFT_SEASON_STATUS.COMPLETE],
    }), { OR: [{ status: { not: REDRAFT_SEASON_STATUS.COMPLETE } }, { league: { lifecycleState: 'completed' } }] }] },
    select: { id: true, leagueId: true, status: true, league: { select: { leagueVariant: true, leagueType: true, bbContestId: true, bestBallMode: true, settings: true, lifecycleState: true } } },
    take: options.limit ?? 200,
  })

  const outcomes: PostseasonOutcome[] = []
  let generated = 0
  let advanced = 0
  let finalized = 0
  let held = 0

  for (const season of seasons) {
    const base = { seasonId: season.id, leagueId: season.leagueId, status: season.status }
    if (season.status === REDRAFT_SEASON_STATUS.COMPLETE && season.league?.lifecycleState !== 'completed') continue

    // Roto, and a best ball league with no playoffs: no bracket — the season leader is crowned.
    if ((season.league?.settings as Record<string,unknown> | null)?.scoring_mode === 'roto' || isBestBallNoPlayoffLeague(season.league)) {
      if (options.dryRun) { held++; outcomes.push({...base,step:'held',detail:'dryRun'}); continue }
      try {
        const outcome=await finalizeSeasonAndEnterOffseason({seasonId:season.id,leagueId:season.leagueId,actorUserId:WEEK_ROLLER_ACTOR})
        if(outcome.ok) {finalized++;outcomes.push({...base,step:'finalized',championRosterId:outcome.championRosterId,offseasonEntered:outcome.offseasonEntered})}
        else {held++;outcomes.push({...base,step:'held',detail:outcome.code})}
      } catch(error) {held++;outcomes.push({...base,step:'held',detail:messageOf(error)})}
      continue
    }
    if (season.league?.leagueVariant === 'survivor_guillotine' || season.league?.leagueType === 'survivor_guillotine') {
      held += 1
      outcomes.push({ ...base, step: 'held', detail: 'survivor_guillotine_period_calendar' })
      continue
    }
    if (isNativeTournamentLeague(season.league)) {
      held += 1
      outcomes.push({ ...base, step: 'held', detail: 'contest_advancement_owns_season' })
      continue
    }
    if (options.dryRun) {
      held += 1
      outcomes.push({ ...base, step: 'held', detail: 'dryRun' })
      continue
    }

    // A season that reached `regular_season_complete` should already have a
    // bracket — `advanceNflRedraftScheduleWeek` generates one on that
    // transition. This is the repair path for a season that got there before
    // that existed, or whose generation failed.
    if (season.status === REDRAFT_SEASON_STATUS.REGULAR_SEASON_COMPLETE) {
      // ⚠ THIS GENERATOR THROWS; IT DOES NOT RETURN A RESULT UNION. Unlike
      // `advance` and `finalize` next to it, it either produces a bracket or
      // raises — a difference that is invisible at the call site and was written
      // wrong here first (`bracket.ok` on a value with no `ok`). The typecheck
      // caught it; the shapes are genuinely inconsistent, so the catch is the
      // whole error path rather than a fallback for one.
      try {
        await generateNflRedraftPlayoffRuntimeBracket({
          seasonId: season.id,
          actorUserId: WEEK_ROLLER_ACTOR,
        })
        generated += 1
        outcomes.push({ ...base, step: 'generated_bracket' })
      } catch (error) {
        held += 1
        outcomes.push({ ...base, step: 'held', detail: messageOf(error) })
      }
      continue
    }

    try {
      if (season.status === REDRAFT_SEASON_STATUS.COMPLETE) {
        const outcome = await finalizeSeasonAndEnterOffseason({ seasonId: season.id, leagueId: season.leagueId, actorUserId: WEEK_ROLLER_ACTOR })
        if (outcome.ok && outcome.offseasonEntered) { finalized++; outcomes.push({ ...base, step: 'finalized', championRosterId: outcome.championRosterId, offseasonEntered: true }) }
        else { held++; outcomes.push({ ...base, step: 'held', detail: outcome.ok ? 'OFFSEASON_ARCHIVE_PENDING' : outcome.code }) }
        continue
      }
      const round = await advanceNflRedraftPlayoffRuntimeRound({
        seasonId: season.id,
        actorUserId: WEEK_ROLLER_ACTOR,
      })

      if (round.ok) {
        advanced += 1
        outcomes.push({ ...base, step: 'advanced_round' })
        continue
      }

      // The final round is done and there is nothing left to advance: that is
      // the season ending, not a failure. Finalizing runs the whole extracted
      // chain — champion, archive, offseason, keeper window.
      if (round.code === 'NO_ACTIVE_ROUND') {
        const outcome = await finalizeSeasonAndEnterOffseason({
          seasonId: season.id,
          leagueId: season.leagueId,
          actorUserId: WEEK_ROLLER_ACTOR,
        })
        if (outcome.ok) {
          finalized += 1
          outcomes.push({
            ...base,
            step: 'finalized',
            championRosterId: outcome.championRosterId,
            offseasonEntered: outcome.offseasonEntered,
          })
        } else {
          held += 1
          outcomes.push({ ...base, step: 'held', detail: outcome.code })
        }
        continue
      }

      // MATCHUPS_INCOMPLETE, TIE_UNRESOLVED — both mean "a human, or more
      // scoring, is needed". Reported, never overridden.
      held += 1
      outcomes.push({ ...base, step: 'held', detail: round.code })
    } catch (error) {
      held += 1
      outcomes.push({ ...base, step: 'held', detail: messageOf(error) })
    }
  }

  return { considered: seasons.length, generated, advanced, finalized, held, outcomes }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
