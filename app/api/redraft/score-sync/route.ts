import { isNativeTournamentLeague } from '@/lib/bestball/tournamentCalendar'
import { runNativeTournamentWeek } from '@/lib/bestball/nativeTournament'
import { NextResponse, type NextRequest } from 'next/server'
import { requireAdminOrBearer } from '@/lib/adminAuth'
import { requireCronAuth } from '@/app/api/cron/_auth'
import { prisma } from '@/lib/prisma'
import { updateC2CMatchupScores } from '@/lib/c2c/scoringEngine'
import { runCampusSeasonTicks } from '@/lib/c2c/campusSeason/runCampusSeason'
import { syncWeeklyScores } from '@/lib/survivor/gameStateMachine'
import { getZombieWeekReadiness, type ZombieWeekReadiness } from '@/lib/zombie/matchupCompletion'
import { runWeeklyResolution } from '@/lib/zombie/weeklyResolutionEngine'
import { getZombieLeagueConfig } from '@/lib/zombie/ZombieLeagueConfig'
import { runZombieHousekeeping } from '@/lib/zombie/zombieAutomation'
import { activateDraftedZombieLeagues } from '@/lib/zombie/activateDraftedZombieLeagues'
import { syncPlayerWeeklyScoresForRedraftSeason } from '@/lib/redraft/playerWeeklyScoreService'
import { recalculateMatchupsForSeasonWeek } from '@/lib/redraft/scoringEngine'
import { updateStandings } from '@/lib/redraft/standingsEngine'
import { withSyncJobRun } from '@/lib/production-health/syncJobRunTelemetry'
import { REDRAFT_SEASON_STATUS, SCORING_SEASON_STATUSES, engineSeasonScope } from '@/lib/redraft/seasonStatus'
import { resolveSeasonWeekForRedraftSeason } from '@/lib/season-week'
import { finalizeCompletedWeeksForSeason } from '@/lib/redraft/weekFinalizer'
import { isRedraftWeekSealed } from '@/lib/redraft/weekSealed'
import { checkStatCorrectionsForSeason } from '@/lib/stat-corrections/statCorrectionDetector'
import { rotatingBatch, SCORE_SYNC_BATCH } from '@/lib/redraft/scoreSyncBatch'
import { runNativeGuillotineWeek } from '@/lib/guillotine/nativeGuillotineWeek'
import { runNativeBigBrotherWeek } from '@/lib/big-brother/nativeBigBrotherWeek'
import { isBigBrotherLeagueLike } from '@/lib/big-brother/isBigBrotherLeagueLike'
import { readChopAuctionRule } from '@/lib/guillotine/chopAuction'
import { hasRedemptionSetting } from '@/lib/guillotine/redemption'
import { applyDueRosterChanges } from '@/lib/guillotine/rosterScheduleApply'
import { ROSTER_SCHEDULE_KEY } from '@/lib/guillotine/rosterSchedule'
import { checkGuillotineStatCorrectionsForSeason } from '@/lib/guillotine/statCorrectionHandler'
import { maintainPirateClaims, queuePirateProtectionReminders, seedPirateClaims } from '@/lib/pirate/service'
import { runPirateAutopilot } from '@/lib/pirate/autopilot'
import { capturePirateLineupEvidence } from '@/lib/pirate/lineupEvidence'
import { isPirateLeague } from '@/lib/pirate/rules'
import { isKingOfTheHillLeague } from '@/lib/king-of-the-hill/rules'
import { runKingOfTheHillForSeason } from '@/lib/king-of-the-hill/service'
import { sendChopZoneWarningsForSeason } from '@/lib/guillotine/chopAlerts'
import { DAILY_LINEUP_LOCK_SPORTS } from '@/lib/redraft/lineupLock'
import { seasonSportToLeagueSport } from '@/lib/season-week/standardSeasonScope'
import { GUILLOTINE_ARCHIVE_RETRY_MS, GUILLOTINE_UNARCHIVED_LIFECYCLE_STATES } from '@/lib/guillotine/finishGuillotineSeason'
import { scoreActivePlayoffRound } from '@/lib/playoff-runtime/playoffRoundScoring'
import { runPlannedSurvivorSeasonBatch } from '@/lib/survivor/survivorPlannedSeasonRunner'
import { runNbaTribeSitOutDeadlineBatch } from '@/lib/survivor/SurvivorSitOutEngine'
import { processDueSurvivorNotifications } from '@/lib/survivor/notificationEngine'
import { reportSurvivorAutomationError } from '@/lib/survivor/survivorAutomationReporting'

/** A league with scheduled roster changes saved (a guillotine league's Guilly rules page). */
function hasRosterSchedule(settings: unknown): boolean {
  const list = settings && typeof settings === 'object' ? (settings as Record<string, unknown>)[ROSTER_SCHEDULE_KEY] : null
  return Array.isArray(list) && list.length > 0
}

export const dynamic = 'force-dynamic'
// The scheduler derives its request timeout from this budget. Successful runs reached
// 237s in the December audit. 240s + 30s transport headroom stays below the 5-minute tick.
export const maxDuration = 240

/**
 * Heartbeat job name, probed by scripts/cron-freshness-check.mjs.
 *
 * This job is CONDITIONAL: in preseason there are no games to score, and redraft_matchups has
 * no timestamp column to probe in any case. Only the SCHEDULED GET records a run — the admin
 * POST below is a manual invocation, and letting it refresh the heartbeat would mask a dead
 * scheduler.
 */
const JOB = 'cron-redraft-score-sync'

type ScoreSyncBody = {
  leagueId?: string
  seasonId?: string
  week?: number
}

async function readBody(request: Request): Promise<ScoreSyncBody> {
  try {
    return ((await request.json()) ?? {}) as ScoreSyncBody
  } catch {
    return {}
  }
}

