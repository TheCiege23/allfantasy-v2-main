/**
 * GET/POST /api/cron/import-stat-lines
 *
 * Phase 1 of the AF Projections Engine (AF_PROJECTIONS_ENGINE_BRIEF.md):
 * Rolling Insights `player-stats/{season}/{SPORT}` -> `FantasyStatLine`.
 * This is the projection BASE — `fantasy_stat_lines` had 0 rows ever because
 * no writer existed. Run daily (season aggregates move daily at most).
 *
 * Optional query params:
 *   sport   — one sport code; omitted runs every supported sport
 *   season  — 4-digit year; when set, the prior-season bootstrap fallback is
 *             DISABLED (you asked for that season, you get that season or a
 *             loud failure).
 *   skipIdentityBackfill — "1" to run the stat sync alone (see below)
 *
 * ⚠ THE IDENTITY BACKFILL RUNS FIRST, AND THAT ORDERING IS THE WHOLE POINT.
 * `syncRollingInsightsPlayerStatsToDb` refuses to write when `PlayerIdentityMap` holds no rows
 * for the sport — correctly, because provider-keyed stat rows that join to nothing are the exact
 * failure this pipeline exists to avoid. Measured on production 2026-08-27, that map held 1,933
 * rows and every one was NFL, so five sports could never get past this step no matter how much
 * provider data was ingested. The backfill is DB-only (Rolling Insights' own player ids are
 * already sitting in `SportsPlayer.externalId` for every sport), idempotent, and bounded, so
 * running it here makes the dependency explicit and self-healing instead of a manual prerequisite
 * somebody has to remember.
 *
 * FAILS LOUDLY: zero rows written returns ok:false + HTTP 500 (same policy as
 * import-projections / import-injuries after Phase 0 — a cron that reports
 * success while writing nothing is how the last outage lasted a month).
 * Also fails when the unresolved rate exceeds the threshold: rows that join to
 * nothing are the exact failure this pipeline exists to avoid, so writing 60%
 * of the feed and calling it success would be a lie.
 *
 * A sport with NO player-stats source at all (SOCCER — the vendor documents none, see
 * `support_consequences`) reports `providerCoverage: "none"` and does NOT fail. A permanently red
 * light is one an operator stops reading.
 */

import type { NextRequest } from "next/server"
import { NextResponse } from "next/server"
import { requireCronAuth } from "@/app/api/cron/_auth"
import { createRunBudget, CRON_RUN_BUDGET_MS, rotateForFairness, respondBeforeEdge, CRON_HARD_RESPONSE_MS } from "@/lib/cron/runBudget"
import { syncRollingInsightsPlayerStatsToDb } from "@/lib/stats/rollingInsightsPlayerStats"
import { syncCfbdPlayerStatsToDb } from "@/lib/stats/cfbdPlayerStats"
import { backfillCfbdIdsForNcaaf } from "@/lib/sports-data/cfbdIdentityBridge"
import { backfillIdentityMapForSport } from "@/lib/sports-data/multiSportIdentityMap"
import { riSupports } from "@/lib/sports-data/rollingInsightsSupport"
import { SUPPORTED_SPORTS } from "@/lib/sport-scope"

export const dynamic = "force-dynamic"
export const maxDuration = 300

/**
 * Above this share of unresolved+ambiguous rows the run is declared FAILED
 * even if some rows were written — per the brief: "if it is high, stop and fix
 * matching before proceeding." 25% is a starting point, not a law; tighten it
 * once a real baseline is measured.
 */
const UNRESOLVED_RATE_FAILURE_THRESHOLD = 0.25

/**
 * College football's identity scan is capped; every other sport is read in full.
 *
 * The scan starts from the lowest id on every run, so a cap does not spread the work out: rows past it
 * are never read. College basketball has 22,060, and on 2026-12-17 all
 * 341 of its active players without an identity sat beyond row 20,000. Their box-score lines were
 * dropped, leaving 628 of 1,023 saved games short. The time budget (`shouldStop`) is what bounds a run.
 *
 * ⚠ NCAAF keeps its cap on purpose. Of its 2,378 active players past it, 1,319 repeat a name already on
 * file at the same school, so reading them would create duplicates that name matching cannot tell apart.
 * Its stats come from CFBD, not from this id.
 */
const NCAAF_IDENTITY_SCAN_PER_RUN = 20_000

const ALL_SPORTS = SUPPORTED_SPORTS.map((s) => String(s))

function resolveSports(param: string | null): string[] {
  const upper = param?.trim().toUpperCase() ?? ""
  if (upper && ALL_SPORTS.includes(upper)) return [upper]
  return rotateForFairness(ALL_SPORTS)
}

