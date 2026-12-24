/**
 * Chop a native guillotine league's lowest-scoring team, once per finished week.
 *
 * 🛑 A NATIVE GUILLOTINE LEAGUE NEVER ELIMINATED ANYONE. The engine (`runElimination`) was only
 * reachable by hand; the scheduled sweep that once called it was deleted. And even when it was
 * called it could not chop: nobody passed `periodEndedAt`, so the stat-correction cutoff was never
 * "past", and it read `GuillotinePeriodScore`, which nothing but a seed script ever wrote. The
 * season's own scores live in `RedraftRosterPlayer` / `PlayerWeeklyScore`, in a different roster
 * id space from the engine's.
 *
 * This pass, run from score-sync every five minutes, closes that gap without a second engine:
 *   1. the league week pointer follows the real calendar (the hourly roll skips guillotine);
 *   2. the next unchopped week is sealed by the week finalizer (stats final, grace passed);
 *   3. once that week's stat-correction cutoff has passed, every surviving team is scored from the
 *      sealed stats, the scores are written as `GuillotinePeriodScore` (the engine's own input),
 *      and `runElimination` chops — its tiebreak, audit, survival log and standings flag intact;
 *   4. the chopped team's players are dropped so they reach waivers, and it can claim no more.
 *
 * ⚠ ONE CHOP PER WEEK, EVER. Re-running the engine for a week would chop the NEXT-lowest team —
 * it drops already-chopped rosters before choosing — so the week is claimed with a lock and
 * checked against `GuillotineRosterState.choppedInPeriod` before anything is written.
 */
import { resumeAuditedRosterRelease } from './resumeAuditedRosterRelease'
import { retryPendingFaabPayouts } from './faabOnChopApply'
import { trackStuckChop, trackThrownChop } from './stuckChopEscalation'
import { determineFinalChampion } from './endgameEngine'
import { resolveGuillotineEndgame } from './endgameRules'
import { prisma } from '@/lib/prisma'
import { getGuillotineConfig, isGuillotineLeague } from '@/lib/guillotine/GuillotineLeagueConfig'
import { isPastCorrectionCutoff, savePeriodScores } from '@/lib/guillotine/GuillotineWeekEvaluator'
import { runElimination } from '@/lib/guillotine/GuillotineEliminationEngine'
import { BEFORE_CORRECTION_CUTOFF_REASON } from '@/lib/guillotine/correctionCutoffReason'
import { AWAITING_COMMISSIONER_TIEBREAK_REASON } from '@/lib/guillotine/commissionerTiebreakStore'
import { ensureGuillotineSeason } from '@/lib/guillotine/ensureGuillotineSeason'
import { seasonPlayedOnHost } from '@/lib/league/hostSeasonPhase'
import { finalizeRedraftWeek, readWeekSlate, WEEK_KEYED_SPORTS } from '@/lib/redraft/weekFinalizer'
import { scoreRosterForWeek, type DailyBestBallDetail } from '@/lib/redraft/scoringEngine'
import { seasonSportToLeagueSport } from '@/lib/season-week/standardSeasonScope'
import { acquireAutomationLock, releaseAutomationLock } from '@/lib/automation/locks'
import { finishGuillotineSeason, rosterIdForOwner } from '@/lib/guillotine/finishGuillotineSeason'
import { releaseNativeChoppedPlayers } from '@/lib/guillotine/nativeChopRelease'
import { firstChopWeekAfterDraft } from '@/lib/guillotine/draftWeekFloor'
import { raiseFirstChopWeekToDraftFloor, restoreConfiguredFirstChopWeek } from '@/lib/guillotine/firstChopWeekFloor'
import { recordGuillotineCorrectionBaseline } from '@/lib/guillotine/statCorrectionHandler'
import { periodEndWeek, previousPeriodEnd, readPeriodWeeks, weeksInPeriod } from '@/lib/guillotine/eliminationPeriods'
import { calendarReturning } from './calendarFit'
import { readAdvanced } from './chopSchedule'
import { readRedemption } from './redemption'
import { readGuillotineMode } from './wipeout'
import { runWipeoutPeriod } from './wipeoutRun'
import { rotoChopCategories, rotoPeriodTotals } from '@/lib/guillotine/rotoChop'
import { BYE_DAY_MAX_CORRECTION_HOURS, weekHasByeDay } from '@/lib/guillotine/byeDay'
import { accumulateTeamTotals, type TeamStatTotals } from '@/lib/category-scoring'

export type NativeGuillotineOutcome =
  | 'not_guillotine'
  | 'season_complete'
  | 'waiting'
  | 'past_elimination_window'
  | 'already_chopped'
  | 'locked'
  | 'refused'
  | 'chopped'
  | 'final_stage_scored'
  /** The commissioner's schedule skips this week (lib/guillotine/chopSchedule.ts); the season moved past it. */
  | 'no_chop'
  /** A Wipeout league (./wipeout.ts): the period's lowest teams lost their rosters and stay in the league. */
  | 'wiped'

