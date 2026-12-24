/**
 * GET/POST /api/cron/import-player-game-stats
 *
 * Vercel Cron: daily at 06:40 UTC (see vercel.json).
 *
 * Sleeper week stats → ingestSportStats (normalization + fantasy points) → PlayerGameStat →
 * generateGameFactsFromExistingStats → PlayerGameFact, with an explicit per-week completion
 * ledger. See lib/player-game-stats/importPlayerGameStats.ts for the full design rationale.
 *
 * Per run: sweep stale telemetry → acquire the atomic run lock → resolve the newest season
 * with data → repair PARTIAL weeks first (facts-only regeneration, no provider call) → ingest
 * MISSING weeks oldest-first, bounded by maxWeeks and a wall-clock budget. Provider failures
 * are tagged (timeout/http/network) per week and never abort the run. Idempotent throughout;
 * once a season reconciles this is a cheap no-op.
 *
 * Query params:
 *   season   — override season (default: current UTC year, with fallback walk-back)
 *   week     — process exactly this week (full fetch+ingest, even if completed)
 *   maxWeeks — cap weeks per run (default 6)
 *   limit    — cap player rows per week (smoke tests; such weeks stay `partial` by design)
 *   dryRun   — "true" to fetch/count without writing
 *   gameDay  — "1" re-imports the week with a game in play, and does nothing when none is. See the
 *              block that reads it.
 *
 *   multiSport — "1" switches to the Rolling Insights date sweep for MLB / NBA / NHL / NCAAB /
 *                SOCCER and skips the whole NFL path above. See the block that reads it.
 *   sport      — with multiSport=1, restrict to one of those sports
 *   days       — with multiSport=1, how many days back to sweep (default 3, max 120)
 *   from,to    — with multiSport=1, an explicit YYYY-MM-DD range for a historical backfill
 */

import type { NextRequest } from "next/server"
import { NextResponse } from "next/server"
import { requireCronAuth } from "@/app/api/cron/_auth"
import { prisma } from "@/lib/prisma"
import { toPrismaJsonInput } from "@/lib/prisma-json"
import { createRunBudget, rotateForFairness } from "@/lib/cron/runBudget"
import { recordSyncJobRun, withSyncJobRun, type SyncJobOutcome } from "@/lib/production-health/syncJobRunTelemetry"
import { findNflWeekInPlay } from "@/lib/player-game-stats/nflWeekInPlay"
import {
  dateRange,
  ingestRollingInsightsGameLogs,
  lateIdentityBoxDates,
  recentDates,
} from "@/lib/sports-data/rollingInsightsGameLogs"
import { pendingStatCorrectionDates } from "@/lib/sports-data/statCoverage"
import { currentScheduleSeason, syncRiSeasonSchedule } from "@/lib/sports-data/riSeasonSchedule"
import { scoreProjectionAccuracyForCompletedWeeks } from "@/lib/projections/projectionAccuracy"
import { gradingSource } from "@/lib/season-forecast/forecastVerification"
import { gradeSeasonForecasts, type ForecastAccuracyRecord } from "@/lib/season-forecast/forecastAccuracy"
import { isDailyFormSport } from "@/lib/projections/dailySportForm"
import { writeDailySportFormCache } from "@/lib/projections/dailySportFormStore"
import { officialNhlCheckDates } from "@/lib/nhl-scoring/officialCheckDates"
import { enrichOfficialNhlGameWinningGoals } from "@/lib/nhl-scoring/officialGameWinningGoalsIngest"
import { enrichOfficialNhlGoalieGameStats } from "@/lib/nhl-scoring/officialGoalieGameStatsIngest"
import {
  SleeperWeeklyStatsFetcher,
  acquireRunLock,
  findWeeksNeedingWork,
  importPlayerGameStatsForWeek,
  isPlayerGameStatsSchemaReady,
  loadKnownNflPlayerIds,
  repairWeekFacts,
  resolveIngestableSeason,
  sweepStaleIngestionState,
  type ImportWeekReport,
} from "@/lib/player-game-stats/importPlayerGameStats"