/** Which feed, if any, carries season stat lines for this sport. */
function statSourceFor(sport: string): "cfbd" | "rolling_insights" | "none" {
  // Rolling Insights carries no college football data at all — measured `fetched: 0` — so routing
  // NCAAF there produced an empty table and a cascade failure in compute-projections.
  if (sport === "NCAAF") return "cfbd"
  return riSupports("player_stats", sport) ? "rolling_insights" : "none"
}

interface SportOutcome {
  body: Record<string, unknown>
  failed: boolean
}

async function runOneSport(
  sport: string,
  season: number | undefined,
  skipIdentityBackfill: boolean,
  /**
   * The caller's budget, threaded IN rather than consulted around the call.
   *
   * 🛑 A BUDGET CHECKED ONLY BETWEEN SPORTS BOUNDS THE COUNT, NOT THE DURATION, AND ONE SPORT
   * WAS ENOUGH TO SPEND THE WHOLE WINDOW. Measured 2026-09-08 on the worker:
   *   {"ok":true,"sports":[],"deferredForBudget":["NCAAB","SOCCER","NFL","NBA","NHL","MLB","NCAAF"]}
   *   import-stat-lines ... OK 200 (270212ms)
   * Zero sports imported, all seven deferred, HTTP 200 — every six hours, for months, with
   * `player_game_log_cache` frozen at 7 NFL rows since 2026-06-24.
   */
  shouldStop?: () => boolean,
): Promise<SportOutcome> {
  const startedAt = Date.now()
  const source = statSourceFor(sport)

  /*
   * ⚠ THE IDENTITY BACKFILL RUNS EVEN WHEN THERE IS NO STAT SOURCE, AND THAT ORDERING IS LOAD-BEARING.
   *
   * It used to sit below the `source === "none"` return, so SOCCER — the one sport with no player
   * season-stats feed — never got an identity map at all. That was invisible here (this route
   * correctly reported "no source") and surfaced two steps away, where the multi-sport game-log
   * ingest refused with "identity map has no rollingInsightsId rows for this sport".
   *
   * The map is not a stat-lines private: game logs, injury resolution and news attribution all
   * join through it. Build it for every sport that has provider-keyed players, then decide
   * separately whether a stat feed exists.
   */
  const identity = skipIdentityBackfill
    ? null
    : await backfillIdentityMapForSport(sport, { limit: sport === "NCAAF" ? NCAAF_IDENTITY_SCAN_PER_RUN : undefined, shouldStop }).catch((e) => {
        console.error(`[cron/import-stat-lines] ${sport} identity backfill failed:`, e)
        return null
      })

  const identityReport = identity
    ? {
        scanned: identity.scanned,
        created: identity.created,
        linked: identity.linked,
        alreadyMapped: identity.alreadyMapped,
        ambiguous: identity.ambiguous,
        limitReached: identity.limitReached,
        errors: identity.errors.length ? identity.errors.slice(0, 3) : undefined,
      }
    : undefined

  if (source === "none") {
    return {
      body: {
        ok: true,
        sport,
        providerCoverage: "none",
        note: "no player season-stats feed exists for this sport at any configured provider",
        /** Still reported: the map is what game logs and injury resolution join through. */
        identityBackfill: identityReport,
        written: 0,
        durationMs: Date.now() - startedAt,
      },
      failed: false,
    }
  }

  /*
   * The backfill above may have consumed what was left. Starting a provider sync now is what
   * carries a request past the platform edge — so stop between the two units rather than
   * discovering it at 300s. Reported as its own state: neither a success nor a failure.
   */
  if (shouldStop?.()) {
    return {
      body: {
        ok: true,
        sport,
        deferredAfterIdentityBackfill: true,
        note: "budget spent on the identity backfill; stat sync not started",
        identityBackfill: identityReport,
        written: 0,
        durationMs: Date.now() - startedAt,
      },
      failed: false,
    }
  }

  try {
    if (source === "cfbd") {
      const cfbd = await syncCfbdPlayerStatsToDb({ season })
      const ok = cfbd.written > 0

      /*
       * Link the CFBD ids onto PlayerIdentityMap in the same tick that creates them.
       *
       * 🛑 THIS IS THE SCHEDULED CALLER, AND SKIPPING IT IS THE FAILURE THIS REPO KEEPS
       * REPEATING. `ingestCFBDStats` and the four devy intel feeds were each correct code
       * with nothing calling them, and each time the columns sat empty in production while
       * every surface reading them looked healthy. A bridge nobody runs is worse than no
       * bridge: `/core` would query AFProjectionSnapshot for college players, join on a
       * `cfbdId` that is null everywhere, and render an empty lineup that looks like "no
       * projections exist" rather than "nothing linked them".
       *
       * Here rather than on its own schedule because this is the moment new CFBD ids
       * appear — a separate cadence would always be one run behind the roster.
       *
       * ⚠ ITS FAILURE MUST NOT FAIL THE STAT IMPORT. The stat lines are already written and
       * are useful on their own; a bridge error is reported on the response and nowhere
       * else. It is also the first thing to raise P2022 if the `cfbdId` migration has not
       * been applied yet, which is a deploy-ordering problem and not a reason to lose the
       * stats.
       */
      let bridge: Awaited<ReturnType<typeof backfillCfbdIdsForNcaaf>> | null = null
      let bridgeError: string | null = null
      if (ok) {
        try {
          bridge = await backfillCfbdIdsForNcaaf({ season: String(cfbd.season) })
        } catch (e) {
          bridgeError = (e instanceof Error ? e.message : String(e)).slice(0, 160)
          console.warn(`[cron/import-stat-lines] NCAAF cfbdId bridge failed:`, bridgeError)
        }
      }

      return {
        body: {
          ok,
          sport,
          source: "cfbd",
          season: cfbd.season,
          fetched: cfbd.fetched,
          players: cfbd.players,
          written: cfbd.written,
          skippedNonFantasy: cfbd.skippedNonFantasy,
          errors: cfbd.errors,
          // Per-game lines written into player_game_stats (lib/stats/cfbdGameLogs.ts).
          gameLogs: cfbd.gameLogs ?? null,
          // Which weeks were asked of CFBD this run (lib/stats/cfbdWeekFetchPlan.ts): the call count.
          weekCalls: cfbd.weekCalls ?? null,
          cfbdIdBridge: bridgeError ? { error: bridgeError } : bridge,
          identityBackfill: identityReport,
          durationMs: Date.now() - startedAt,
        },
        failed: !ok,
      }
    }

    // The join key was already populated above, before the source check — see the note there.
    const result = await syncRollingInsightsPlayerStatsToDb({ sport, season })

    /*
     * `notModified` means a 304 survived the cache-busted retry: unchanged-or-not-yet-started, and
     * the prior-season bootstrap already had its turn. Writing nothing in that case is the correct
     * behaviour, not an outage, so it is excluded from the zero-rows failure.
     */
    const zeroRows = result.written === 0 && !result.notModified
    const badResolutionRate = result.unresolvedRate > UNRESOLVED_RATE_FAILURE_THRESHOLD
    const failed = zeroRows || badResolutionRate

    return {
      body: {
        ok: !failed,
        sport,
        source: "rolling_insights",
        seasonRequested: result.seasonRequested,
        seasonUsed: result.seasonUsed,
        /** True when the requested season had no data (pre-kickoff) and the
         *  prior season was ingested as the bootstrap base. Explicit, so the
         *  in-season transition is observable rather than inferred. */
        seasonFellBack: result.seasonFellBack,
        notModified: result.notModified || undefined,
        /** What the join key looked like going in — a stat sync that writes nothing because the
         *  map is still filling reads very differently from one whose provider went dark. */
        identityBackfill: identityReport,
        fetched: result.fetched,
        written: result.written,
        resolvedDirect: result.resolvedDirect,
        resolvedByName: result.resolvedByName,
        identityIdsBackfilled: result.backfilledIds,
        unresolved: result.unresolved,
        ambiguousRefused: result.ambiguous,
        unresolvedRate: Number(result.unresolvedRate.toFixed(4)),
        unresolvedRateThreshold: UNRESOLVED_RATE_FAILURE_THRESHOLD,
        failureReason: zeroRows
          ? "zero_rows_written"
          : badResolutionRate
            ? "unresolved_rate_above_threshold"
            : undefined,
        sampleUnresolved: result.sampleUnresolved.length ? result.sampleUnresolved : undefined,
        errors: result.errors.length ? result.errors.slice(0, 10) : undefined,
        durationMs: Date.now() - startedAt,
      },
      failed,
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`[cron/import-stat-lines] ${sport} failed:`, message)
    return {
      body: { ok: false, sport, error: message.slice(0, 240), durationMs: Date.now() - startedAt },
      failed: true,
    }
  }
}