export type NativeGuillotineResult = {
  seasonId: string
  outcome: NativeGuillotineOutcome
  week?: number
  reason?: string
  /** With `week_in_progress`: this is the season's last week, so a later week may never end it (./stuckChopEscalation.ts). */
  seasonLastWeek?: true
  choppedRedraftRosterIds?: string[]
  /** Wipeout: the teams whose rosters went to waivers this period (season redraft roster ids). */
  wipedRedraftRosterIds?: string[]
}

export type NativeGuillotineDeps = {
  now?: () => Date
  /**
   * Refills a past week's stats when the finalizer refuses it for coverage (same as the sweep).
   * Return what the provider sent, as the sweep's callback does: `providerRows > 0` (and not rate
   * limited) is what lets the finalizer close a week whose only missing starters provably did not play.
   */
  syncWeekStats?: (args: { seasonId: string; week: number }) => Promise<unknown>
  /** The week after the league's draft (./draftWeekFloor.ts); injectable for tests. */
  firstChopWeekAfterDraft?: typeof firstChopWeekAfterDraft
}

const LOCK_TTL_MS = 5 * 60 * 1000

/**
 * 🛑 THE SAME GATE `finalizeWeekWithRefresh` USES FOR A HEAD-TO-HEAD WEEK, AND THE GUILLOTINE PATH
 * HAD LEFT IT OUT. Without it the 80% coverage floor is absolute here: a league where more than a
 * fifth of the starters sit out (injured, inactive, an eliminated-in-spirit manager's stale lineup)
 * refuses that week forever and nobody is ever chopped. The finalizer still checks each missing
 * starter against `weekStatEvidence.ts` before writing a zero, so a game the feed never sent keeps
 * the week open — only a fresh fetch that actually returned lines for this league may unlock it.
 */
function freshFetchProvesNonAppearance(sync: unknown): boolean {
  const s = sync as { providerRows?: unknown; rateLimited?: unknown } | null | undefined
  return typeof s?.providerRows === 'number' && s.providerRows > 0 && s.rateLimited !== true
}

/**
 * One week of a native Guilly league (see `runNativeGuillotineWeekOnce`), then the stuck-chop watch
 * (./stuckChopEscalation.ts): a finished week whose chop keeps not happening alerts the commissioners once, after
 * CHOP_STUCK_ESCALATE_MS. Best-effort; it never changes the result, and a run that throws still throws its own error.
 */
export async function runNativeGuillotineWeek(
  input: Parameters<typeof runNativeGuillotineWeekOnce>[0],
  deps: NativeGuillotineDeps = {},
): Promise<NativeGuillotineResult> {
  const result = await runNativeGuillotineWeekOnce(input, deps).catch(async (error: unknown) => {
    await trackThrownChop(input.seasonId, { now: deps.now?.() }).catch(() => undefined)
    throw error
  })
  if (result.outcome === 'refused' || result.outcome === 'waiting') {
    await trackStuckChop(result, { now: deps.now?.() }).catch(() => undefined)
  }
  return result
}