export const dynamic = "force-dynamic"
export const maxDuration = 300

const RUN_BUDGET_MS = 240_000

/**
 * Heartbeat identity for the `?multiSport=1` schedule, read by PROBES in
 * scripts/cron-freshness-check.mjs. Renaming it here without renaming it there makes the
 * freshness monitor report CONFIG ("no rows for job_name") forever.
 */
const JOB_MULTI_SPORT = "cron-import-player-game-stats-multisport"
/**
 * Heartbeat identity for the `?gameDay=1` schedule, read by PROBES in
 * scripts/cron-freshness-check.mjs. One row per fire, including the fires that find no game in play
 * and call nobody: outside game windows that is every fire, and it is the healthy state.
 */
const JOB_GAME_DAY = "cron-import-player-game-stats-game-day"
const DEFAULT_MAX_WEEKS = 6

/**
 * Sports whose per-game player lines come from Rolling Insights `/live/{date}/{SPORT}`.
 *
 * NFL is absent because it already has a better source here: Sleeper's weekly stats, with a
 * completion ledger and fantasy points already computed. NCAAF is absent because its per-game
 * lines come from CollegeFootballData instead, written by `import-stat-lines` from the
 * `/games/players` responses it already fetches (lib/stats/cfbdGameLogs.ts, 2026-09-23).
 *
 * ⚠ CORRECTED 2026-09-23: this used to say Rolling Insights "carries no college football data at
 * all — measured `fetched: 0`". It does: NCAAFB is on the SECOND RI account (`RSC_TOKEN2`), and a
 * probe with only the first token reads as "no college". See the two-account warning in CLAUDE.md.
 */
/*
 * NCAAF joined 2026-11-21: CFBD stopped answering on 2026-11-10 (monthly quota), and the C2C roster
 * page needs college lines the same day. Rolling Insights rows (`source: rolling_insights_live`) sit
 * BESIDE the CFBD rows rather than replacing them: they are keyed on the identity id, not the CFBD
 * athlete id, so the CFBD-keyed NCAAF readers never see them. This nightly pass reconciles what the
 * live tick wrote during the games.
 */
const MULTI_SPORT_GAME_LOG_SPORTS = ["MLB", "NBA", "NHL", "NCAAB", "NCAAF", "SOCCER"] as const

type WeekOutcome = ImportWeekReport | {
  season: number
  week: number
  providerFailure: string
  status?: number
}

const multiSportCandidates = (sport: string | null | undefined) =>
  MULTI_SPORT_GAME_LOG_SPORTS.filter((s) => (sport ? s === sport : true))

/**
 * The multi-sport sweep opens its heartbeat row BEFORE it starts and closes it at the end.
 *
 * It used to write one finished row at the end, so a run killed part-way left nothing: on 2026-12-23
 * a worker redeploy ended it at 07:00:51 and the day read as "never fired". Now the row is there as
 * `running`, and the shared sweep marks it failed ("abandoned") if nothing closes it.
 */
async function handleRecorded(req: NextRequest) {
  const url = new URL(req.url)
  if (url.searchParams.get("multiSport") !== "1") return handle(req)
  // Replaced by the sweep's own outcome; left standing only if `handle` returned before the sweep.
  let outcome: SyncJobOutcome = { errors: ["the run returned before the multi-sport sweep started"] }
  return withSyncJobRun(
    {
      jobName: JOB_MULTI_SPORT,
      jobScope: multiSportCandidates(url.searchParams.get("sport")?.trim().toUpperCase()).join(","),
      trigger: "cron",
    },
    () => handle(req, (swept) => { outcome = swept }),
    () => outcome,
  )
}