async function handle(req: NextRequest) {
  const url = new URL(req.url)
  const explicit = url.searchParams.get("sport")
  const seasonParam = url.searchParams.get("season")
  const season = seasonParam && /^\d{4}$/.test(seasonParam) ? Number(seasonParam) : undefined
  const skipIdentityBackfill = url.searchParams.get("skipIdentityBackfill") === "1"

  const controller = new AbortController()
  const budget = createRunBudget(CRON_RUN_BUDGET_MS, Date.now, controller.signal)
  const results: SportOutcome[] = []
  const deferred: string[] = []
  const sports = resolveSports(explicit)

  /*
   * 🛑 THE 240s BUDGET BELOW DOES NOT BOUND `runOneSport`, AND THAT IS WHY THIS ROUTE 502'd.
   * Measured 2026-09-07 from the slow-tier dispatcher: `import-stat-lines ... FAIL HTTP 502
   * (300147ms)`, with this budget already in place. `exhausted()` gates ENTRY to a sport; once one
   * starts it runs as long as its provider calls take, so the last sport admitted at 239s can carry
   * the request past the 300s platform edge on its own.
   *
   * `respondBeforeEdge` bounds the RESPONSE instead. `results` and `deferred` are closure state, so
   * the overrun path reports exactly what finished — the in-flight sport and everything after it
   * come back as deferred rather than as a severed connection with nothing recorded.
   *
   * ⚠ The in-flight sport keeps running; nothing below it accepts a signal. What the guard's abort
   * does stop is the sweep: the budget reads as spent, so no further sport is started after the
   * response has gone (see the header on `respondBeforeEdge`).
   */
  const { overran } = await respondBeforeEdge(
    async (signal) => {
      // The guard's signal stops the sweep at its next sport once the response has gone.
      signal.addEventListener('abort', () => controller.abort(), { once: true })
      for (const sport of sports) {
        if (!explicit && budget.exhausted()) {
          deferred.push(sport)
          continue
        }
        results.push(
          // An explicit single-sport request is deliberate and unbounded; a scheduled sweep is
          // bounded from the inside, not merely gated at the door.
          await runOneSport(
            sport,
            season,
            skipIdentityBackfill,
            explicit ? undefined : () => budget.exhausted(),
          ),
        )
      }
    },
    () => undefined,
    CRON_HARD_RESPONSE_MS,
    'import-stat-lines',
  )

  if (overran) {
    /*
     * Anything with no outcome is deferred, NOT failed — including the sport that was mid-flight.
     * Calling it a failure would make a slow provider look like a broken importer, and the
     * freshness probe would then read a red job that is merely late.
     */
    const settled = new Set(results.map((r) => r.body.sport))
    for (const s of sports) if (!settled.has(s) && !deferred.includes(s)) deferred.push(s)
  }

  // Explicit single-sport callers keep the exact response shape they had before.
  if (explicit) {
    const only = results[0]
    /*
     * ⚠ `results[0]` can be absent now: the guard can fire before the single requested sport
     * finishes. The old `results[0]!` would have thrown on `.body` and turned a deferral into a
     * 500 — a worse lie than the 502, because a 500 names US as broken.
     */
    if (!only) {
      return NextResponse.json(
        { ok: false, sport: explicit, deferredForBudget: [explicit], timestamp: new Date().toISOString() },
        { status: 503 },
      )
    }
    return NextResponse.json({ ...only.body, timestamp: new Date().toISOString() }, {
      status: only.failed ? 500 : 200,
    })
  }

  const anyFailed = results.some((r) => r.failed)

  /*
   * 🛑 A RUN THAT SETTLED NOTHING IS NOT A SUCCESS, AND CALLING IT ONE IS HOW THIS HID.
   *
   * `ok: true` with `sports: []` is exactly what the worker returned every six hours for months:
   *   {"ok":true,"sports":[],"deferredForBudget":["NCAAB","SOCCER","NFL","NBA","NHL","MLB","NCAAF"]}
   * 200, green in every dashboard, zero work done — while `player_game_log_cache` sat at 7 rows
   * from 2026-06-24. Nothing was watching for the one shape that mattered, because the shape
   * looked like health.
   *
   * ⚠ THE TEST IS "SETTLED NOTHING WHILE THERE WAS SOMETHING TO DO", NOT "WROTE NO ROWS." A sweep
   * where every sport legitimately had nothing new is a real success and must stay green, or the
   * alarm becomes noise and gets ignored — which is the failure this replaces, wearing a
   * different hat.
   */
  const settledNothing = results.length === 0 && sports.length > 0
  if (settledNothing) {
    console.error(
      `[cron/import-stat-lines] settled 0 of ${sports.length} sports in ${budget.elapsedMs()}ms — ` +
        `deferred: ${deferred.join(',') || 'none'}. The budget was spent before any sport completed.`,
    )
  }

  return NextResponse.json(
    {
      ok: !anyFailed && !settledNothing,
      settledNothing: settledNothing || undefined,
      sportsAttempted: sports.length,
      sports: results.map((r) => r.body),
      deferredForBudget: deferred.length ? deferred : undefined,
      elapsedMs: budget.elapsedMs(),
      timestamp: new Date().toISOString(),
    },
    { status: anyFailed || settledNothing ? 500 : 200 },
  )
}

export async function GET(req: NextRequest) {
  if (!requireCronAuth(req, "CRON_SECRET")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  return handle(req)
}

export async function POST(req: NextRequest) {
  if (!requireCronAuth(req, "CRON_SECRET")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  return handle(req)
}