async function runLegacyAutomationBridge() {
  const survivorBridge = { synced: 0, failed: 0, ready: 0, pending: 0, skipped: 0 }

  const survivorLeagues = await prisma.league.findMany({
    where: {
      survivorMode: true,
      survivorPhase: { in: ['pre_merge', 'post_swap', 'merge', 'post_merge', 'jury'] },
    },
    select: { id: true },
  })

  const results = await Promise.allSettled(
    survivorLeagues.map(async ({ id: leagueId }) => {
      const season = await prisma.redraftSeason.findFirst({
        where: { leagueId },
        orderBy: { createdAt: 'desc' },
      })
      const week = Math.max(1, season?.currentWeek ?? 1)
      return syncWeeklyScores(leagueId, week)
    }),
  )

  for (const r of results) {
    if (r.status === 'rejected') survivorBridge.failed++
    else {
      survivorBridge[r.value]++
      if (r.value !== 'skipped') survivorBridge.synced++
    }
  }

  /*
   * Start any zombie league that has drafted but is still in setup, BEFORE reading the active ones, so a
   * league activated here resolves on the same tick. Activation otherwise ran only when someone opened
   * the league (see activateDraftedZombieLeagues.ts), and a once-failed league waited for a page view.
   */
  const zombieActivation = await activateDraftedZombieLeagues().catch((e: unknown) => ({
    checked: 0,
    activated: 0,
    failures: [{ leagueId: '*', error: e instanceof Error ? e.message : String(e) }],
  }))

  const zombieLeagues = await prisma.zombieLeague.findMany({
    where: { status: 'active' },
    select: { id: true, leagueId: true, currentWeek: true, season: true },
  })

  /*
   * 🛑 A NOT-READY WEEK USED TO `return` HERE WITH NO TRACE. A week the finalizer would not seal — NBA
   * has never sealed a real slate — therefore looked exactly like a healthy mid-week league on every
   * tick, forever, while the run reported `success`. Each skip now says why. Waiting is normal while
   * games are in progress, so it does not mark the run partial; the reason is what makes a stall
   * findable.
   */
  const zombieWeeksWaiting: Array<{ leagueId: string; week: number } & (
    | Exclude<ZombieWeekReadiness, { ready: true }>
    | { ready: false; reason: string; stage: 'resolution' }
  )> = []
  let zombieSeasonsClosed = 0
  let zombieWeeksResolved = 0

  const zombieRes = await Promise.allSettled(
    zombieLeagues.map(async ({ id, leagueId, currentWeek, season }) => {
      const week = Math.max(1, currentWeek || 1)
      const readiness = await getZombieWeekReadiness(leagueId, week, season)
      if (!readiness.ready) {
        // Past the last scheduled week there is nothing left to resolve: the season is over. A league
        // activated with `totalWeeks` reached the first playoff week and stalled here; this ends it.
        if (
          readiness.reason === 'NO_SCHEDULED_MATCHUPS' &&
          readiness.lastScheduledWeek != null &&
          week > readiness.lastScheduledWeek
        ) {
          const closed = await prisma.zombieLeague.updateMany({
            where: { id, status: 'active' },
            data: { status: 'complete', currentWeek: readiness.lastScheduledWeek, totalWeeks: readiness.lastScheduledWeek },
          })
          zombieSeasonsClosed += closed.count
          return
        }
        zombieWeeksWaiting.push({ leagueId, week, ...readiness })
        return
      }

      const cfg = await getZombieLeagueConfig(leagueId)
      const replayOnStatCorrection = Boolean(cfg?.statCorrectionReversal)

      const outcome = await runWeeklyResolution(id, week, {
        force: replayOnStatCorrection,
        reason: replayOnStatCorrection ? 'stat_correction' : undefined,
      })
      // Readiness can change inside the resolver. A fulfilled promise may
      // also be a commissioner hold or a role choice, not a settled week.
      if (outcome.skipped || outcome.resolution?.status !== 'complete' || !outcome.resolution.resolvedAt) {
        zombieWeeksWaiting.push({
          leagueId, week, ready: false, stage: 'resolution',
          reason: outcome.reason ?? 'missing_completion_receipt',
        })
        return
      }
      zombieWeeksResolved++
    }),
  )

  // Bashing expiry, the announcement queue, scheduled weekly updates, animation delivery. Their own
  // route is on no schedule and the cron list is full, so they ride this tick. See zombieAutomation.ts.
  const zombieHousekeeping = await runZombieHousekeeping().catch((e: unknown) => ({
    leaguesChecked: 0,
    announcementsPosted: 0,
    errors: [e instanceof Error ? e.message : String(e)],
  }))

  const c2cLeagues = await prisma.c2CLeague.findMany({ select: { leagueId: true } })
  let c2cMatchupsRecalculated = 0
  for (const { leagueId } of c2cLeagues) {
    const matchups = await prisma.redraftMatchup.findMany({
      where: {
        leagueId,
        status: { in: ['scheduled', 'active'] },
      },
      take: 120,
      select: { id: true },
    })
    for (const m of matchups) {
      try {
        await updateC2CMatchupScores(m.id)
        c2cMatchupsRecalculated++
      } catch {
        /* missing away roster / config */
      }
    }
  }

  // NFL C2C leagues on the "separate" standings model: the college side's own schedule, scores,
  // standings and playoff (lib/c2c/campusSeason). Never fails the bridge.
  const c2cCollegeSeasons = await runCampusSeasonTicks().catch((e: unknown) => ({
    leagues: 0, ok: 0, failed: 1, error: e instanceof Error ? e.message : String(e),
  }))

  return {
    updated: 0,
    matchupsRecalculated: c2cMatchupsRecalculated,
    c2cCollegeSeasons,
    message: 'Survivor/zombie/C2C automation bridge ran. The scheduled GET also runs the redraft reconciliation sweep; POST with a leagueId or seasonId to reconcile one league on demand.',
    survivorBridge,
    zombieActivation,
    zombieResolutionAttempts: zombieRes.length,
    zombieResolutionFailed: zombieRes.filter((r) => r.status === 'rejected').length,
    /*
     * 🛑 THE REJECTION USED TO BE COUNTED AND THROWN AWAY. This job was `partial` on 726 of 727 runs
     * over three days (2026-12-12) because one of the two active zombie leagues rejected every tick,
     * and the row carried no error, no league and no step. Name all three.
     */
    zombieResolutionErrors: zombieRes.flatMap((r, i) =>
      r.status === 'rejected'
        ? [{
            leagueId: zombieLeagues[i]?.leagueId ?? 'unknown',
            week: Math.max(1, zombieLeagues[i]?.currentWeek || 1),
            error: r.reason instanceof Error ? r.reason.message : String(r.reason),
          }]
        : [],
    ),
    zombieWeeksWaiting,
    zombieSeasonsClosed,
    zombieWeeksResolved,
    zombieHousekeepingLeagues: zombieHousekeeping.leaguesChecked,
    zombieHousekeepingErrors: zombieHousekeeping.errors,
    c2cLeaguesSynced: c2cLeagues.length,
  }
}

/**
 * The redraft half of this job, which the scheduled path never had.
 *
 * 🛑 THE GET RAN ONLY `runLegacyAutomationBridge` AND RETURNED `updated: 0` BY
 * DESIGN. Its own message said so — "pass leagueId or seasonId to sync NFL
 * PlayerWeeklyScore cache" — so every five minutes this job reported success
 * having reconciled no redraft league at all. The work existed the whole time,
 * in POST, behind a required `leagueId`.
 *
 * The reason it was POST-only is worth naming: a sweep needs to know WHICH WEEK
 * to reconcile, and until now nothing could answer that per league. It fell back
 * to `season.currentWeek`, which no code path increments. `resolveSeasonWeekForRedraftSeason`
 * answers it from the schedule, and declines rather than guessing — a season it
 * cannot place is skipped and counted, never reconciled against week 1.
 *
 * ⚠ THIS IS A RECONCILIATION PASS, NOT A SECOND LIVE SCORER. `live-score-tick`
 * writes what CHANGED according to the live provider; this recomputes from the
 * cached stat rows, which is what repairs a league that missed a tick.
 */