async function runNativeGuillotineWeekOnce(
  input: {
    seasonId: string
    currentFantasyWeek: number
    /**
     * Every game of `currentFantasyWeek` is final. Without it the last week of a season could never
     * close: a week is otherwise only chopped once the NEXT week has started, and NFL week 19 never
     * starts (the week signal reads the regular season only).
     */
    currentWeekComplete?: boolean
  },
  deps: NativeGuillotineDeps = {},
): Promise<NativeGuillotineResult> {
  const now = deps.now?.() ?? new Date()
  const base = { seasonId: input.seasonId }

  const season = await prisma.redraftSeason.findFirst({
    where: { id: input.seasonId },
    select: { id: true, leagueId: true, sport: true, season: true, status: true, currentWeek: true, totalWeeks: true, league: { select: { settings: true } } },
  })
  if (!season || !(await isGuillotineLeague(season.leagueId))) return { ...base, outcome: 'not_guillotine' }
  // A season the league finished on its old platform before it switched: its chops and its winner were decided there.
  if (seasonPlayedOnHost(season.league?.settings, season.season)) return { ...base, outcome: 'season_complete', reason: 'played_on_host' }
  const config = await getGuillotineConfig(season.leagueId)
  if (!config) return { ...base, outcome: 'not_guillotine' }

  // The hourly roll skips guillotine, so the pointer the live tick and the UI read would sit at 1.
  if (input.currentFantasyWeek > season.currentWeek) {
    await prisma.redraftSeason.update({ where: { id: season.id }, data: { currentWeek: input.currentFantasyWeek } })
  }

  const gSeason = await ensureGuillotineSeason({ leagueId: season.leagueId, redraftSeasonId: season.id })
  // score-sync re-offers a finished season until it is archived; nothing is left to chop.
  if (season.status === 'complete') return completeSeason(season.id, gSeason, base)

  const active = await prisma.redraftRoster.findMany({
    where: { seasonId: season.id, isEliminated: false },
    select: { id: true, ownerId: true },
  })
  const endgameLeague = await prisma.league.findUnique({ where: { id: season.leagueId }, select: { settings: true, guillotineEndgame: true } })
  const lastTeamStanding = resolveGuillotineEndgame(endgameLeague ?? {}).format === 'last_team_standing'
  // One week, or two (MLB, ./eliminationPeriods.ts). A period is keyed by its last week, so `week` below
  // is always a period's last week and everything keyed by it is unchanged for a one-week league.
  const periodWeeks = readPeriodWeeks(endgameLeague?.settings)
  // Roto chops (./rotoChop.ts): null = the chop is decided by fantasy points, as it always was.
  const rotoCategories = rotoChopCategories(endgameLeague?.settings, seasonSportToLeagueSport(season.sport))

  const finalSeason = gSeason.ok ? await prisma.guillotineSeason.findUnique({ where: { id: gSeason.seasonId }, select: { currentScoringPeriod: true, status: true } }) : null
  const lastChop = await prisma.guillotineRosterState.findFirst({
    where: { leagueId: season.leagueId, choppedInPeriod: { not: null } },
    orderBy: { choppedInPeriod: 'desc' },
    select: { choppedInPeriod: true },
  })
  if (gSeason.ok && lastChop?.choppedInPeriod != null && (finalSeason?.currentScoringPeriod ?? 0) >= lastChop.choppedInPeriod) await resumeAuditedRosterRelease(season.leagueId, gSeason.seasonId, lastChop.choppedInPeriod)
  // A chop's FAAB payout that failed is made on the next run, whatever this run then does (./faabOnChopApply.ts).
  if (lastChop?.choppedInPeriod != null) {
    await retryPendingFaabPayouts(season.leagueId).catch((error) =>
      console.warn('[native-guillotine] pending FAAB payouts not retried yet', { leagueId: season.leagueId, error: error instanceof Error ? error.message : String(error) }),
    )
  }
  if (finalSeason?.status === 'complete') return completeSeason(season.id, gSeason, base)
  // Recover a failure after final scores were saved but before completion was marked.
  if (gSeason.ok && finalSeason?.status === 'final_stage' && await determineFinalChampion(gSeason.seasonId)) return completeSeason(season.id, gSeason, base)
  const recoveryWeek = gSeason.ok && (lastChop?.choppedInPeriod ?? 0) > (finalSeason?.currentScoringPeriod ?? 0) ? lastChop!.choppedInPeriod : null
  if (active.length <= 1 && lastTeamStanding && recoveryWeek == null) return completeSeason(season.id, gSeason, base)
  // Before the first chop, never a week the league had not drafted for (./draftWeekFloor.ts). Saved
  // as the first chop week, so the engine, the settings page and the rules page all say the same.
  let startWeek = config.eliminationStartWeek
  if (lastChop?.choppedInPeriod == null && (finalSeason?.currentScoringPeriod ?? 0) === 0) {
    /*
     * 2026-12-15: the saved first chop week belongs to the league, not to a season, and the floor below only ever
     * raised it. A league set to chop from week 1 that drafted in week 6 was saved as week 7, and started its NEXT
     * season in week 7 too. The raise now remembers the week it replaced (./firstChopWeekFloor.ts). In a later
     * season `config` above already answers with that configured week; here it is written back to the row, before
     * this season's own draft floor is applied. Nothing is read unless a note from an earlier season exists, and
     * the season the floor was raised for never restores: its floor holds until that season ends.
     */
    const restored = await restoreConfiguredFirstChopWeek({
      leagueId: season.leagueId,
      redraftSeasonId: season.id,
      season: season.season,
      settings: endgameLeague?.settings ?? null,
    })
    if (restored != null) startWeek = restored
    /*
     * 🛑 A FAILED READ USED TO MEAN "NO FLOOR", and a league that drafted in week 10 was then chopped on week 1, a
     * chop nobody can take back once waivers run. Waiting costs one tick; the stuck-chop watch alerts if it persists.
     */
    let afterDraft: number | null
    try {
      afterDraft = await (deps.firstChopWeekAfterDraft ?? firstChopWeekAfterDraft)({
        leagueId: season.leagueId,
        sport: season.sport,
        season: season.season,
        redraftSeasonId: season.id,
      })
    } catch (error) {
      console.warn('[native-guillotine] the draft week could not be read; waiting rather than chopping', {
        seasonId: season.id,
        error: error instanceof Error ? error.message : String(error),
      })
      return { ...base, outcome: 'waiting', week: periodEndWeek(startWeek, startWeek, periodWeeks), reason: 'draft_week_unknown' }
    }
    if (afterDraft != null && afterDraft > startWeek) {
      const endgame = resolveGuillotineEndgame(endgameLeague ?? { settings: null })
      await raiseFirstChopWeekToDraftFloor({
        leagueId: season.leagueId,
        redraftSeasonId: season.id,
        season: season.season,
        from: startWeek,
        to: afterDraft,
        calendar:
          config.eliminationEndWeek == null || readGuillotineMode(endgameLeague?.settings) === 'wipeout'
            ? null
            : {
                teamCount: active.length,
                endWeek: config.eliminationEndWeek,
                baseChops: config.teamsPerChop,
                threshold: endgame.threshold,
                finalPeriods: endgame.cumulativePeriods,
                periodWeeks,
                returning: calendarReturning(readRedemption(endgameLeague?.settings)),
              },
      })
      startWeek = afterDraft
    }
  }
  const nextWeek = Math.max(recoveryWeek ?? Math.max(lastChop?.choppedInPeriod ?? 0, finalSeason?.currentScoringPeriod ?? 0) + 1, startWeek)
  const week = recoveryWeek != null ? nextWeek : periodEndWeek(nextWeek, startWeek, periodWeeks)
  const periodWeekList = weeksInPeriod(week, periodWeeks)
  /*
   * 🛑 PAST THE LAST CHOP WEEK WITH TEAMS STILL STANDING WAS A DEAD END: no chop, no champion, no
   * archive, forever. It happens to a league with more teams than chop weeks, to no-chop weeks that
   * push the last chop past the end, and to a final stage that runs out of season. Nothing more can
   * be scored, so the season ends here, ranked by survival (finishGuillotineSeason.ts).
   */
  if (config.eliminationEndWeek != null && week > config.eliminationEndWeek) {
    if (recoveryWeek != null) return { ...base, outcome: 'past_elimination_window', week }
    const done = await completeSeason(season.id, gSeason, base)
    return { ...done, week, reason: done.reason ?? 'elimination_window_ended' }
  }
  const weekStillOpen = week > input.currentFantasyWeek || (week === input.currentFantasyWeek && input.currentWeekComplete !== true)
  if (weekStillOpen) {
    const seasonLastWeek = week === input.currentFantasyWeek && week >= (config.eliminationEndWeek ?? season.totalWeeks)
    return { ...base, outcome: 'waiting', week, reason: 'week_in_progress', ...(seasonLastWeek ? { seasonLastWeek } : {}) }
  }

  /*
   * Seal the week: every game final, the grace period passed, stat coverage clears the floor, and no
   * team's game is missing its box score (weekStatEvidence.ts). A team must never be chopped on zeros
   * the feed never sent, so either stat refusal gets one backfill and then waits.
   */
  // A two-week period seals both of its weeks; the period's last week supplies the chop's end time.
  let sealed!: Awaited<ReturnType<typeof finalizeRedraftWeek>>
  for (const w of periodWeekList) {
    sealed = await finalizeRedraftWeek({ seasonId: season.id, week: w })
    const backfillable = ['stat_coverage_below_floor', 'game_stats_missing', 'game_stats_missing_escalated'].includes(String(sealed.refusal))
    if (backfillable && deps.syncWeekStats) {
      const backfill = await deps.syncWeekStats({ seasonId: season.id, week: w })
      sealed = await finalizeRedraftWeek({
        seasonId: season.id,
        week: w,
        allowProvenNonAppearanceBelowFloor: freshFetchProvesNonAppearance(backfill),
      })
    }
    if (sealed.refusal) return { ...base, outcome: 'waiting', week, reason: sealed.refusal }
  }

  const lastStart = sealed.slate?.lastStartTime ?? (await lastKickoff(season, week, now))
  if (!lastStart) return { ...base, outcome: 'waiting', week, reason: 'period_end_unknown' }
  const periodEndedAt = new Date(lastStart)
  /*
   * 🛑 A BYE DAY FOLLOWS THIS CHOP (./byeDay.ts): the chop must land ON the bye day, so managers can bid on the
   * chopped players all day and the claims settle the next morning. The week seals ~12h after its last start; the
   * stat-correction wait is capped to that, so the chop lands the morning of the bye day instead of that night.
   * A correction after the chop still updates the scores (./statCorrectionHandler.ts); it never reverses the chop.
   */
  const byeNext =
    config.correctionWindow !== 'immediate' &&
    weekHasByeDay({
      settings: endgameLeague?.settings,
      sport: seasonSportToLeagueSport(season.sport),
      week: week + 1,
      startWeek,
      endWeek: config.eliminationEndWeek ?? null,
      periodWeeks,
    })
  /*
   * 🛑 THE ENGINE WORKED THE CUTOFF OUT AGAIN FROM THE LEAGUE'S SAVED WAIT, so before a bye day it refused the chop
   * this pass had just called due ("before stat correction cutoff") for another 12 hours: the chop landed that night
   * instead of the morning of the bye day, and the refusals ran the stuck-chop clock out. One wait, decided here,
   * handed to the engine with every call.
   */
  const correctionOverride = {
    correctionWindow: byeNext ? 'after_stat_corrections' : config.correctionWindow,
    statCorrectionHours: byeNext
      ? Math.min(config.statCorrectionHours ?? BYE_DAY_MAX_CORRECTION_HOURS, BYE_DAY_MAX_CORRECTION_HOURS)
      : config.statCorrectionHours,
  }
  const pastCutoff = isPastCorrectionCutoff({
    ...correctionOverride,
    periodEndedAt,
    customCutoffDayOfWeek: config.customCutoffDayOfWeek,
    customCutoffTimeUtc: config.customCutoffTimeUtc,
    now,
  })
  if (!pastCutoff) return { ...base, outcome: 'waiting', week, reason: 'stat_correction_window' }

  const lockKey = `guillotine-chop:${season.leagueId}:${week}`
  const owner = `native-guillotine:${season.id}:${now.getTime()}`
  const lock = await acquireAutomationLock(lockKey, { ttlMs: LOCK_TTL_MS, owner })
  if (!lock.ok) return { ...base, outcome: 'locked', week, reason: lock.reason }
  try {
    const already = await prisma.guillotineRosterState.findFirst({
      where: { leagueId: season.leagueId, choppedInPeriod: week },
      select: { rosterId: true },
    })
    if (already) {
      if (recoveryWeek == null) return { ...base, outcome: 'already_chopped', week }
      const repair = await runElimination({ leagueId: season.leagueId, weekOrPeriod: week, season: season.season, periodEndedAt, correctionOverride, skipChat: true })
      const repairedIds = repair?.eliminationFlagged?.marked ?? []
      if (!repairedIds.length) return { ...base, outcome: 'refused', week, reason: repair?.reason ?? 'audit recovery required' }
      /*
       * The same release as a first-time chop: list the chopped team's players (the home's chop moment, the war
       * room, and what an undo restores) while the roster still holds them, then drop them. This used to drop them
       * straight away, so a chop finished by recovery had no release list — no Bid buttons, and an undo refused.
       */
      await releaseNativeChoppedPlayers({
        leagueId: season.leagueId,
        guillotineSeasonId: gSeason.ok ? gSeason.seasonId : null,
        week,
        redraftRosterIds: repairedIds,
        now,
      })
      return { ...base, outcome: 'chopped', week, choppedRedraftRosterIds: repairedIds, reason: 'recovered previously selected chop' }
    }

    /*
     * ⚠ THE CORRECTION WINDOW WAITED FOR NOTHING. The chop is held until the stat-correction cutoff so
     * a late correction can still decide who goes — but score-sync only pulls the CURRENT week, so the
     * sealed week's stats were never fetched again and every chop ran on the numbers as they stood at
     * the seal. Pull the week once more now, past the cutoff, and re-seal it from the corrected stats.
     * The stat sync writes `isFinalized: false`, so the re-seal is what makes the week chop-ready again;
     * a re-seal that refuses (a refresh that came back short) waits rather than chop on half a week.
     * A refresh that throws chops on the sealed stats, exactly as before, rather than stall the season.
     */
    if (config.correctionWindow !== 'immediate' && deps.syncWeekStats) {
      for (const w of periodWeekList) {
        let refreshed = false
        let refresh: unknown
        try {
          refresh = await deps.syncWeekStats({ seasonId: season.id, week: w })
          refreshed = true
        } catch (error) {
          console.error('[native-guillotine] pre-chop stat refresh failed; chopping on the sealed stats', { seasonId: season.id, week: w, error })
        }
        if (refreshed) {
          const resealed = await finalizeRedraftWeek({
            seasonId: season.id,
            week: w,
            allowProvenNonAppearanceBelowFloor: freshFetchProvesNonAppearance(refresh),
          })
          if (resealed.refusal) return { ...base, outcome: 'waiting', week, reason: `pre_chop_refresh:${resealed.refusal}` }
        }
      }
    }

    /*
     * Every surviving team, scored from the sealed week. Bench/IR never count; best ball starts its best.
     * A two-week period is the sum of its two weekly scores — each week scored on its own, so a best ball
     * team plays its best lineup of EACH week under the weekly ownership rule — and so are bench points.
     */
    const points = new Map<string, number>()
    const benchPoints = new Map<string, number>()
    // Each counted player's points too: the baseline a later stat correction is measured against.
    const playerPoints = new Map<string, Array<{ playerId: string; points: number; isStarter: boolean }>>()
    // A two-week period's baseline is kept per week: each week is re-scored and re-seated on its own.
    const weekPlayerPoints = new Map<string, Array<{ week: number; playerPoints: Array<{ playerId: string; points: number; isStarter: boolean }> }>>()
    /*
     * A DAILY best ball league (lib/bestball/scoringPeriod.ts) is scored as the sum of each day's optimal
     * lineup, so per-player weekly sums cannot be re-seated: the baseline keeps each day's inputs too, and
     * a correction re-runs the same daily optimizer over them. Absent for every weekly league.
     */
    const dailyWeeks = new Map<string, Array<{ week: number } & DailyBestBallDetail>>()
    const keepDaily = (rosterId: string, w: number, detail: DailyBestBallDetail | undefined) => {
      if (!detail) return
      dailyWeeks.set(rosterId, [...(dailyWeeks.get(rosterId) ?? []), { week: w, ...detail }])
    }
    // Each team's category totals over the period: what a roto chop ranks. Bench/IR never count, as for points.
    const periodStats = new Map<string, TeamStatTotals>()
    for (const r of active) {
      if (periodWeeks === 1) {
        const s = await scoreRosterForWeek({ leagueId: season.leagueId, rosterId: r.id, week, seasonYear: season.season, includeBench: true, collectPlayerPoints: true, collectDailyBestBallDetail: true })
        periodStats.set(r.id, s.statTotals ?? {})
        points.set(r.id, s.points)
        if (typeof s.benchPoints === 'number') benchPoints.set(r.id, s.benchPoints)
        playerPoints.set(r.id, s.playerPoints ?? [])
        keepDaily(r.id, week, s.dailyBestBall)
        continue
      }
      let total = 0
      let bench: number | null = null
      const perWeek: Array<{ week: number; playerPoints: Array<{ playerId: string; points: number; isStarter: boolean }> }> = []
      const weekStats: TeamStatTotals[] = []
      for (const w of periodWeekList) {
        const s = await scoreRosterForWeek({ leagueId: season.leagueId, rosterId: r.id, week: w, seasonYear: season.season, includeBench: true, collectPlayerPoints: true, collectDailyBestBallDetail: true })
        weekStats.push(s.statTotals ?? {})
        keepDaily(r.id, w, s.dailyBestBall)
        total += s.points
        if (typeof s.benchPoints === 'number') bench = (bench ?? 0) + s.benchPoints
        perWeek.push({ week: w, playerPoints: s.playerPoints ?? [] })
      }
      points.set(r.id, Math.round(total * 100) / 100)
      if (bench !== null) benchPoints.set(r.id, Math.round(bench * 100) / 100)
      weekPlayerPoints.set(r.id, perWeek)
      // Two weeks of stats added BEFORE ranking: rates (FG%, ERA) are recomputed from the summed parts.
      periodStats.set(r.id, accumulateTeamTotals(weekStats))
    }
    /*
     * A roto chop: the surviving teams ranked category by category over the period, and that roto total is the
     * team's score for the chop — lowest is chopped, ties go to the league's tiebreak order as for points.
     */
    if (rotoCategories) {
      for (const [id, row] of rotoPeriodTotals(periodStats, rotoCategories)) points.set(id, row.total)
    }

    // Into the engine's id space. A team that cannot be placed would silently escape the chop.
    const rosters = await prisma.roster.findMany({
      where: { leagueId: season.leagueId },
      select: { id: true, platformUserId: true, redraftRosterId: true },
    })
    const chopped = new Set(
      (await prisma.guillotineRosterState.findMany({
        where: { leagueId: season.leagueId, choppedAt: { not: null } },
        select: { rosterId: true },
      })).map((c) => c.rosterId),
    )
    const rosterForRedraft = new Map<string, string>()
    for (const r of active) {
      const direct = rosters.find((x) => x.redraftRosterId === r.id)?.id
      const byOwner = rosterIdForOwner(r.ownerId, rosters)
      const id = direct ?? byOwner
      if (id) rosterForRedraft.set(r.id, id)
    }
    const unplaced = active.filter((r) => !rosterForRedraft.has(r.id)).map((r) => r.id)
    const covered = new Set(rosterForRedraft.values())
    const unscored = rosters.filter((r) => !chopped.has(r.id) && !covered.has(r.id)).map((r) => r.id)
    if (unplaced.length > 0 || unscored.length > 0) {
      console.warn('[guillotine] chop refused: rosters do not line up', JSON.stringify({ leagueId: season.leagueId, week, unplaced, unscored }))
      return { ...base, outcome: 'refused', week, reason: 'roster_mapping_incomplete' }
    }

    // This season only: `GuillotinePeriodScore` is keyed by league, so last year's weeks are here too.
    const previous = await prisma.guillotinePeriodScore.findMany({
      where: { leagueId: season.leagueId, season: season.season, weekOrPeriod: { lt: week } },
      select: { rosterId: true, periodPoints: true, weekOrPeriod: true },
    })
    const cumulBefore = new Map<string, number>()
    const lastWeek = new Map<string, number>()
    for (const p of previous) {
      cumulBefore.set(p.rosterId, (cumulBefore.get(p.rosterId) ?? 0) + p.periodPoints)
      if (p.weekOrPeriod === previousPeriodEnd(week, periodWeeks)) lastWeek.set(p.rosterId, p.periodPoints)
    }
    /*
     * The tiebreak's `bench_points` and `previous_period` steps read these. They were never filled on the
     * native path, so both compared 0 with 0 and every tie fell through to season points.
     */
    const periodScores = active.map((r) => {
      const rosterId = rosterForRedraft.get(r.id)!
      const periodPoints = points.get(r.id) ?? 0
      return {
        rosterId,
        periodPoints,
        seasonPointsCumul: Math.round(((cumulBefore.get(rosterId) ?? 0) + periodPoints) * 100) / 100,
        // A roto chop has no bench in its own unit: bench FANTASY points would break a tie between roto totals.
        ...(!rotoCategories && benchPoints.has(r.id) ? { benchPoints: benchPoints.get(r.id) } : {}),
        ...(lastWeek.has(rosterId) ? { previousPeriodPoints: lastWeek.get(rosterId) } : {}),
      }
    })
    await savePeriodScores({ leagueId: season.leagueId, weekOrPeriod: week, season: season.season, scores: periodScores })
    /*
     * 🛑 A ROTO SEASON TOTAL IS NOT A SUM OF ROTO TOTALS (2026-12-02). A period's roto total is out of the field
     * that period (12 teams rank 1-12, eight teams 1-8), so a plain sum rewards having survived bigger weeks,
     * not having played better. For the tiebreak each period counts as its total over that period's field
     * size, which puts every period on one scale. What is saved and shown stays the plain sum.
     */
    const tiebreakScores = rotoCategories ? withRotoSeasonTiebreak(periodScores, previous, week) : periodScores
    /*
     * The stat-correction baseline (./statCorrectionHandler.ts): the exact numbers this chop is decided
     * on, per player, while every roster — the one about to be chopped included — still holds them. A
     * correction after the chop updates the scores against it; it never reverses the chop. Best-effort:
     * without it that week is simply never corrected, and the chop must not wait on bookkeeping.
     */
    /*
     * A two-week period is baselined PER WEEK (`weekPlayerPoints`), keyed by its last week like everything
     * else: the handler re-scores and re-seats each week on its own and adds both deltas to the period
     * score the chop used, so a correction to either week moves the period total.
     */
    /*
     * ⚠ NOT FOR A ROTO CHOP. The correction handler adds each corrected player's FANTASY-POINT delta to the
     * period score, which on a roto total would mix two units. A roto period is decided on the stats as they
     * stand past the correction window (the pre-chop refresh above), and is not corrected after it.
     */
    if (!rotoCategories) try {
      await recordGuillotineCorrectionBaseline({
        seasonId: season.id,
        leagueId: season.leagueId,
        season: season.season,
        week,
        capturedAt: now,
        teams: active.map((r) => ({
          redraftRosterId: r.id,
          engineRosterId: rosterForRedraft.get(r.id)!,
          recordedPoints: points.get(r.id) ?? 0,
          playerPoints: playerPoints.get(r.id) ?? [],
          ...(periodWeeks > 1 ? { weekPlayerPoints: weekPlayerPoints.get(r.id) ?? [] } : {}),
          ...(dailyWeeks.has(r.id) ? { dailyWeeks: dailyWeeks.get(r.id) } : {}),
        })),
      })
    } catch (error) {
      console.warn('[native-guillotine] stat-correction baseline not recorded; the chop proceeds', {
        seasonId: season.id,
        week,
        error: error instanceof Error ? error.message : String(error),
      })
    }

    /*
     * WIPEOUT (./wipeout.ts): the period's lowest teams lose their rosters and stay in the league. Same scoring, same
     * weeks, same lock; the chop engine (which eliminates) is not run at all.
     */
    if (readGuillotineMode(endgameLeague?.settings) === 'wipeout') {
      const engineToRedraft = new Map([...rosterForRedraft.entries()].map(([redraftId, engineId]) => [engineId, redraftId]))
      const wiped = await runWipeoutPeriod({
        leagueId: season.leagueId,
        season: season.season,
        week,
        startWeek,
        periodWeeks,
        tiebreakerOrder: config.tiebreakerOrder,
        guillotineSeasonId: gSeason.ok ? gSeason.seasonId : null,
        periodScores: tiebreakScores,
        redraftIdForEngine: engineToRedraft,
        noWipe: readAdvanced(endgameLeague?.settings).overrides[week] === 0,
        now,
      })
      if (!wiped.ok) return { ...base, outcome: 'refused', week, reason: wiped.reason }
      if (wiped.count === 0) return { ...base, outcome: 'no_chop', week }
      return { ...base, outcome: 'wiped', week, wipedRedraftRosterIds: wiped.wipedRedraftRosterIds }
    }

    // The chop is announced in league chat, authored by the league owner (there is no system user);
    // a league with no owner goes unannounced rather than unchopped.
    const owner = await prisma.league.findUnique({ where: { id: season.leagueId }, select: { userId: true } })
    const result = await runElimination({
      leagueId: season.leagueId,
      weekOrPeriod: week,
      season: season.season,
      periodEndedAt,
      correctionOverride,
      periodScores: tiebreakScores,
      skipChat: !owner?.userId,
      systemUserId: owner?.userId ?? undefined,
    })
    const choppedRedraft = result?.eliminationFlagged?.marked ?? []
    // The engine marked the season complete itself; it still has to be crowned and archived here,
    // because score-sync only re-offers it while the league is unarchived.
    if (result?.reason === 'final stage complete') return { ...(await completeSeason(season.id, gSeason, base)), week }
    if (result?.reason === 'final stage scored') return { ...base, outcome: 'final_stage_scored', week }
    if (result?.reason === 'no chop scheduled') return { ...base, outcome: 'no_chop', week }
    // A tie is waiting on the commissioner's pick (./commissionerTiebreak.ts); the next run chops once they decide.
    if (result?.reason === AWAITING_COMMISSIONER_TIEBREAK_REASON) return { ...base, outcome: 'waiting', week, reason: 'commissioner_tiebreak' }
    // The engine still inside the correction wait is that wait, not a refused chop: reported as a refusal it ran
    // the stuck-chop clock and told the commissioner a chop that was only waiting had failed.
    if (result?.reason === BEFORE_CORRECTION_CUTOFF_REASON) return { ...base, outcome: 'waiting', week, reason: 'stat_correction_window' }
    if (!result || result.choppedRosterIds.length === 0) {
      return { ...base, outcome: 'refused', week, reason: result?.reason ?? 'engine_returned_nothing' }
    }

    // Release: the chopped team's players become free agents for the next waiver run.
    /*
     * Listed first, while the roster still holds them: the home's chop moment and the war room show these
     * players with a Bid button (lib/guillotine/choppedReleases.ts), and an undone chop restores exactly them.
     */
    await releaseNativeChoppedPlayers({
      leagueId: season.leagueId,
      guillotineSeasonId: gSeason.ok ? gSeason.seasonId : null,
      week,
      redraftRosterIds: choppedRedraft,
      now,
    })
    if (gSeason.ok) {
      await prisma.guillotineSeason.updateMany({ where: { id: gSeason.seasonId, status: 'setup' }, data: { status: 'active' } })
    }
    if (active.length - result.choppedRosterIds.length <= 1) await completeSeason(season.id, gSeason, base)

    return { ...base, outcome: 'chopped', week, choppedRedraftRosterIds: choppedRedraft }
  } finally {
    await releaseAutomationLock(lockKey, owner).catch(() => undefined)
  }
}