async function handle(req: NextRequest, reportMultiSport?: (outcome: SyncJobOutcome) => void) {
  const url = new URL(req.url)
  const dryRun = url.searchParams.get("dryRun") === "true"
  const seasonParam = Number(url.searchParams.get("season"))
  const weekParam = Number(url.searchParams.get("week"))
  const limitParam = Number(url.searchParams.get("limit"))
  const maxWeeksParam = Number(url.searchParams.get("maxWeeks"))
  const startedAt = Date.now()

  // Deploy-ordering safety: until the additive player_game_stats migration is applied, this
  // run is a clean no-op — 200, zero writes (not even a lock row).
  if (!(await isPlayerGameStatsSchemaReady())) {
    return NextResponse.json({
      ok: false,
      skipped: true,
      reason: "migration_pending: player_game_stats lacks the provider-telemetry columns; apply 20260721120000_player_game_stats_provider_telemetry",
      durationMs: Date.now() - startedAt,
    })
  }

  /*
   * MULTI-SPORT MODE — `?multiSport=1`, optionally narrowed with `?sport=`.
   *
   * ⚠ AN EXCLUSIVE MODE, ABOVE THE LOCK, ON PURPOSE. Everything below this point is
   * NFL-by-construction: `SleeperWeeklyStatsFetcher` serves only NFL, the completion ledger is
   * keyed by NFL week, and `acquireRunLock` is a single global lock this job holds for its whole
   * run. Measured on production 2026-08-27, that is why `player_game_stats` held 252,768 rows and
   * every one was NFL. Threading six more sports through the NFL ledger would mean either
   * serialising them behind one lock or inventing a week number for sports that have no weeks.
   *
   * The other sports instead sweep DATES against Rolling Insights' `/live/{date}/{SPORT}`, which
   * the contract describes as returning started AND finished events — so the same call is both
   * the live tick and the historical backfill. Newest-first, budgeted, and resumable by simply
   * running again: the upsert key is (playerId, sportType, gameId), so re-covering a date is free.
   *
   * NOT A NEW ROUTE, deliberately — the repo sits at Vercel's 2048-route ceiling and per-game
   * player stats already have a home here.
   */
  if (url.searchParams.get("multiSport") === "1") {
    const explicit = url.searchParams.get("sport")?.trim().toUpperCase()
    const daysParam = Number(url.searchParams.get("days"))
    const days = Number.isFinite(daysParam) && daysParam > 0 ? Math.min(Math.floor(daysParam), 120) : 3
    const fromDate = url.searchParams.get("from")
    const toDate = url.searchParams.get("to")

    const candidates = multiSportCandidates(explicit)
    const budget = createRunBudget(RUN_BUDGET_MS)
    const perSport: Record<string, unknown> = {}
    const deferred: string[] = []
    let schedule: Record<string, unknown> | null = null
    const syncSchedule = async (sport: (typeof MULTI_SPORT_GAME_LOG_SPORTS)[number]) => {
      if (dryRun || fromDate || toDate || budget.exhausted() || !candidates.includes(sport)) return
      try {
        // Baseball is a calendar-year season. College basketball and soccer span two years.
        const now = new Date()
        // Soccer's next season can be published in June. Verify it before August so its
        // 38 gameweeks are ready when dynasty leagues roll forward.
        const season = sport === "MLB" ? now.getUTCFullYear()
          : sport === "SOCCER" ? now.getUTCFullYear() - (now.getUTCMonth() < 5 ? 1 : 0)
            : currentScheduleSeason()
        const officialMlb = sport === 'MLB' && budget.remainingMs() > 30_000
          ? import('@/lib/workers/providers/officialMlbSchedule').then(({ syncOfficialMlbSchedule }) =>
            Promise.all([season, season + 1].map(year => syncOfficialMlbSchedule(prisma, year, now).catch(() => ({ season: year, status: 'unavailable' })))))
          : null
        const [result, official] = await Promise.all([syncRiSeasonSchedule({ sport, season, db: prisma as never }), officialMlb])
        schedule = { ...(schedule ?? {}), [sport]: official ? { ...result, official } : result }
      } catch (err) {
        schedule = { ...(schedule ?? {}), [sport]: { error: String(err).slice(0, 200) } }
      }
    }

    // MLB's complete slate is required for lineup locks and safe week sealing. Fetch it before
    // the multi-sport stat sweep can spend the whole run budget; no new cron slot is needed.
    await syncSchedule("MLB")
    // Future NBA and NHL dates drive imported lineup and playoff projections.
    await Promise.all([syncSchedule("NBA"), syncSchedule("NHL")])
    // Fetch the complete college slate before daily stat sweeps can exhaust the run budget.
    await syncSchedule("NCAAB")

    // NBA C2C uses college boxes only for saved campus lineups. Reserve a small part of the
    // existing pass, and report a provider refusal without retrying elsewhere in this run.
    let nbaCampus: unknown = null
    if (!dryRun && !fromDate && !toDate && candidates.includes("NCAAB") && budget.remainingMs() > 45_000) {
      try {
        const { refreshActiveNbaCampusWeeks } = await import("@/lib/c2c/refreshActiveNbaCampusWeeks")
        nbaCampus = await refreshActiveNbaCampusWeeks(prisma, { now: new Date(), deadlineAt: Date.now() + Math.min(30_000, budget.remainingMs() - 15_000), maxEvents: 20 })
      } catch (err) { nbaCampus = { error: String(err).slice(0, 200) } }
    }

    // Three verified soccer slates define future gameweeks and keep the current
    // finalizer complete. Fetch them before the stat sweep spends the budget.
    await syncSchedule("SOCCER")

    // Rotated so a budget cut does not starve the same sport every night.
    for (const s of rotateForFairness(candidates)) {
      if (!explicit && budget.exhausted()) {
        deferred.push(s)
        continue
      }
      const dates =
        fromDate && toDate ? dateRange(fromDate, toDate) : recentDates(days)
      try {
        const correctionDates = s === "NBA" && !fromDate && !toDate && !dryRun
          ? await pendingStatCorrectionDates(prisma, s)
          : []
        perSport[s] = await ingestRollingInsightsGameLogs({
          sport: s,
          dates: [...new Set([...dates, ...correctionDates])],
          persistSchedule: s === "NHL" || s === "NBA",
          shouldStop: () => budget.exhausted(),
        })
      } catch (err) {
        perSport[s] = { error: String(err).slice(0, 200) }
      }

      if (s === "NHL" && !budget.exhausted()) {
        try {
          // Two fresh dates plus one older date cover late official corrections and
          // earlier outages without consuming another cron slot or full-season scan.
          const bonusDates = fromDate && toDate ? dates : officialNhlCheckDates(dates)
          const bonus = await enrichOfficialNhlGameWinningGoals({ dates: bonusDates,
            shouldStop: () => budget.remainingMs() < 50_000 })
          const result = perSport[s] as Record<string, unknown>
          result.officialGameWinningGoals = bonus
          if (bonus.errors.length) result.errors = [
            ...((result.errors as string[] | undefined) ?? []),
            ...bonus.errors.map((error) => `official game-winning goals: ${error}`),
          ]
          if (budget.remainingMs() >= 50_000) {
            const goalie = await enrichOfficialNhlGoalieGameStats({ dates: bonusDates,
              shouldStop: () => budget.remainingMs() < 45_000 })
            result.officialGoalieGameStats = goalie
            if (goalie.errors.length) result.errors = [
              ...((result.errors as string[] | undefined) ?? []),
              ...goalie.errors.map((error) => `official goalie game stats: ${error}`),
            ]
          }
        } catch (err) {
          const result = perSport[s] as Record<string, unknown>
          result.errors = [
            ...((result.errors as string[] | undefined) ?? []),
            `official NHL enrichment: ${String(err).slice(0, 180)}`,
          ]
        }
      }

      /*
       * 🛑 THE SECOND WRITE TO `player_game_log_cache` WAS REMOVED 2026-12-12 (work order §2e). It fetched
       * Rolling Insights `/live` a second time for NBA, NHL, MLB and NCAAB and wrote NOTHING: the cache is
       * keyed on a fantasy week and `/live` rows carry none for a daily sport, so every row was skipped
       * (measured: 688 NHL, 308 NBA, 1,441 NCAAB rows read and 0 written, every run of the week). And
       * nothing needs it: `playerWeeklyScoreService` reads `player_game_stats` for every daily sport
       * (`isDailyStatSport`) and reads this cache for NFL only. Scoring was never fed by it. The NFL cache
       * keeps its own writer; the adapter stays in `riLiveGameLogAdapter.ts` for a future date-keyed cache.
       */

      /*
       * THIRD WRITE: the AF projection / position-rank lines the waiver and lineup screens read
       * (lib/projections/dailySportFormStore.ts), rebuilt from the rows the sweep above just
       * refreshed. Here rather than in a new cron for the same reason as the cache above — the
       * schedule is capped — and because a derived table refreshed by the run that writes its
       * input cannot fall a day behind it. A budget-skipped sport keeps yesterday's lines.
       */
      if (!budget.exhausted() && isDailyFormSport(s)) {
        try {
          const form = await writeDailySportFormCache(prisma, s)
          perSport[s] = { ...((perSport[s] as Record<string, unknown>) ?? {}), form }
        } catch (err) {
          perSport[s] = { ...((perSport[s] as Record<string, unknown>) ?? {}), form: { error: String(err).slice(0, 200) } }
        }
      }
    }

    /*
     * College boxes saved before one of the team's players had an identity are missing his line. Re-read
     * those days with whatever time the normal sweep left, newest first. Each day drops off the list once
     * it is read again.
     */
    let lateIdentityBoxes: Record<string, unknown> | null = null
    if (!dryRun && !fromDate && !toDate && candidates.includes("NCAAB") && budget.remainingMs() > 60_000) {
      try {
        const lateDates = await lateIdentityBoxDates(prisma, "NCAAB")
        if (lateDates.length) {
          const reread = await ingestRollingInsightsGameLogs({
            sport: "NCAAB", dates: lateDates, shouldStop: () => budget.remainingMs() < 45_000,
          })
          lateIdentityBoxes = { dates: lateDates, datesFetched: reread.datesFetched, written: reread.written,
            unresolved: reread.unresolved, errors: reread.errors.slice(0, 3) }
        }
      } catch (err) { lateIdentityBoxes = { error: String(err).slice(0, 200) } }
    }

    const written = Object.values(perSport).reduce<number>(
      (a, r) => a + (typeof (r as { written?: number }).written === "number" ? (r as { written: number }).written : 0),
      0,
    )
    /*
     * ⚠ A HEARTBEAT, BECAUSE THE TABLE PROBE ON THIS ROUTE BELONGS TO THE OTHER MODE.
     *
     * This sweep writes the same `player_game_stats.updatedAt` that the default NFL mode probes
     * an hour earlier, so a table probe here reads THIS job healthy on THAT job's run. The NFL
     * probe is scoped with `seasonal.sport`; this pass covers MLB/NBA/NHL/NCAAB/NCAAF and needs
     * its own identity. `scripts/cron-freshness-check.mjs` named this fix in its NO_PROBE entry.
     *
     * Recorded even when every sport is deferred for budget: a deferral proves the job woke up,
     * which is the whole claim a heartbeat makes.
     */
    const importErrors = Object.entries(perSport).flatMap(([sport, value]) => {
      const result = value as { error?: string; errors?: string[] }
      return [
        ...(result.error ? [`${sport}: ${result.error}`] : []),
        ...(result.errors ?? []).map((error) => `${sport}: ${error}`),
      ]
    })
    reportMultiSport?.({
      rowsWritten: written,
      rowsSkipped: deferred.length,
      errors: importErrors,
      metadata: {
        days,
        deferredSports: deferred,
        explicitSport: explicit ?? null,
        schedule,
        nbaCampus,
        lateIdentityBoxes,
        // Lines dropped because the player has no identity. Nobody reads this route's response, and
        // weeks of dropped college lines went unseen because the count was only there.
        unresolvedLines: Object.fromEntries(
          Object.entries(perSport)
            .map(([sport, v]) => [sport, (v as { unresolved?: number }).unresolved ?? 0] as const)
            .filter(([, count]) => count > 0),
        ),
        // `season_type` labels riSeasonType.ts could not classify (GAPS N-13). Persisted here
        // because the route's response is read by nobody; an NHL preseason / MLB postseason
        // label we have not seen yet is how that gap gets closed without a probe.
        unrecognizedSeasonTypes: Object.fromEntries(
          Object.entries(perSport)
            .map(([sport, v]) => [sport, (v as { unrecognizedSeasonTypes?: string[] }).unrecognizedSeasonTypes ?? []] as const)
            .filter(([, labels]) => labels.length > 0),
        ),
      },
    })

    return NextResponse.json({
      ok: importErrors.length === 0,
      mode: "multiSport",
      provider: "rolling_insights",
      written,
      sports: perSport,
      schedule,
      nbaCampus,
      deferredForBudget: deferred.length ? deferred : undefined,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    })
  }

  /*
   * GAME-DAY MODE — `?gameDay=1`, every 15 minutes (cron-schedule.json).
   *
   * The daily run above imports a week once, at 06:40 UTC, so a Sunday starter's stat line reached
   * the database on Monday morning — and with it the matchup board's box score and AllFantasy's own
   * points estimate for a league whose platform sends no player scores (lib/core-app/matchupOwnPoints.ts).
   *
   * This mode re-imports the week that has a game in play, and ONLY while one does. The gate reads
   * the stored schedule; with no game in play it records its heartbeat and returns without the lock,
   * the season probe or any provider call. With one in play it becomes an explicit-week run of the
   * ordinary path below: one Sleeper request for the week, the same upsert, the same ledger.
   */
  const gameDay = url.searchParams.get("gameDay") === "1"
  const weekInPlay = gameDay ? await findNflWeekInPlay() : null
  if (gameDay) {
    await recordSyncJobRun(
      { jobName: JOB_GAME_DAY, jobScope: "NFL", trigger: "cron" },
      { rowsWritten: 0, rowsSkipped: 0, errors: [], metadata: { weekInPlay } },
      Date.now() - startedAt,
    )
    if (!weekInPlay) {
      return NextResponse.json({
        ok: true,
        mode: "gameDay",
        skipped: true,
        reason: "no NFL game in play",
        durationMs: Date.now() - startedAt,
      })
    }
  }

  // Stale-state sweep BEFORE lock acquisition: a function killed mid-run must not block the
  // next scheduled run beyond the stale threshold, and its telemetry row is truthfully
  // closed as timed_out rather than lingering as 'running' forever.
  const swept = dryRun ? { sweptRuns: 0, sweptLedger: 0 } : await sweepStaleIngestionState()

  // Atomic lock: single INSERT ... WHERE NOT EXISTS — concurrent invocations cannot both win.
  const lockId = dryRun ? null : await acquireRunLock("cron")
  if (!dryRun && lockId == null) {
    return NextResponse.json(
      { ok: false, skipped: true, reason: "another run holds the lock", swept },
      { status: 409 },
    )
  }

  try {
    const fetcher = new SleeperWeeklyStatsFetcher()
    const requestedSeason = weekInPlay
      ? weekInPlay.season
      : Number.isFinite(seasonParam) && seasonParam > 2000
        ? seasonParam
        : new Date().getUTCFullYear()

    const resolved = await resolveIngestableSeason(requestedSeason, fetcher)
    if (!resolved) {
      throw new Error(`no ingestable season found walking back from ${requestedSeason}`)
    }

    const maxWeeks = Number.isFinite(maxWeeksParam) && maxWeeksParam > 0
      ? Math.floor(maxWeeksParam)
      : DEFAULT_MAX_WEEKS

    const explicitWeek = weekInPlay
      ? weekInPlay.week
      : Number.isFinite(weekParam) && weekParam >= 1 ? Math.floor(weekParam) : null
    const plan = explicitWeek
      ? { missing: [explicitWeek], partial: [] as number[], completed: [] as number[] }
      : await findWeeksNeedingWork(resolved.season)

    const reports: WeekOutcome[] = []
    const repairs: WeekOutcome[] = []
    let budgetExhausted = false
    let processed = 0

    // Partial weeks first: facts-only regeneration is cheap (no provider call) and closes
    // the exact stats-without-facts gap the release hit on week 16.
    for (const week of plan.partial) {
      if (processed >= maxWeeks || Date.now() - startedAt > RUN_BUDGET_MS) { budgetExhausted = true; break }
      if (dryRun) { repairs.push({ season: resolved.season, week, providerFailure: "dry_run_skip" }); continue }
      try {
        repairs.push(await repairWeekFacts(resolved.season, week))
        processed += 1
      } catch (err) {
        repairs.push({ season: resolved.season, week, providerFailure: `repair_failed: ${err instanceof Error ? err.message : String(err)}` })
      }
    }

    const knownPlayerIds = plan.missing.length > 0 ? await loadKnownNflPlayerIds() : new Set<string>()

    for (const week of plan.missing.slice(0, Math.max(0, maxWeeks - processed))) {
      if (Date.now() - startedAt > RUN_BUDGET_MS) { budgetExhausted = true; break }
      const result = await importPlayerGameStatsForWeek({
        season: resolved.season,
        week,
        fetcher,
        knownPlayerIds,
        dryRun,
        ...(Number.isFinite(limitParam) && limitParam > 0 ? { limit: Math.floor(limitParam) } : {}),
      })
      if ("providerFailure" in result) {
        reports.push({ season: resolved.season, week, providerFailure: result.providerFailure, status: result.status })
      } else {
        reports.push(result)
        processed += 1
      }
    }

    const ingestReports = reports.filter((r): r is ImportWeekReport => !("providerFailure" in r))
    const totals = ingestReports.reduce(
      (acc, r) => ({
        fetched: acc.fetched + r.fetched,
        teamRowsFiltered: acc.teamRowsFiltered + r.teamRowsFiltered,
        ingested: acc.ingested + r.ingested,
        matchedPlayers: acc.matchedPlayers + r.matchedPlayers,
        unresolvedPlayers: acc.unresolvedPlayers + r.unresolvedPlayers,
        playerFactsGenerated: acc.playerFactsGenerated + r.playerFactsGenerated,
      }),
      { fetched: 0, teamRowsFiltered: 0, ingested: 0, matchedPlayers: 0, unresolvedPlayers: 0, playerFactsGenerated: 0 },
    )
    const providerFailures = reports.filter((r) => "providerFailure" in r)
    const weeksRemaining = explicitWeek
      ? []
      : [...plan.partial, ...plan.missing].filter(
          (week) => ![...repairs, ...reports].some((r) => r.week === week && !("providerFailure" in r)),
        )

    if (lockId) {
      await prisma.syncJobRun.update({
        where: { id: lockId },
        data: {
          // `success`, not `completed` — one vocabulary for the column. See the note in
          // lib/import-os/collector/prismaSyncStore.ts for why the map lives at write sites.
          status: "success",
          rowsRead: totals.fetched,
          rowsWritten: totals.ingested,
          rowsSkipped: totals.unresolvedPlayers,
          completedAt: new Date(),
          durationMs: Date.now() - startedAt,
          metadata: toPrismaJsonInput({
            season: resolved.season,
            fallbackSeasonUsed: resolved.fallbackUsed,
            weeksIngested: ingestReports.map((r) => r.week),
            weeksRepaired: repairs.filter((r) => !("providerFailure" in r)).map((r) => r.week),
            weeksRemaining,
            providerFailures: providerFailures.map((r) => ({ week: r.week, kind: (r as { providerFailure: string }).providerFailure })),
            budgetExhausted,
            swept,
            playerFactsGenerated: totals.playerFactsGenerated,
          }),
        },
      })
    }

    /*
     * Projection accuracy retro-scorer (P4-1). Once a week's actuals are proven complete,
     * rescore that week's stored projections (provider + AF mirror) against the actuals
     * under one canonical PPR ruler and persist the per-source/per-position error summary
     * to SportsDataCache — see lib/projections/projectionAccuracy.ts. Only weeks the ledger
     * already proved complete on a PREVIOUS run are eligible, so a partial ingest is never
     * scored; capped and budget-bounded so it cannot starve the ingest this cron exists for.
     */
    let projectionAccuracy:
      | Awaited<ReturnType<typeof scoreProjectionAccuracyForCompletedWeeks>>
      | { error: string }
      | null = null
    if (!dryRun && !explicitWeek && plan.completed.length > 0) {
      try {
        projectionAccuracy = await scoreProjectionAccuracyForCompletedWeeks(resolved.season, plan.completed, {
          maxWeeks: 2,
          budgetMs: Math.max(0, RUN_BUDGET_MS - (Date.now() - startedAt)),
        })
      } catch (err) {
        projectionAccuracy = { error: (err instanceof Error ? err.message : String(err)).slice(0, 200) }
      }
    }

    // Weekly private forecast study. Leave room for the bounded read transaction.
    let forecastAccuracy: ForecastAccuracyRecord | { error: string } | null = null
    if (!dryRun && !explicitWeek && Date.now() - startedAt < RUN_BUDGET_MS - 45_000) {
      forecastAccuracy = await gradeSeasonForecasts(resolved.season, new Date(),
        gradingSource(req.headers.get('user-agent'), url.search)).catch((err: unknown) => ({
        error: (err instanceof Error ? err.message : String(err)).slice(0, 200),
      }))
    }

    return NextResponse.json({
      ok: providerFailures.length === 0,
      dryRun,
      provider: "sleeper",
      sport: "NFL",
      requestedSeason,
      season: resolved.season,
      fallbackSeasonUsed: resolved.fallbackUsed,
      swept,
      plan: { partial: plan.partial, missing: plan.missing, completed: plan.completed.length },
      repairs,
      weeksProcessed: ingestReports.map((r) => r.week),
      weeksRemaining,
      providerFailures,
      budgetExhausted,
      projectionAccuracy,
      forecastAccuracy: forecastAccuracy && 'cohorts' in forecastAccuracy
        ? { season: forecastAccuracy.season, version: forecastAccuracy.version, gradedAt: forecastAccuracy.gradedAt,
            cohorts: forecastAccuracy.cohorts.length, source: forecastAccuracy.refresh?.source, readBack: true }
        : forecastAccuracy,
      ...totals,
      perWeek: reports,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (lockId) {
      await prisma.syncJobRun.update({
        where: { id: lockId },
        data: {
          status: "failed",
          errorMessage: message.slice(0, 500),
          completedAt: new Date(),
          durationMs: Date.now() - startedAt,
        },
      }).catch(() => undefined)
    }
    console.error("[cron/import-player-game-stats] failed:", message)
    return NextResponse.json(
      { ok: false, error: message.slice(0, 240), durationMs: Date.now() - startedAt },
      { status: 500 },
    )
  }
}

// NOTE: `CRON_SECRET` is named explicitly. `requireCronAuth` resolves
// `preferredSecretEnv ?? LEAGUE_CRON_SECRET ?? CRON_SECRET`, and LEAGUE_CRON_SECRET is set in
// production — a bare `requireCronAuth(req)` 401s on every scheduled run (see #289 / #304).
export async function GET(req: NextRequest) {
  if (!requireCronAuth(req, "CRON_SECRET")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  return handleRecorded(req)
}

export async function POST(req: NextRequest) {
  if (!requireCronAuth(req, "CRON_SECRET")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  return handleRecorded(req)
}