async function runRedraftReconciliation() {
  const eligible = await prisma.redraftSeason.findMany({
    // Playoff seasons included — see SCORING_SEASON_STATUSES. They take their own branch below.
    where: {
      AND: [engineSeasonScope({ statuses: [...SCORING_SEASON_STATUSES, 'complete'] }),
        { OR: [{ league: { leagueVariant: null } }, { league: { leagueVariant: { not: 'season_tournament' } } }] }, {
        OR: [
          { status: { in: [...SCORING_SEASON_STATUSES] } },
          { status: 'complete', league: { bestBallMode: true, bbContestId: { not: null }, lifecycleState: { in: ['post_draft', 'in_season', 'playoffs', 'completed'] }, settings: { path: ['best_ball_settings', 'contestStructure'], equals: 'tournament' } } },
          /*
           * A finished guillotine season still owed its champion and archive (see finishGuillotineSeason).
           * ⚠ BOUNDED IN TIME, NOT ONLY BY LIFECYCLE: next year's draft puts the league back in
           * `post_draft`, and without the window last year's season would be re-offered every tick
           * forever, diluting the rotating batch. A season is marked complete once; the window is
           * the retry budget.
           */
          { status: 'complete', updatedAt: { gte: new Date(Date.now() - GUILLOTINE_ARCHIVE_RETRY_MS) }, league: { lifecycleState: { in: [...GUILLOTINE_UNARCHIVED_LIFECYCLE_STATES] }, OR: [{ leagueVariant: 'guillotine' }, { guillotineConfig: { isNot: null } }] } },
          // A finished Big Brother season is owed its champion and archive the same way (lib/big-brother/finishBigBrotherSeason.ts).
          { status: 'complete', updatedAt: { gte: new Date(Date.now() - GUILLOTINE_ARCHIVE_RETRY_MS) }, league: { lifecycleState: { in: [...GUILLOTINE_UNARCHIVED_LIFECYCLE_STATES] }, OR: [{ leagueVariant: 'big_brother' }, { leagueType: 'big_brother' }] } },
        ],
      }],
    },
    select: { id: true, leagueId: true, sport: true, status: true, league: { select: { bbContestId: true, bestBallMode: true, settings: true, leagueType: true, leagueVariant: true, survivorMode: true } } },
    orderBy: { id: 'asc' },
  })
  const seasons = rotatingBatch(eligible, SCORE_SYNC_BATCH, Date.now())

  let reconciled = 0
  let skippedUnresolvedWeek = 0
  let skippedSealedWeek = 0
  let failed = 0
  let matchupsRecalculated = 0
  let weeksFinalized = 0
  const survivorWeeks: Record<string, number> = {}
  const collegeEvidence = { offWeek: 0, noAppearance: 0, held: 0 }
  let finalizeFailed = 0
  const finalizeRefusals: Record<string, number> = {}
  let tournamentFailed = 0
  const tournamentOutcomes: Record<string, number> = {}
  let guillotineChops = 0
  let guillotineFailed = 0
  let rosterChangesApplied = 0
  let rosterChangesFailed = 0
  const guillotineOutcomes: Record<string, number> = {}
  let bigBrotherFailed = 0
  const bigBrotherOutcomes: Record<string, number> = {}
  let pirateClaimsCreated = 0
  let pirateSeedFailed = 0
  let pirateLocksCarried = 0
  let pirateStealsUndone = 0
  let kothWeeksDecided = 0
  let kothPending = 0
  let kothFailed = 0
  let playoffMatchupsScored = 0
  let playoffFailed = 0
  const playoffOutcomes: Record<string, number> = {}
  let statCorrectionFailed = 0
  const statCorrectionOutcomes: Record<string, number> = {}

  /*
   * A Guilly week's stat corrections after its chop (lib/guillotine/statCorrectionHandler.ts): the
   * week's scores, running totals and survival history take the corrected numbers; the chop and any
   * crowned champion stand, and a chop the corrected scores would have changed is logged for the
   * commissioner. Hourly per week and only inside the correction window, so most ticks are one read.
   * Counted beside the head-to-head corrections, prefixed `guilly_`.
   */
  const checkGuillotineCorrections = async (seasonId: string) => {
    try {
      const correction = await checkGuillotineStatCorrectionsForSeason(seasonId, {
        syncWeekStats: async ({ seasonId: id, week }) => {
          await syncPlayerWeeklyScoresForRedraftSeason({ seasonId: id, week, actorId: 'system:guillotine-correction' })
        },
      })
      const key = `guilly_${correction.outcome}`
      statCorrectionOutcomes[key] = (statCorrectionOutcomes[key] ?? 0) + 1
    } catch {
      statCorrectionFailed += 1
    }
  }

  /*
   * A King of the Hill league's crown (lib/king-of-the-hill/service.ts): every week that has sealed and is
   * not yet in the crown record is decided, the King's bonus is written onto next week's matchup, a
   * dethroned King's players go to waivers and league chat is told. Decided once per week inside; every
   * pass after that is a read. A failure is counted and retried next tick, never a reason to stop the sweep.
   */
  const runKingOfTheHill = async (season: (typeof seasons)[number]) => {
    if (!season.league || !isKingOfTheHillLeague(season.league)) return
    try {
      const crown = await runKingOfTheHillForSeason(season.id)
      kothWeeksDecided += crown.decided
      kothPending += crown.pending
    } catch (e) {
      kothFailed += 1
      console.error('[score-sync king-of-the-hill]', season.leagueId, e instanceof Error ? e.message : 'unknown error')
    }
  }

  for (const season of seasons) {
    // A finished contest needs no provider fetch or live-season calendar to repair its archive.
    if (season.status === 'complete' && isNativeTournamentLeague(season.league)) {
      try {
        const outcome = await runNativeTournamentWeek(season.id, 1)
        tournamentOutcomes[outcome] = (tournamentOutcomes[outcome] ?? 0) + 1
      } catch { tournamentFailed += 1 }
      continue
    }
    if (season.status === 'complete' && isBigBrotherLeagueLike(season.league)) {
      try {
        const house = await runNativeBigBrotherWeek({ seasonId: season.id, currentFantasyWeek: 0 })
        bigBrotherOutcomes[house.outcome] = (bigBrotherOutcomes[house.outcome] ?? 0) + 1
      } catch (e) {
        bigBrotherFailed += 1
        console.error('[score-sync big-brother archive]', season.leagueId, e instanceof Error ? e.message : 'unknown error')
      }
      continue
    }
    // Only an unarchived guillotine season reaches here complete: crown and archive it, nothing else.
    if (season.status === 'complete') {
      try {
        const guillotine = await runNativeGuillotineWeek({ seasonId: season.id, currentFantasyWeek: 0 })
        guillotineOutcomes[guillotine.outcome] = (guillotineOutcomes[guillotine.outcome] ?? 0) + 1
        // A correction to the final weeks still lands after the crown; the champion stands.
        if (guillotine.outcome !== 'not_guillotine') await checkGuillotineCorrections(season.id)
      } catch (e) {
        guillotineFailed += 1
        console.error('[score-sync guillotine archive]', season.leagueId, e instanceof Error ? e.message : 'unknown error')
      }
      continue
    }
    const resolved = await resolveSeasonWeekForRedraftSeason(season.id)
    if (!resolved.ok || resolved.phase === 'preseason') {
      skippedUnresolvedWeek += 1
      /*
       * 🛑 A GUILLY LEAGUE SKIPPED HERE NEVER REACHED ITS CHOP DRIVER, so the stuck-chop watch never saw it: an
       * unreadable sport week meant no chop and no alert, indefinitely. Preseason is a real answer and stays quiet;
       * inside, only a native Guilly league with a season in play starts a clock.
       */
      if (!resolved.ok) {
        const { trackUnresolvedChopWeek } = await import('@/lib/guillotine/stuckChopEscalation')
        const tracked = await trackUnresolvedChopWeek(season.id, resolved.reason)
        if (tracked !== 'not_stuck') guillotineOutcomes[`week_unresolved_${tracked}`] = (guillotineOutcomes[`week_unresolved_${tracked}`] ?? 0) + 1
      }
      continue
    }

    /*
     * A season in its playoffs is scored by the bracket, not by the regular-season pipeline.
     *
     * ⚠ THE REGULAR-SEASON STEPS ARE SKIPPED, NOT MERELY HARMLESS. There are no `RedraftMatchup`
     * rows in a playoff week, so recalculation and the sweep would do nothing — but
     * `updateStandings` rewrites every roster's `playoffSeed` from the regular-season table,
     * which is the seeding the bracket was generated from and must not drift under it.
     *
     * The stat sync still runs first: the playoff teams' players need this week's rows, and
     * nothing else fetched them once the season left the running statuses.
     */
    if (season.status === REDRAFT_SEASON_STATUS.PLAYOFFS && !isNativeTournamentLeague(season.league)) {
      try {
        await syncPlayerWeeklyScoresForRedraftSeason({
          seasonId: season.id,
          week: resolved.fantasyWeek,
          actorId: 'system:score-sync',
        })
      } catch {
        // A provider gap this tick; the scorer seals only on rows that exist, so it simply waits.
      }
      try {
        const playoff = await scoreActivePlayoffRound(
          { seasonId: season.id, calendarWeek: resolved.fantasyWeek },
          {
            syncWeekStats: async ({ seasonId, week }) => {
              await syncPlayerWeeklyScoresForRedraftSeason({ seasonId, week, actorId: 'system:score-sync-backfill' })
            },
          },
        )
        playoffOutcomes[playoff.outcome] = (playoffOutcomes[playoff.outcome] ?? 0) + 1
        playoffMatchupsScored += playoff.matchupsScored + (playoff.lowerBracket?.matchupsScored ?? 0)
      } catch {
        playoffFailed += 1
      }
      if (season.league?.leagueType === 'pirate' || season.league?.leagueVariant === 'pirate') {
        try {
          const auto = await runPirateAutopilot(season.leagueId)
          pirateLocksCarried += auto.carried
          pirateStealsUndone += auto.reversed
          pirateClaimsCreated += await seedPirateClaims(season.leagueId)
          await queuePirateProtectionReminders(season.leagueId)
        } catch { pirateSeedFailed += 1 }
      }
      // The crown through the playoffs: a round is decided once the bracket has advanced past it.
      await runKingOfTheHill(season)
      continue
    }
    try {
      /*
       * 🛑 A SEALED WEEK IS NOT RECONCILED AGAIN. The calendar keeps calling a finished week "current"
       * until the next one kicks off — NFL week 3 until Thursday's game — and the stat sync's upserts
       * write `isFinalized: false`. So every tick after the seal un-sealed the week's rows, the
       * recalculation dropped its matchups to 'active', the standings dropped the week, and seconds
       * later the sweep below sealed it all again. Measured on production 2026-09-29: from the 12:17
       * UTC seal onward, every five-minute run re-finalized week 3 for both native NFL leagues.
       *
       * ⚠ THIS MEANS A STAT CORRECTION AFTER THE SEAL IS NOT APPLIED, AND THAT IS THE INTENT. The
       * finalizer waits 12 hours after the last kickoff precisely so corrections land BEFORE results
       * are sealed; after that the week's results, standings and the roller's advance stand.
       * Re-opening a closed week is a commissioner decision, not something a cron does silently.
       */
      if (await isRedraftWeekSealed(prisma, season.id, resolved.fantasyWeek)) {
        skippedSealedWeek += 1
      } else {
        const summary = await syncPlayerWeeklyScoresForRedraftSeason({
          seasonId: season.id,
          week: resolved.fantasyWeek,
          actorId: 'system:score-sync',
        })
        const matchups = await recalculateMatchupsForSeasonWeek(summary.seasonId, summary.week)
        await updateStandings(summary.seasonId, summary.week)
        matchupsRecalculated += matchups.updated
        reconciled += 1
      }
    } catch {
      // A single league's provider gap must not end the sweep for the rest.
      failed += 1
    }

    /*
     * Close any week whose games are over.
     *
     * 🛑 THIS RUNS EVEN WHEN THE RECONCILIATION ABOVE THREW, AND THAT IS THE POINT. The
     * sync fails for a league whose provider had a gap this tick; the weeks BEFORE that one
     * are still finished and still blocking `advance_week`. Tying the two together would
     * mean one bad tick keeps a season stuck for the rest of the year.
     *
     * It refuses far more often than it acts — unfinished slate, inside the grace period,
     * stat coverage below the floor — and each refusal is counted into the job's telemetry
     * so a season that never closes says why.
     */
    try {
      const sweep = await finalizeCompletedWeeksForSeason(
        {
          seasonId: season.id,
          throughWeek: resolved.fantasyWeek,
        },
        {
          /*
           * The sweep looks BACK, and the reconciliation above only ever ran for the CURRENT
           * week — so an older week was judged on stats nobody had refreshed since it was
           * current. This is the same sync, aimed at the week actually being closed, and the
           * sweep calls it only when a week refuses for coverage.
           */
          syncWeekStats: async ({ seasonId, week }) => {
            /*
             * ⚠ ASKED BEFORE THE SYNC, BECAUSE AFTERWARDS IT IS UNANSWERABLE. The provider
             * returns an empty map when it is refused and an empty map when the week genuinely
             * has nothing, and neither the sync nor the finalizer can tell those apart from the
             * rows that result. The same `canCall` the provider consults is the authority; it
             * is a cheap read, and asking it here is what lets the refusal name a true cause.
             */
            const { rateLimitManager } = await import('@/lib/workers/rate-limit-manager')
            const canCall = await rateLimitManager
              .canCall('sleeper', 'stats/nfl/week')
              .catch(() => true)

            const synced = await syncPlayerWeeklyScoresForRedraftSeason({
              seasonId,
              week,
              actorId: 'system:score-sync-backfill',
            })
            await recalculateMatchupsForSeasonWeek(seasonId, week)
            // Lines the provider just returned for this league's players: what lets the finalizer seal a
            // small or short-handed week whose only missing starters provably did not play.
            return { rateLimited: !canCall, providerRows: synced?.weekStatsFromProvider ?? 0 }
          },
        },
      )
      if (season.sport === 'NBA' && season.league?.survivorMode) {
        const { finalizeSurvivorWeek } = await import('@/lib/survivor/finalizeSurvivorWeek')
        const outcome = await finalizeSurvivorWeek(season.leagueId, season.id, resolved.fantasyWeek)
        survivorWeeks[outcome] = (survivorWeeks[outcome] ?? 0) + 1
      }
      for (const week of sweep.results ?? []) {
        if (!week.collegeEvidence) continue
        collegeEvidence.offWeek += week.collegeEvidence.offWeek
        collegeEvidence.noAppearance += week.collegeEvidence.noAppearance
        collegeEvidence.held += week.collegeEvidence.held
      }
      weeksFinalized += sweep.finalized
      for (const [reason, count] of Object.entries(sweep.refusals)) {
        finalizeRefusals[reason] = (finalizeRefusals[reason] ?? 0) + count
      }
      // A newly closed week changes records, so standings are rebuilt from the sealed results.
      if (sweep.finalized > 0) await updateStandings(season.id, resolved.fantasyWeek)
    } catch {
      finalizeFailed += 1
    }

    /*
     * Stat corrections for the latest SEALED week: compared and shown to the commissioner, never
     * applied (head-to-head weeks; a Guilly week's corrections are applied after its chop, below). Read-only against scoring (see statCorrectionDetector.ts), throttled to an hourly
     * provider pull per week, and only for a few days after the seal.
     */
    try {
      const outcome = await checkStatCorrectionsForSeason(season.id)
      statCorrectionOutcomes[outcome] = (statCorrectionOutcomes[outcome] ?? 0) + 1
    } catch {
      statCorrectionFailed += 1
    }

    /*
     * A native guillotine league chops its lowest team once each finished week. It runs after the
     * sweep for the same reason the sweep runs after the sync: an older week is still owed its chop
     * even when this tick's sync failed. One chop per week, guarded inside.
     */
    if (isNativeTournamentLeague(season.league)) {
      try {
        const outcome = await runNativeTournamentWeek(season.id, resolved.fantasyWeek)
        tournamentOutcomes[outcome] = (tournamentOutcomes[outcome] ?? 0) + 1
      } catch { tournamentFailed += 1 }
    }
    /*
     * A guillotine league's scheduled roster changes (lib/guillotine/rosterScheduleApply.ts). Before the chop,
     * and for the week whose lineups are open: the next week once this one's games are over, so a change set
     * for week 10 lands when week 9 ends and not after week 10 has kicked off. Only a league that has a
     * schedule saved is looked at; applying is guarded inside, so every pass is safe.
     */
    if (hasRosterSchedule(season.league?.settings)) {
      try {
        const run = await applyDueRosterChanges({
          leagueId: season.leagueId,
          week: resolved.sportWeekComplete ? resolved.fantasyWeek + 1 : resolved.fantasyWeek,
          // A change that moves a player (a starting spot taken away) runs only between weeks.
          betweenWeeks: resolved.sportWeekComplete === true,
        })
        if (run) rosterChangesApplied += run.applied.length
      } catch (e) {
        rosterChangesFailed += 1
        console.error('[score-sync roster schedule]', season.leagueId, e instanceof Error ? e.message : 'unknown error')
      }
    }
    try {
      const guillotine = await runNativeGuillotineWeek(
        { seasonId: season.id, currentFantasyWeek: resolved.fantasyWeek, currentWeekComplete: resolved.sportWeekComplete },
        {
          // Reports what the provider returned, exactly as the sweep's callback above does: that count
          // is what lets a Guilly week close when its only missing starters provably did not play.
          syncWeekStats: async ({ seasonId, week }) => {
            const { rateLimitManager } = await import('@/lib/workers/rate-limit-manager')
            const canCall = await rateLimitManager.canCall('sleeper', 'stats/nfl/week').catch(() => true)
            const synced = await syncPlayerWeeklyScoresForRedraftSeason({ seasonId, week, actorId: 'system:score-sync-backfill' })
            return { rateLimited: !canCall, providerRows: synced?.weekStatsFromProvider ?? 0 }
          },
        },
      )
      if (guillotine.outcome !== 'not_guillotine') {
        guillotineOutcomes[guillotine.outcome] = (guillotineOutcomes[guillotine.outcome] ?? 0) + 1
      }
      if (guillotine.outcome === 'chopped') guillotineChops += 1
      if (guillotine.outcome !== 'not_guillotine') await checkGuillotineCorrections(season.id)
      /*
       * Redemption's re-entry draft (lib/guillotine/reentryDraftRun.ts): once the chop before the redemption week has
       * landed, the returning team(s) are back in and draft free agents. Only a league with Redemption on pays a read.
       */
      if (guillotine.outcome !== 'not_guillotine' && hasRedemptionSetting(season.league?.settings)) {
        const { runReentryDraftForSeason } = await import('@/lib/guillotine/reentryDraftRun')
        const reentry = await runReentryDraftForSeason({ seasonId: season.id })
        if (reentry.outcome === 'opened' || reentry.outcome === 'failed' || reentry.outcome === 'missed') {
          guillotineOutcomes[`reentry_${reentry.outcome}`] = (guillotineOutcomes[`reentry_${reentry.outcome}`] ?? 0) + 1
        }
      }
      /*
       * The chop-night auction (lib/guillotine/chopAuctionRun.ts): right after a chop lands, its released players go
       * up for live FAAB bids. Opened once per chop week; only a league with the rule on pays a read.
       */
      if (guillotine.outcome !== 'not_guillotine' && readChopAuctionRule(season.league?.settings).enabled) {
        const { openChopAuctionForSeason } = await import('@/lib/guillotine/chopAuctionRun')
        const auction = await openChopAuctionForSeason({ seasonId: season.id })
        if (auction.outcome === 'opened' || auction.outcome === 'failed' || auction.outcome === 'skipped') {
          guillotineOutcomes[`chop_auction_${auction.outcome}`] = (guillotineOutcomes[`chop_auction_${auction.outcome}`] ?? 0) + 1
        }
      }
      /*
       * The chop-zone warning (lib/guillotine/chopAlerts.ts): the week being played is the next one to
       * chop, so about a day before its last game the teams at the bottom are told. Once a week, claimed
       * inside; every other tick stops at one indexed read.
       */
      if (guillotine.outcome === 'waiting' && guillotine.reason === 'week_in_progress' && guillotine.week === resolved.fantasyWeek) {
        try {
          const warning = await sendChopZoneWarningsForSeason({ seasonId: season.id, week: guillotine.week })
          if (warning.outcome === 'sent') guillotineOutcomes.chop_zone_warning = (guillotineOutcomes.chop_zone_warning ?? 0) + 1
        } catch {
          guillotineOutcomes.chop_zone_warning_failed = (guillotineOutcomes.chop_zone_warning_failed ?? 0) + 1
        }
        /*
         * The live danger alert (lib/guillotine/survivalAlerts.ts): earlier in the week, a team whose chance of
         * surviving has fallen low is told, and told once more if it climbs back. It stops when the warning
         * above takes over for the last day. Throttled and recorded inside; most ticks stop at the schedule read.
         */
        try {
          // Loaded here: it brings the chop preview and the outlook with it, which no other part of this route needs.
          const { sendSurvivalOddsAlertsForSeason } = await import('@/lib/guillotine/survivalAlerts')
          const alert = await sendSurvivalOddsAlertsForSeason({ seasonId: season.id, week: guillotine.week })
          if (alert.outcome === 'sent') guillotineOutcomes.survival_alert = (guillotineOutcomes.survival_alert ?? 0) + 1
        } catch {
          guillotineOutcomes.survival_alert_failed = (guillotineOutcomes.survival_alert_failed ?? 0) + 1
        }
        /*
         * The live chop-line alert (lib/guillotine/chopLineAlerts.ts): a team that crosses into the chop zone or
         * the bottom two while the week is being played is told once, and once more when it climbs back above the
         * line. Reads Chop Watch, the board every member's Chop page draws. Throttled and recorded inside.
         */
        try {
          const { sendChopLineAlertsForSeason } = await import('@/lib/guillotine/chopLineAlerts')
          const alert = await sendChopLineAlertsForSeason({ seasonId: season.id, week: guillotine.week })
          if (alert.outcome === 'sent') guillotineOutcomes.chop_line_alert = (guillotineOutcomes.chop_line_alert ?? 0) + 1
        } catch {
          guillotineOutcomes.chop_line_alert_failed = (guillotineOutcomes.chop_line_alert_failed ?? 0) + 1
        }
      }
      /*
       * The daily start reminder (lib/guillotine/dailyStartReminder.ts): in a daily-lineup Guilly league, once a
       * day before the first game, a team still alive with starters off tonight and bench players playing is told
       * to set its lineup. Gated on the sport here so a weekly league pays nothing; the league's own daily-lineup
       * switch, the window and the once-a-day record are checked inside.
       */
      if (
        guillotine.outcome !== 'not_guillotine' &&
        guillotine.outcome !== 'season_complete' &&
        DAILY_LINEUP_LOCK_SPORTS.includes(seasonSportToLeagueSport(season.sport))
      ) {
        try {
          const { sendDailyStartRemindersForSeason } = await import('@/lib/guillotine/dailyStartReminder')
          const reminder = await sendDailyStartRemindersForSeason({ seasonId: season.id, week: resolved.fantasyWeek })
          if (reminder.outcome === 'sent') guillotineOutcomes.daily_start_reminder = (guillotineOutcomes.daily_start_reminder ?? 0) + 1
        } catch {
          guillotineOutcomes.daily_start_reminder_failed = (guillotineOutcomes.daily_start_reminder_failed ?? 0) + 1
        }
      }
      /*
       * The pick'em reminder (lib/guillotine/pickemReminder.ts, 2026-12-03): the day before the week's picks lock, a
       * chopped manager who has not made "Who's next?" and "Top scorer" is told, once a week. Only a native Guilly
       * league reaches here; inside, the first read (its chopped teams) stops a league with nobody chopped, and the
       * window, the lock and the once-a-week record are checked after it.
       */
      if (guillotine.outcome !== 'not_guillotine' && guillotine.outcome !== 'season_complete') {
        try {
          const { sendPickemRemindersForSeason } = await import('@/lib/guillotine/pickemReminder')
          const reminder = await sendPickemRemindersForSeason({ seasonId: season.id })
          if (reminder.outcome === 'sent') guillotineOutcomes.pickem_reminder = (guillotineOutcomes.pickem_reminder ?? 0) + 1
        } catch {
          guillotineOutcomes.pickem_reminder_failed = (guillotineOutcomes.pickem_reminder_failed ?? 0) + 1
        }
      }
    } catch (e) {
      guillotineFailed += 1
      console.error('[score-sync guillotine]', season.leagueId, e instanceof Error ? e.message : 'unknown error')
    }
    /*
     * A Big Brother league's week (lib/big-brother/nativeBigBrotherWeek.ts): the game starts once the league has
     * drafted, and every finished week is scored for the teams still in the house, which is what decides the next Head
     * of Household and the Veto. The rounds themselves move on their own clock (/api/big-brother/cron/automation).
     */
    if (isBigBrotherLeagueLike(season.league)) {
      try {
        const house = await runNativeBigBrotherWeek(
          { seasonId: season.id, currentFantasyWeek: resolved.fantasyWeek, currentWeekComplete: resolved.sportWeekComplete },
          {
            syncWeekStats: async ({ seasonId, week }) => {
              const { rateLimitManager } = await import('@/lib/workers/rate-limit-manager')
              const canCall = await rateLimitManager.canCall('sleeper', 'stats/nfl/week').catch(() => true)
              const synced = await syncPlayerWeeklyScoresForRedraftSeason({ seasonId, week, actorId: 'system:score-sync-backfill' })
              return { rateLimited: !canCall, providerRows: synced?.weekStatsFromProvider ?? 0 }
            },
          },
        )
        bigBrotherOutcomes[house.outcome] = (bigBrotherOutcomes[house.outcome] ?? 0) + 1
      } catch (e) {
        bigBrotherFailed += 1
        console.error('[score-sync big-brother]', season.leagueId, e instanceof Error ? e.message : 'unknown error')
      }
    }
    if (season.league?.leagueType === 'pirate' || season.league?.leagueVariant === 'pirate') {
      try {
        const auto = await runPirateAutopilot(season.leagueId)
        pirateLocksCarried += auto.carried
        pirateStealsUndone += auto.reversed
        pirateClaimsCreated += await seedPirateClaims(season.leagueId)
        await queuePirateProtectionReminders(season.leagueId)
      } catch { pirateSeedFailed += 1 }
    }
    // After the sweep above, so a week sealed on this tick is decided on this tick.
    await runKingOfTheHill(season)
  }

  const pirateSettlements = await maintainPirateClaims({ limit: 30 }).catch(() => ({ considered: 0, transferred: 0, failed: 1 }))

  return {
    seasonsConsidered: seasons.length,
    reconciled,
    skippedUnresolvedWeek,
    skippedSealedWeek,
    failed,
    matchupsRecalculated,
    weeksFinalized,
    finalizeFailed,
    finalizeRefusals,
    survivorWeeks,
    collegeEvidence,
    tournamentFailed,
    tournamentOutcomes,
    guillotineChops,
    guillotineFailed,
    rosterChangesApplied,
    rosterChangesFailed,
    guillotineOutcomes,
    bigBrotherFailed,
    bigBrotherOutcomes,
    pirateClaimsCreated,
    pirateSeedFailed,
    pirateLocksCarried,
    pirateStealsUndone,
    pirateSettlements,
    kothWeeksDecided,
    kothPending,
    kothFailed,
    playoffMatchupsScored,
    playoffFailed,
    playoffOutcomes,
    statCorrectionFailed,
    statCorrectionOutcomes,
  }
}