async function completeSeason(
  seasonId: string,
  gSeason: Awaited<ReturnType<typeof ensureGuillotineSeason>>,
  base: { seasonId: string },
): Promise<NativeGuillotineResult> {
  const finished = await finishGuillotineSeason({ seasonId, guillotineSeasonId: gSeason.ok ? gSeason.seasonId : null })
  return { ...base, outcome: 'season_complete', ...(finished.archived ? {} : { reason: finished.reason }) }
}

/** The week's last kickoff, for a week the finalizer reported as already closed (no slate in hand). */
async function lastKickoff(
  season: { sport: string; season: number },
  week: number,
  now: Date,
): Promise<string | null> {
  const sport = seasonSportToLeagueSport(season.sport)
  if (!WEEK_KEYED_SPORTS.includes(sport)) return null
  const slate = await readWeekSlate(prisma as never, { sport, season: season.season, week, seasonType: 'regular', now })
  return slate.lastStartTime
}

/**
 * Roto period scores with `seasonPointsCumul` on one scale for the `season_points` tiebreak: each period's roto
 * total divided by the number of teams ranked that period (see the note where it is called). Exported for tests.
 */
export function withRotoSeasonTiebreak<T extends { rosterId: string; periodPoints: number; seasonPointsCumul: number }>(
  scores: readonly T[],
  previous: ReadonlyArray<{ rosterId: string; periodPoints: number; weekOrPeriod: number }>,
  week: number,
): T[] {
  const fieldSize = new Map<number, number>()
  for (const p of previous) fieldSize.set(p.weekOrPeriod, (fieldSize.get(p.weekOrPeriod) ?? 0) + 1)
  const before = new Map<string, number>()
  for (const p of previous) {
    if (p.weekOrPeriod >= week) continue
    before.set(p.rosterId, (before.get(p.rosterId) ?? 0) + p.periodPoints / Math.max(1, fieldSize.get(p.weekOrPeriod) ?? 1))
  }
  const n = Math.max(1, scores.length)
  return scores.map((s) => ({ ...s, seasonPointsCumul: Math.round(((before.get(s.rosterId) ?? 0) + s.periodPoints / n) * 10000) / 10000 }))
}