async function runPirateLineupEvidenceCapture() {
  const seasons = await prisma.redraftSeason.findMany({ where: { AND: [
    engineSeasonScope({ statuses: [...SCORING_SEASON_STATUSES] }),
    { league: { OR: [{ leagueType: 'pirate' }, { leagueVariant: 'pirate' }] } },
  ] }, select: { id: true, leagueId: true, season: true, league: { select: { leagueType: true, leagueVariant: true } } } })
  // Capture every Pirate league before the rotating scoring batch and slower
  // automation bridges: a lock snapshot cannot be reconstructed on a later tick.
  const results = await Promise.allSettled(seasons.map(async (season) => {
    if (!season.league || !isPirateLeague(season.league)) return 0
    const resolved = await resolveSeasonWeekForRedraftSeason(season.id)
    if (!resolved.ok) return 0
    let captured = 0
    for (const week of [resolved.fantasyWeek, resolved.fantasyWeek + 1]) {
      captured += await capturePirateLineupEvidence({ leagueId: season.leagueId,
        seasonId: season.id, season: season.season, week })
    }
    return captured
  }))
  return { considered: seasons.length, captured: results.reduce((count, r) => count + (r.status === 'fulfilled' ? r.value : 0), 0),
    failed: results.filter((r) => r.status === 'rejected').length }
}

// This branch added its own cron GET here. #284 landed an equivalent one further down
// (kept), so both would have exported `GET` from the same module. Dropped this copy rather
// than main's: main's is the shipped, reviewed version, and it sidesteps the build bug
// entirely by writing "every 5 minutes" in prose instead of the literal `*/5 * * * *`,
// whose `*/` closes a block comment early.

export async function POST(request: Request) {
  const gate = await requireAdminOrBearer(request)
  if (!gate.ok) return gate.res

  const body = await readBody(request)
  const leagueId = body.leagueId?.trim()
  const seasonId = body.seasonId?.trim()
  const week = body.week != null ? Number(body.week) : undefined
  const actorId = gate.user.id ?? gate.user.email ?? 'system'

  if (!leagueId && !seasonId) {
    return NextResponse.json(await runLegacyAutomationBridge())
  }

  try {
    const syncSummary = await syncPlayerWeeklyScoresForRedraftSeason({
      leagueId,
      seasonId,
      week,
      actorId,
    })
    const matchups = await recalculateMatchupsForSeasonWeek(syncSummary.seasonId, syncSummary.week)
    const standings = await updateStandings(syncSummary.seasonId, syncSummary.week)
    const status = syncSummary.scoresUpserted > 0 ? 'synced' : 'unavailable'

    return NextResponse.json({
      ok: true,
      status,
      updated: syncSummary.scoresUpserted,
      message:
        status === 'synced'
          ? 'NFL weekly cached stats synced into PlayerWeeklyScore.'
          : 'No cached NFL weekly stats were available to sync. Run the provider/cache job first.',
      sync: syncSummary,
      matchups,
      standings,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Score sync failed'
    const status = message.includes('not found') ? 404 : 500
    return NextResponse.json({ ok: false, error: message }, { status })
  }
}

/**
 * Vercel Cron issues a GET (scheduled every 5 minutes in vercel.json), but this route only
 * exported POST.
 * Measured in production 2026-07-19: 288 invocations in 24h, all 405 — no score sync ever ran
 * on schedule.
 *
 * POST keeps its existing `requireAdminOrBearer` gate untouched. GET is gated on
 * `requireCronAuth` (what Vercel's scheduler presents, and already a superset of the admin
 * secrets), and runs the no-body path POST takes when called without a leagueId/seasonId —
 * which is exactly what a scheduled invocation does.
 */
export async function GET(request: Request) {
  // Name CRON_SECRET explicitly, matching #289. `requireCronAuth` resolves
  // `preferredSecretEnv ?? LEAGUE_CRON_SECRET ?? CRON_SECRET`, and LEAGUE_CRON_SECRET IS set
  // in prod — so a bare call compares Vercel's `Bearer $CRON_SECRET` against the wrong
  // variable and 401s. #289 fixed the 13 routes under app/api/cron/; this one lives under
  // app/api/redraft/ and was missed, so it would still have 401'd after this merge.
  if (!requireCronAuth(request as unknown as NextRequest, 'CRON_SECRET')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  /*
   * `withSyncJobRun` writes its row before the bridge runs, so the heartbeat is recorded on
   * every scheduled fire — including the preseason ones that legitimately find nothing to
   * score, and including a run the platform kills at maxDuration (no user code runs after a
   * kill, so the row never closes; the started_at it already wrote is still the heartbeat).
   */
  const bridge = await withSyncJobRun(
    { jobName: JOB, trigger: 'cron', sport: 'NFL' },
    async () => {
      const pirateEvidence = await runPirateLineupEvidenceCapture().catch(() => ({ considered: 0, captured: 0, failed: 1 }))
      // Both halves, and the redraft half is the one this job advertised and
      // never ran. Legacy first so a redraft failure cannot cost the
      // survivor/zombie/C2C sweep that has been working all along.
      const legacy = await runLegacyAutomationBridge()
      // Plan progression uses only scores already sealed by a prior reconciliation.
      // Run its bounded batch before the large redraft sweep so a long provider
      // pass cannot starve Survivor for the entire season.
      const survivorSeason = await runPlannedSurvivorSeasonBatch().catch(error => {
        reportSurvivorAutomationError(error, { job: 'season_batch' })
        return {
          considered: 0, failed: 1,
          outcomes: { batch_error: 1 },
          error: error instanceof Error ? error.message : String(error),
        }
      })
      const survivorSitOuts = await runNbaTribeSitOutDeadlineBatch().catch(error => {
        reportSurvivorAutomationError(error, { job: 'sit_out_batch' })
        return { considered: 0, failed: 1, outcomes: { batch_error: 1 } }
      })
      // After the season step, so councils it just opened send their notices this tick.
      const survivorNotifications = await processDueSurvivorNotifications().catch(error => {
        reportSurvivorAutomationError(error, { job: 'notifications' })
        return { leagues: 0, sent: 0, failed: 1 }
      })
      const redraft = await runRedraftReconciliation()
      return { ...legacy, redraft, pirateEvidence, survivorSeason, survivorSitOuts, survivorNotifications, updated: redraft.reconciled }
    },
    (r) => ({
      rowsWritten: r.matchupsRecalculated + r.redraft.matchupsRecalculated,
      rowsRead: r.redraft.seasonsConsidered,
      // Survivor/zombie leagues each report their own failures without throwing; a partial
      // sweep is a degraded run, not a dead one.
      // Every failing step is named, so a `partial` row says what broke (§2d).
      errors: [
        ...r.zombieResolutionErrors.map((e) => `zombie_resolution league=${e.leagueId} week=${e.week}: ${e.error}`),
        ...r.zombieActivation.failures.slice(0, 5).map((f) => `zombie_activation league=${f.leagueId}: ${f.error}`),
        ...r.zombieHousekeepingErrors.slice(0, 5).map((e) => `zombie_housekeeping: ${e}`),
        ...(r.survivorBridge.failed > 0 ? [`survivor_bridge: ${r.survivorBridge.failed} league(s) failed`] : []),
        ...(r.survivorSeason.failed > 0 ? [`survivor_season_batch: ${r.survivorSeason.failed} failed${'error' in r.survivorSeason && r.survivorSeason.error ? ` (${r.survivorSeason.error})` : ''}`] : []),
        ...(r.survivorSitOuts.failed > 0 ? [`survivor_sit_outs: ${r.survivorSitOuts.failed} failed`] : []),
        ...(r.survivorNotifications.failed > 0 ? [`survivor_notifications: ${r.survivorNotifications.failed} failed`] : []),
        ...(r.redraft.failed > 0 ? [`redraft_reconcile: ${r.redraft.failed} failed`] : []),
        ...(r.redraft.finalizeFailed > 0 ? [`redraft_finalize: ${r.redraft.finalizeFailed} failed`] : []),
        ...(r.redraft.guillotineFailed > 0 ? [`guillotine: ${r.redraft.guillotineFailed} failed`] : []),
        ...(r.redraft.bigBrotherFailed > 0 ? [`big_brother: ${r.redraft.bigBrotherFailed} failed`] : []),
        ...(r.redraft.pirateSeedFailed > 0 ? [`pirate_seed: ${r.redraft.pirateSeedFailed} failed`] : []),
        ...(r.pirateEvidence.failed > 0 ? [`pirate_evidence: ${r.pirateEvidence.failed} failed`] : []),
        ...(r.redraft.pirateSettlements.failed > 0 ? [`pirate_settlements: ${r.redraft.pirateSettlements.failed} failed`] : []),
        ...(r.redraft.kothFailed > 0 ? [`king_of_the_hill: ${r.redraft.kothFailed} failed`] : []),
        ...(r.redraft.tournamentFailed > 0 ? [`tournament: ${r.redraft.tournamentFailed} failed`] : []),
        ...(r.redraft.playoffFailed > 0 ? [`playoff: ${r.redraft.playoffFailed} failed`] : []),
      ],
      status:
        r.survivorBridge.failed > 0 ||
        r.survivorSeason.failed > 0 ||
        r.survivorSitOuts.failed > 0 ||
        r.survivorNotifications.failed > 0 ||
        r.zombieResolutionFailed > 0 ||
        r.zombieActivation.failures.length > 0 ||
        r.zombieHousekeepingErrors.length > 0 ||
        r.redraft.failed > 0 ||
        r.redraft.finalizeFailed > 0 ||
        r.redraft.guillotineFailed > 0 ||
        r.redraft.bigBrotherFailed > 0 ||
        r.redraft.pirateSeedFailed > 0 ||
        r.pirateEvidence.failed > 0 ||
        r.redraft.pirateSettlements.failed > 0 ||
        r.redraft.kothFailed > 0 ||
        r.redraft.tournamentFailed > 0 ||
        r.redraft.playoffFailed > 0
          ? 'partial'
          : // Nothing to score yet only because weeks are waiting on games: a normal hold, not a
            // degraded run (§2d). Any real work this tick keeps it `success`.
            r.zombieWeeksWaiting.length > 0 &&
              r.matchupsRecalculated + r.redraft.matchupsRecalculated === 0 &&
              r.zombieWeeksResolved === 0 &&
              r.zombieSeasonsClosed === 0
            ? 'waiting'
            : 'success',
      metadata: {
        matchupsRecalculated: r.matchupsRecalculated,
        survivorSynced: r.survivorBridge.synced,
        survivorFailed: r.survivorBridge.failed,
        survivorReady: r.survivorBridge.ready,
        survivorPending: r.survivorBridge.pending,
        survivorSkipped: r.survivorBridge.skipped,
        survivorSeason: r.survivorSeason,
        survivorSitOuts: r.survivorSitOuts,
        survivorNotifications: r.survivorNotifications,
        zombieActivation: { ...r.zombieActivation, failures: r.zombieActivation.failures.slice(0, 10) },
        zombieResolutionAttempts: r.zombieResolutionAttempts,
        zombieResolutionFailed: r.zombieResolutionFailed,
        zombieResolutionErrors: r.zombieResolutionErrors.slice(0, 10),
        zombieWeeksResolved: r.zombieWeeksResolved,
        zombieWeeksWaiting: r.zombieWeeksWaiting.length,
        zombieWeeksWaitingSample: r.zombieWeeksWaiting.slice(0, 10),
        zombieSeasonsClosed: r.zombieSeasonsClosed,
        zombieHousekeepingLeagues: r.zombieHousekeepingLeagues,
        zombieHousekeepingErrors: r.zombieHousekeepingErrors.slice(0, 10),
        c2cLeaguesSynced: r.c2cLeaguesSynced,
        redraft: r.redraft,
        pirateEvidence: r.pirateEvidence,
      },
    }),
  )
  return NextResponse.json(bridge)
}
