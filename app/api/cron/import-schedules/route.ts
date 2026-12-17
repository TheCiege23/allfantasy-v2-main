/**
 * GET/POST /api/cron/import-schedules
 *
 * Schedule: daily at 07:00 UTC (see cron-schedule.json). It was weekly, Monday 03:00 UTC, which is mid Sunday
 * Night Football: that game's row was stored as in progress and stayed so for seven days.
 * Runs a full schedule sync for NFL (and optionally NCAAF) using Rolling
 * Insights (primary) then API-Sports (supplement).  Stores games into the
 * sportsGame table and gameSchedule table where applicable.
 *
 * Optional query params:
 *   sport   — "NFL" (default) or "NCAAF"
 *   season  — 4-digit year string (defaults to current season)
 *   source  — "rolling_insights" | "api_sports" | "all" (default: "all")
 *   tsdbSports — optional comma-separated sport scope, only with source=tsdb-only;
 *                omitted preserves the normal seven-sport sweep.
 *   rosters — "1" runs ONLY the TheSportsDB roster sweep and skips every other
 *             block. See the roster section below for why it is its own mode.
 *   riProfiles — "1" runs ONLY the Rolling Insights team + player profile sweep, for all seven
 *             sports. This is the pass that fills soccer badges and expands soccer to EPL /
 *             LALIGA / SERIEA, and the one that keeps PlayerIdentityMap's join key fed. Also its
 *             own mode, for the same budget reason as `rosters`.
 *   odds    — "1" runs ONLY the API-Sports betting-market sync into `game_odds`. Exclusive for
 *             the same reason as the two above, and for one more: it is the only block here on a
 *             HOURLY schedule, while the schedule blocks are weekly. Sharing a fire would
 *             either drag a weekly sweep along four times a day or hold odds back to weekly, and
 *             a weekly spread is worse than no spread. See `syncAPISportsGameOddsToDb` for why
 *             the run is bounded to a handful of calls.
 */

import type { NextRequest } from "next/server"
import { NextResponse } from "next/server"
import { requireCronAuth } from "@/app/api/cron/_auth"
import { createRunBudget, CRON_RUN_BUDGET_MS, rotateForFairness, respondBeforeEdge, CRON_HARD_RESPONSE_MS } from "@/lib/cron/runBudget"
import { selectRiProfileSports } from "@/lib/cron/riProfileSports"
import { resolveTsdbScheduleSports } from "@/lib/cron/tsdbScheduleSports"
import { withSyncJobRun } from "@/lib/production-health/syncJobRunTelemetry"
import { prisma } from "@/lib/prisma"
import { syncNFLScheduleToDb } from "@/lib/rolling-insights"
import {
  syncAPISportsGamesToDb,
  syncAPISportsGameOddsToDb,
  apiSportsOddsSportsFor,
  clearAPISportsDiagnostics,
  getAPISportsDiagnostics,
} from "@/lib/api-sports"
import {
  LEAGUES,
  ingestRosters,
  ingestSchedule,
  ingestTeams,
  type IngestSport,
} from "@/lib/sports-data/theSportsDbIngest"
import {
  syncRollingInsightsPlayersToDb,
  syncRollingInsightsTeamsToDb,
} from "@/lib/sports-data/rollingInsightsTeamsPlayers"

/**
 * NOTE: `requireCronAuth` resolves `preferredSecretEnv ?? LEAGUE_CRON_SECRET ?? CRON_SECRET`.
 * Vercel Cron presents `Authorization: Bearer $CRON_SECRET`, so a BARE call checks
 * LEAGUE_CRON_SECRET first and 401s whenever that variable is set to anything else — which is
 * what happened in production the moment #284 made these routes reachable again (404 -> 401,
 * measured 2026-07-20 00:01 UTC). Naming CRON_SECRET explicitly is what `keeper/session` and
 * `weather/refresh-cron` already do, and those are the crons that were returning 200.
 */
export const dynamic = "force-dynamic"

export const maxDuration = 300

/**
 * Heartbeat identity for the `?source=tsdb-only` schedule, read by PROBES in
 * scripts/cron-freshness-check.mjs. Must stay in step with that map -- renaming it here without
 * renaming it there makes the freshness monitor report CONFIG ("no rows for job_name") forever.
 */
const JOB_TSDB = "cron-import-schedules-tsdb"

/**
 * Heartbeat identity for the `?riProfiles=1` schedule, read by PROBES in
 * scripts/cron-freshness-check.mjs. Renaming it here without renaming it there makes the
 * freshness monitor report CONFIG ("no rows for job_name") forever.
 */
const JOB_RI_PROFILES = "cron-import-schedules-ri-profiles"

/**
 * Heartbeat identity for the `?odds=1` schedule, read by PROBES in
 * scripts/cron-freshness-check.mjs. Renaming it here without renaming it there makes the
 * freshness monitor report CONFIG ("no rows for job_name") forever.
 */
const JOB_ODDS = "cron-import-schedules-odds"

/**
 * What the most recent COMPLETED six-sport `?riProfiles=1` fire deferred for budget — read from its
 * own heartbeat, which already records `metadata.deferredSports`. The NCAAF half and an operator's
 * single-sport run are excluded by scope, so neither can reset the list. Best-effort: a failed read
 * means plain rotation, exactly the behaviour before this existed.
 */
async function readLastSixSportDeferral(): Promise<string[]> {
  try {
    const last = await prisma.syncJobRun.findFirst({
      where: { jobName: JOB_RI_PROFILES, completedAt: { not: null }, jobScope: { contains: "," } },
      orderBy: { startedAt: "desc" },
      select: { metadata: true },
    })
    const deferred = (last?.metadata as { deferredSports?: unknown } | null)?.deferredSports
    return Array.isArray(deferred) ? deferred.filter((s): s is string => typeof s === "string") : []
  } catch {
    return []
  }
}

/** Every league the TheSportsDB ingest covers. */
const TSDB_SPORTS: IngestSport[] = ['NFL', 'NCAAF', 'MLB', 'NBA', 'NHL', 'NCAAB', 'SOCCER']

/**
 * Sports whose team + player profiles come from Rolling Insights under `?riProfiles=1`.
 *
 * All seven: `team_info` and `player_info` are the two endpoints the vendor's support matrix
 * marks `true` for every sport, college and soccer included. That is precisely why this pass —
 * and not the TheSportsDB one — is what makes the non-NFL sports whole.
 */
const RI_PROFILE_SPORTS: IngestSport[] = TSDB_SPORTS

/**
 * Leagues whose teams come back from ONE `search_all_teams` call.
 *
 * NCAAF is deliberately absent: it cannot be listed by name at all, so its 231
 * teams need 231 individual lookups — about four minutes, which alone would eat
 * this route's 300s budget.
 */
const TSDB_FAST_TEAM_SPORTS: IngestSport[] = ['NFL', 'MLB', 'NBA', 'NHL', 'NCAAB', 'SOCCER']

/**
 * Teams whose rosters one fire will sweep, per league.
 *
 * The four leagues with real rosters carry 30-32 teams each, so 40 finishes a
 * league outright in the normal case and the cap only bites if the provider slows
 * down. `ingestRosters` orders stale-first, so whatever a bounded run does not
 * reach leads the next one.
 */
const ROSTER_TEAMS_PER_RUN = 40

function resolveSport(param: string | null): "NFL" | "NCAAF" {
  if (param?.toUpperCase() === "NCAAF") return "NCAAF"
  return "NFL"
}

/**
 * `?sport=all` runs BOTH sports in one fire, which is what lets a single weekly cron entry
 * replace the two that used to exist (`import-schedules` for NFL and `import-schedules?sport=NCAAF`
 * an hour later). Anything else keeps the previous single-sport behaviour exactly.
 *
 * Order matters: NFL first, so if the 300s budget runs out it is the college sweep that is cut
 * short — the same priority the two separate entries expressed by running NFL an hour earlier.
 */
function resolveSports(param: string | null): Array<"NFL" | "NCAAF"> {
  if (param?.toLowerCase() === "all") return ["NFL", "NCAAF"]
  return [resolveSport(param)]
}

async function handle(req: NextRequest, signal?: AbortSignal) {
  const url = new URL(req.url)
  const sports = resolveSports(url.searchParams.get("sport"))
  const sport = sports[0]
  const season = url.searchParams.get("season") ?? undefined
  const source = (url.searchParams.get("source") ?? "all").toLowerCase()
  const tsdbScope = url.searchParams.get("tsdbSports")
  let tsdbSports: IngestSport[]
  try {
    if (tsdbScope !== null && source !== "tsdb-only") throw new Error("exclusive_scope_required")
    tsdbSports = resolveTsdbScheduleSports(tsdbScope, TSDB_SPORTS)
  } catch {
    return NextResponse.json({ error: "tsdbSports requires source=tsdb-only and a comma-separated list of supported sports." }, { status: 400 })
  }
  const rostersOnly = url.searchParams.get("rosters") === "1"
  /** Exclusive mode, like `?rosters=1` — see the block that reads it for why it gets its own fire. */
  const rosterScope = url.searchParams.get("rosterSports")
  let selectedRosterSports: IngestSport[]
  try {
    if (rosterScope !== null && (!rostersOnly || url.searchParams.get("riProfiles") === "1" || url.searchParams.get("odds") === "1" || source !== "all" || tsdbScope !== null)) throw new Error("exclusive_scope_required")
    selectedRosterSports = resolveTsdbScheduleSports(rosterScope, TSDB_SPORTS.filter((s) => LEAGUES[s].hasPlayers))
  } catch {
    return NextResponse.json({ error: "rosterSports requires rosters=1 and supported roster sports." }, { status: 400 })
  }
  const riProfilesOnly = url.searchParams.get("riProfiles") === "1"
  /** Exclusive mode — see the header. Runs 6-hourly while the schedule blocks run weekly. */
  const oddsOnly = url.searchParams.get("odds") === "1"
  /**
   * The schedule/teams blocks run only in the DEFAULT mode. `?rosters=1`, `?riProfiles=1` and
   * `?odds=1` are exclusive because each is a per-team, per-league or per-game sweep that needs
   * the whole budget — this route has already returned a 300s edge 502 once by doing too much in
   * one fire.
   *
   * ⚠ `odds` MUST be in this list, not expressed as a `source=` value. `source=tsdb-only` works
   * because the TheSportsDB block gates on `tsdb !== '0'` rather than on `source`, so an
   * unrecognised source still runs it. A hypothetical `source=odds` would therefore have dragged
   * the whole TheSportsDB sweep along on every 6-hourly odds fire.
   */
  const runScheduleBlocks = !rostersOnly && !riProfilesOnly && !oddsOnly

  const startedAt = Date.now()
  const budget = createRunBudget(CRON_RUN_BUDGET_MS, Date.now, signal)
  const results: Record<string, unknown> = {}
  const diagnostics: Record<string, unknown> = {}

  try {
    if (runScheduleBlocks && (source === "all" || source === "rolling_insights") && sports.includes("NFL")) {
      try {
        const riCount = await syncNFLScheduleToDb({ season })
        results.rolling_insights = { synced: riCount, sport: "NFL" }
      } catch (err) {
        results.rolling_insights = { error: String(err).slice(0, 120), sport: "NFL" }
      }
    }

    if (runScheduleBlocks && (source === "all" || source === "api_sports")) {
      // Per-sport isolation: a provider failure on one sport must not abandon the other, which is
      // a behaviour the two separate cron entries got for free by being separate fires.
      for (const s of sports) {
        clearAPISportsDiagnostics()
        try {
          const asCount = await syncAPISportsGamesToDb({ season, sport: s })
          results[`api_sports_${s}`] = { synced: asCount, sport: s }
        } catch (err) {
          results[`api_sports_${s}`] = { error: String(err).slice(0, 120), sport: s }
        }
        diagnostics[`api_sports_${s}`] = getAPISportsDiagnostics()
      }
    }

    /*
     * API-SPORTS BETTING MARKETS — `?odds=1`, every hour.
     *
     * Writes `game_odds`, which nothing else in the repo fills; there is no other odds provider
     * and no other writer. The read side is lib/odds/gameOddsReads.ts, which never calls a
     * provider, so this cron is the ONLY thing keeping that table alive. Root CLAUDE.md's
     * `ingestCFBDStats` case is the reason it shipped in the same change as the read.
     *
     * Cheap by construction: `syncAPISportsGameOddsToDb` drives off SportsGame rows we already
     * store and fetches one game at a time within a bounded window, skipping any whose line is still
     * recent (lib/odds/oddsRefreshPolicy.ts): the account allows about 100 requests a day. Per-sport isolation matches the games block above.
     *
     * College too, by default. With no `?sport=` the odds mode covers NFL then NCAAF; the
     * schedules default stays NFL-only. Before 2026-11-22 the hourly entry passed no sport, so it
     * synced NFL only and every college game on the Today strip read "Odds unavailable" while
     * API-Sports was already supplying those games (5,508 NCAAF 2026 rows, source api_sports).
     * Defaulting here instead of rewriting the cron path keeps `scripts/cron-freshness-check.mjs`,
     * which is keyed on the exact path `?odds=1`, pointed at the right job. NCAAF's own window
     * and cap are in API_SPORTS_ODDS_WINDOW.
     */
    if (oddsOnly) {
      const oddsSports = apiSportsOddsSportsFor(url.searchParams.get("sport"))
      await withSyncJobRun(
        { jobName: JOB_ODDS, jobScope: oddsSports.join(","), trigger: "cron" },
        async () => {
          const odds: Record<string, unknown> = {}
          for (const s of oddsSports) {
            if (budget.exhausted()) {
              odds[s] = { deferred: true }
              continue
            }
            try {
              const summary = await syncAPISportsGameOddsToDb({ season, sport: s })
              odds[s] = summary
              /*
               * Surfaced deliberately rather than logged and forgotten. The vendor's market names
               * are unverified (their docs sit behind a bot check and there is no committed
               * contract), so an empty `unrecognizedBets` is the signal the guesses still hold —
               * and a non-empty one is the only warning that a rename has started quietly
               * emptying the market columns. See lib/odds/normalizeApiSportsOdds.ts.
               */
              if (summary.unrecognizedBets.length > 0) {
                console.warn(
                  `[import-schedules] ${s} odds returned unrecognized bet names: ` +
                    summary.unrecognizedBets.join(", "),
                )
              }
            } catch (err) {
              odds[s] = { error: String(err).slice(0, 120), sport: s }
            }
          }
          results.api_sports_odds = odds
          return odds
        },
        /*
         * The heartbeat recorded 0 rows on every run (160 in the 7 days to 2026-12-12) while game_odds was
         * being written (126 NFL rows in two days): no outcome was passed, so the counts were never set.
         * Odds stay an input signal only; this changes what the run row says, nothing else.
         */
        (odds) => {
          const sums = Object.values(odds).filter(
            (v): v is { sport?: string; gamesFetched: number; rowsUpserted: number; endpointFailures: number; gamesWaiting?: number } =>
              typeof v === "object" && v !== null && "rowsUpserted" in v,
          )
          const failed = Object.entries(odds).filter(([, v]) => typeof v === "object" && v !== null && "error" in v)
          return {
            rowsRead: sums.reduce((n, v) => n + (Number(v.gamesFetched) || 0), 0),
            rowsWritten: sums.reduce((n, v) => n + (Number(v.rowsUpserted) || 0), 0),
            errors: failed.map(([sport, v]) => `${sport}: ${String((v as { error: unknown }).error)}`),
            warnings: sums.flatMap((v) => [
              ...(Number(v.endpointFailures) > 0 ? [`${v.sport ?? "odds"}: ${v.endpointFailures} endpoint failures`] : []),
              ...(Number(v.gamesWaiting) > 0 ? [`${v.sport ?? "odds"}: ${v.gamesWaiting} games wait for the provider's next daily allowance`] : []),
            ]),
            ...(failed.length > 0 && sums.length > 0 ? { status: "partial" as const } : {}),
          }
        },
      )
    }

    /*
     * TheSportsDB slice.
     *
     * Folded into this existing cron rather than given its own route — the repo
     * sits at Vercel's hard 2048-route ceiling, and a schedule sync already has a
     * home here.
     *
     * ⚠ BOUNDED ON PURPOSE. maxDuration is 300s and a full sweep takes about ten
     * minutes, most of it NCAAF, whose 231 teams have to be looked up one at a
     * time because the provider cannot list them by name. So this runs SCHEDULES
     * only — seven calls, roughly thirty seconds — and teams only for the leagues
     * that list in one request. NCAAF teams stay with the manual script until
     * they have a job that can take the time.
     *
     * `?tsdb=0` opts out; anything else runs it.
     *
     * CADENCE. The weekly Monday entries above run the Rolling Insights and
     * API-Sports sync and pick this up alongside them. A separate vercel.json
     * entry runs `?source=tsdb-only` every six hours: "tsdb-only" matches neither
     * "all" nor "rolling_insights" nor "api_sports", so both of those blocks skip
     * and only this one executes. Six hours is what freshnessPolicy sets for
     * current_schedule — kickoff times flex and lineup locks are computed from
     * them, so weekly would be far too stale.
     */
    /*
     * ⚠ THE COMMENT ABOVE SAYS "roughly thirty seconds". IT IS NOT. Measured 2026-08-23, this
     * route returned HTTP 502 at ~300,200ms on the `?source=tsdb-only` schedule — the platform
     * edge severs the connection at 300s and answers 502 itself, so neither maxDuration nor a
     * client timeout buys more room. Seven schedule calls plus six team sweeps grew past the
     * estimate and nobody re-measured.
     *
     * Budget checked BETWEEN sports, and the list rotated: with a fixed order, whichever sport
     * falls past the cut would be skipped on EVERY run rather than just this one. Rotation by the
     * six-hour cadence, not the default day, because this fires four times daily and a daily
     * rotation would give the same sport the lead on all four.
     */
    if (runScheduleBlocks && url.searchParams.get('tsdb') !== '0') {
      /*
       * Heartbeat for the `?source=tsdb-only` schedule, which is the only cron that reaches this
       * block on its own six-hourly cadence.
       *
       * ⚠ NOT A TABLE PROBE. `ingestSchedule` upserts `sportsGame` — NOT `fantasy_schedule_games`,
       * which has never held a row and is the table the old NO_PROBE note pointed at. But
       * `sportsGame` is written by `import-scores` every two minutes, so a table probe here would
       * be satisfied by that job and report this one healthy while it wrote nothing. Same
       * shared-probe false green as `?sport=all` already carries a caveat about.
       *
       * ⚠ THE WEEKLY `?sport=all` FIRE ALSO REACHES THIS BLOCK and so also refreshes this
       * heartbeat. That is acceptable rather than ideal: the allowance for `10 STAR/6 * * *` is
       * 6h x 3 = 18h, which is far shorter than a week, so a weekly run cannot hold the probe
       * green if the six-hourly schedule stops. A mode-scoped wrap would be tighter, but it would
       * also record nothing on the weekly path and make THAT fire invisible.
       */
      const runTsdb = async () => {
        const tsdb: Record<string, unknown> = {}
        const deferred: string[] = []
        let gamesWritten = 0
        let failedSports = 0
        for (const s of rotateForFairness(tsdbSports, 6 * 60 * 60 * 1000)) {
        if (budget.exhausted()) {
          deferred.push(s)
          continue
        }
        try {
          /*
           * Hand the sport whatever wall-clock is left, minus headroom for the teams call below and
           * for serialising the response. Without this the sport runs unbounded and a single large
           * population (MLB 2,303 events, NCAAF 866) walks the handler into the 300s edge 502.
           */
          const sportBudgetMs = Math.max(0, budget.remainingMs() - 20_000)
          const sched = await ingestSchedule(s, { budgetMs: sportBudgetMs })
          const entry: Record<string, unknown> = { season: sched.season, games: sched.written }
          gamesWritten += sched.written
          // A partial sweep is progress, not failure — but it has to SAY so, or a sport that never
          // finishes looks identical to one that had nothing to write.
          if (sched.deferred > 0) entry.deferredEvents = sched.deferred
          // Only the leagues whose teams come back in a single call. NCAAF is
          // excluded by TSDB_FAST_TEAM_SPORTS, not by accident.
          //
          // Re-checked before the SECOND call: the schedule fetch above may have consumed what
          // was left, and a teams sweep started at 239s is exactly how this route hits the edge.
          if (TSDB_FAST_TEAM_SPORTS.includes(s) && !budget.exhausted()) {
            const teams = await ingestTeams(s, { season: sched.season })
            entry.teams = teams.written
          }
          tsdb[s] = entry
        } catch (err) {
          tsdb[s] = { error: String(err).slice(0, 120) }
          failedSports += 1
        }
      }
        if (deferred.length) tsdb.deferredSports = deferred
        return { tsdb, gamesWritten, failedSports, deferredCount: deferred.length }
      }

      const tsdbRun = await withSyncJobRun(
        { jobName: JOB_TSDB, trigger: 'cron', ...(tsdbScope === null ? {} : { jobScope: tsdbSports.join(',') }) },
        runTsdb,
        (r) => ({
          rowsWritten: r.gamesWritten,
          rowsSkipped: r.deferredCount,
          /*
           * PARTIAL when a sport threw or was deferred for budget. Both are real outcomes this
           * route already reports in its body — a sport deferred every run is starved, and the
           * telemetry should not call that a clean success.
           */
          status: r.failedSports > 0 || r.deferredCount > 0 ? ('partial' as const) : ('success' as const),
        }),
      )
      results.thesportsdb = tsdbRun.tsdb
    }

    /*
     * TheSportsDB ROSTERS.
     *
     * ⚠ THIS EXISTED AND NOTHING RAN IT. `ingestRosters` had zero scheduled callers:
     * this route imported `ingestSchedule` and `ingestTeams` individually,
     * `import-season-stats` imports only `ingestPlayerStats`, and the only path that
     * reaches rosters is `ingestSport`, called from scripts/ingest-thesportsdb.ts by
     * hand. Measured on production 2026-08-27, SportsPlayer's TheSportsDB rows were
     * last written 2026-08-16 — eleven days, exactly the gap since someone last ran
     * the script. Schedules, teams and season stats were all same-day fresh.
     *
     * ITS OWN MODE, NOT AN EXTRA STEP IN THE BLOCK ABOVE. That block already returned
     * HTTP 502 at ~300,200ms once (see the warning above it); rosters are one call per
     * TEAM, so folding them in would push the same fire further past the edge. `?rosters=1`
     * gets the whole 240s budget to itself on its own schedule.
     *
     * NOT A NEW ROUTE, deliberately — the repo sits at Vercel's 2048-route ceiling and a
     * TheSportsDB ingest already has a home here.
     *
     * ONLY THE LEAGUES THAT HAVE ROSTERS. NCAAF and NCAAB are `hasPlayers: false`: the
     * provider returns head coaches and the odd alumnus filed under his alma mater, not a
     * current roster. Sweeping them would spend the budget to write nothing. Devy stays
     * with CFBD.
     */
    if (rostersOnly) {
      const rosters: Record<string, unknown> = {}
      const deferred: string[] = []
      const rosterSports = selectedRosterSports

      /*
       * ⚠ A HEARTBEAT, BECAUSE A TABLE PROBE ON THIS JOB WOULD BE A FALSE GREEN.
       *
       * This writes `sports_players` — the same `last_updated` that `import-players`
       * probes, and that job runs far more often. A freshness probe pointed at this
       * column would therefore report THIS cron healthy on the strength of a different
       * one entirely, which is exactly the false green that hid the dead fast tier for
       * six days. `scripts/cron-freshness-check.mjs` says so in its NO_PROBE entry for
       * `?rosters=1` and names this fix.
       *
       * Wrapped around the whole sweep rather than per sport: one fire is one run, and a
       * per-sport wrap would record five runs per night and make the cadence unreadable.
       * A rotation that defers a sport still proves the job WOKE UP, which is what a
       * heartbeat is for — deferral is the budget working, not a failure.
       */
      await withSyncJobRun(
        { jobName: "cron-import-schedules-rosters", jobScope: rosterSports.join(","), trigger: "cron" },
        async () => {
          await runRosterSweep()
          return rosters
        },
        (acc) => ({
          rowsWritten: Object.values(acc).reduce<number>(
            (n, v) =>
              n + (v && typeof v === "object" && typeof (v as { players?: unknown }).players === "number"
                ? ((v as { players: number }).players)
                : 0),
            0,
          ),
          errors: Object.entries(acc)
            .filter(([, v]) => v && typeof v === "object" && "error" in (v as object))
            .map(([sport, v]) => `${sport}: ${String((v as { error: unknown }).error)}`),
          metadata: { deferredSports: deferred },
        }),
      )

      async function runRosterSweep() {
      // Rotated on the cron's own daily period, so a league that falls past the cut is not
      // the same league every single run — the starvation this repo already hit once.
      for (const s of rotateForFairness(rosterSports, 24 * 60 * 60 * 1000)) {
        if (budget.exhausted()) {
          deferred.push(s)
          continue
        }
        try {
          const r = await ingestRosters(s, {
            maxTeams: ROSTER_TEAMS_PER_RUN,
            // Headroom for serialising the response, same shape as the schedule block.
            budgetMs: Math.max(0, budget.remainingMs() - 15_000),
          })
          const entry: Record<string, unknown> = { teams: r.teams, players: r.players }
          if (r.skippedNoPlayers > 0) entry.skippedNoPlayers = r.skippedNoPlayers
          if (r.coachesDropped > 0) entry.coachesDropped = r.coachesDropped
          if (r.deferredTeams > 0) entry.deferredTeams = r.deferredTeams
          rosters[s] = entry
        } catch (err) {
          rosters[s] = { error: String(err).slice(0, 120) }
        }
      }
      }

      if (deferred.length) rosters.deferredSports = deferred
      results.thesportsdb_rosters = rosters
    }

    /*
     * ROLLING INSIGHTS TEAM + PLAYER PROFILES — `?riProfiles=1`.
     *
     * ⚠ THIS IS WHAT MAKES SOCCER A THREE-LEAGUE PRODUCT AND FILLS ITS BADGES. Measured on
     * production 2026-08-27, SOCCER had 968 team rows and 40 logos (4%): the 900 `clearsports`
     * rows and 28 `rolling_insights` rows carried no badge, and the only 20 that did came from
     * TheSportsDB — whose `LEAGUES.SOCCER` is pinned to league 4328, the English Premier League,
     * because 4328 is the ONE soccer league id committed in `contracts/thesportsdb/`. La Liga and
     * Serie A ids are not in that contract and CLAUDE.md forbids probing to find them.
     *
     * Rolling Insights addresses soccer by LEAGUE CODE (EPL / LALIGA / SERIEA), all three named in
     * its committed contract, and its `team-info` payload carries the badge. So this pass expands
     * soccer to three leagues and fills the logos without inventing an identifier.
     *
     * It is also the pass that keeps `PlayerIdentityMap` fed: the identity backfill copies
     * `SportsPlayer.externalId` from exactly these `source: 'rolling_insights'` rows.
     *
     * ITS OWN MODE for the same reason `?rosters=1` is: this route has already hit the 300s edge
     * 502 once, and profiles are up to three calls per sport.
     */
    if (riProfilesOnly) {
      const profiles: Record<string, unknown> = {}
      const deferred: string[] = []

      /*
       * `?sport=` narrows this pass to one league, and it is not a convenience.
       *
       * NCAAF alone returns 68,517 players and 265 teams — measured, it consumes the entire 240s
       * budget on its own and defers every sport behind it. With rotation on a 24h period, the
       * deferred five would then wait a full day for their turn. An operator needs to be able to
       * say "just soccer" and get it now.
       *
       * `resolveSports` above only knows NFL/NCAAF (it drives the schedule blocks), so this reads
       * the raw param against the profile list instead of reusing it.
       */
      /*
       * ⚠ NCAAF RUNS ON ITS OWN FIRE. It is more players than the other six together, and whenever
       * the rotation reached it every sport behind it was deferred — MLB went a week between
       * refreshes. The one cron entry now fires at 03:10 and 09:10 UTC; the fire's hour picks the
       * half. See lib/cron/riProfileSports.ts for the measurements.
       */
      const profileSports = selectRiProfileSports({
        allSports: RI_PROFILE_SPORTS,
        explicitSport: url.searchParams.get("sport"),
        deferredLastRun: await readLastSixSportDeferral(),
      })

      /*
       * ⚠ A HEARTBEAT, FOR EXACTLY THE REASON `?rosters=1` ABOVE HAS ONE.
       *
       * `syncRollingInsightsTeamsToDb`/`PlayersToDb` write `sportsTeam` and `sports_players` —
       * the same `last_updated` that `import-players` probes and that `?rosters=1` also writes.
       * Both run more often than this six-hourly pass, so a table probe here would be satisfied
       * by whichever of them wrote last and would report THIS cron healthy on another job's
       * work. `scripts/cron-freshness-check.mjs` named this fix in its NO_PROBE entry.
       *
       * Wrapped around the whole sweep rather than per sport: one fire is one run, and a
       * per-sport wrap would record up to six runs per fire and make the cadence unreadable. A
       * rotation that defers a sport still proves the job WOKE UP, which is all a heartbeat
       * claims — deferral is the budget working, not a failure.
       */
      await withSyncJobRun(
        { jobName: JOB_RI_PROFILES, jobScope: profileSports.join(","), trigger: "cron" },
        async () => {
          for (const s of profileSports) {
            if (budget.exhausted()) {
              deferred.push(s)
              continue
            }
            try {
              /*
               * 🛑 THE `exhausted()` CHECKS BELOW AND ABOVE WERE NOT ENOUGH, AND THIS ROUTE 502'd
               * PROVING IT. Measured from the slow-tier dispatcher log, 2026-09-06 09:20:37Z:
               *
               *     /api/cron/import-schedules?riProfiles=1 ... FAIL HTTP 502 (300049ms)
               *
               * A budget checked BEFORE a call cannot bound the call. With a second left the test
               * passes, and each sweep then loops once per league at 30s (teams) or 45s (players)
               * with no ceiling of its own — soccer is several leagues, so one sport is several
               * minutes. `runBudget` says it bounds the NUMBER of units, not the duration of one;
               * this is that case, and the edge answers 502 at 300s regardless of maxDuration.
               *
               * Passing the deadline down clamps each request to the time actually left, so the
               * budget becomes a real ceiling instead of a starting gun.
               */
              const deadlineAt = Date.now() + budget.remainingMs()
              const teams = await syncRollingInsightsTeamsToDb({ sport: s, deadlineAt })
              // Re-checked before the second, much larger call — a player sweep started at 239s is
              // exactly how this route reached the edge before.
              const players = budget.exhausted()
                ? null
                : await syncRollingInsightsPlayersToDb({
                    sport: s,
                    deadlineAt: Date.now() + budget.remainingMs(),
                  })

              const entry: Record<string, unknown> = {
                teams: teams.written,
                teamsWithLogo: teams.withLogo,
                players: players?.written ?? 0,
                playersWithImage: players?.withImage ?? 0,
              }
              // Soccer's per-league split is the whole point of this pass; showing only a total would
              // hide two leagues returning nothing behind one league returning plenty.
              if (s === 'SOCCER') {
                entry.byLeague = { teams: teams.byLeague, players: players?.byLeague }
              }
              if (players == null) entry.playersDeferredForBudget = true
              /*
               * Surfaced per sport, because a league dropped for time and a league the vendor had
               * nothing for are different facts and the response is the only place they separate.
               */
              const deferredLeagues = [...teams.deferredLeagues, ...(players?.deferredLeagues ?? [])]
              if (deferredLeagues.length) entry.deferredLeagues = deferredLeagues
              if (teams.notModified || players?.notModified) entry.notModified = true
              const errs = [...teams.errors, ...(players?.errors ?? [])]
              if (errs.length) entry.errors = errs.slice(0, 5)
              profiles[s] = entry
            } catch (err) {
              profiles[s] = { error: String(err).slice(0, 120) }
            }
          }
          if (deferred.length) profiles.deferredSports = deferred
          return profiles
        },
        (acc) => ({
          rowsWritten: Object.entries(acc)
            .filter(([k]) => k !== "deferredSports")
            .reduce<number>((n, [, v]) => {
              if (!v || typeof v !== "object") return n
              const e = v as { teams?: unknown; players?: unknown }
              return (
                n +
                (typeof e.teams === "number" ? e.teams : 0) +
                (typeof e.players === "number" ? e.players : 0)
              )
            }, 0),
          rowsSkipped: deferred.length,
          errors: Object.entries(acc)
            .filter(([, v]) => v && typeof v === "object" && "error" in (v as object))
            .map(([sport, v]) => `${sport}: ${String((v as { error: unknown }).error)}`),
          /*
           * ⚠ PARTIAL WHEN A SPORT WAS DEFERRED, the same rule the schedules block above applies.
           * This read `success` on 2026-09-25 with six of seven sports deferred, which is how a week
           * of MLB starvation stayed invisible. The heartbeat still proves the job woke up.
           */
          ...(deferred.length > 0 ? { status: "partial" as const } : {}),
          metadata: { deferredSports: deferred },
        }),
      )
      results.rolling_insights_profiles = profiles
    }

    const totalSynced = Object.values(results)
      .map((r) => (typeof (r as Record<string, unknown>).synced === "number" ? Number((r as Record<string, unknown>).synced) : 0))
      .reduce((a, b) => a + b, 0)

    return NextResponse.json({
      ok: true,
      sport,
      season: season ?? "current",
      source,
      totalSynced,
      results,
      diagnostics,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error("[cron/import-schedules] failed:", message)
    return NextResponse.json(
      { ok: false, sport, error: message.slice(0, 240), durationMs: Date.now() - startedAt },
      { status: 500 }
    )
  }
}

/**
 * 🛑 THE 240s BUDGET GATES ENTRY TO A SPORT AND NEVER BOUNDS THE SPORT ITSELF.
 * Measured 2026-09-07 from the slow-tier dispatcher, with that budget already in place:
 * `/api/cron/import-schedules?sport=all ... FAIL HTTP 502 (300043ms)`. The `?riProfiles=1` mode of
 * this same route died the same way a day earlier, which is what `remainingFor` was written for —
 * but that only helps a call that ACCEPTS a deadline, and the schedule/roster passes here do not.
 *
 * Bounding the RESPONSE here rather than inside `handle`: this handler nests sport loops inside
 * provider passes, and the budget is already consulted at three different depths. Adding a fourth
 * check would not fix the case that actually bites — one pass, already started, running long.
 *
 * ⚠ WHY THIS DOES NOT LOSE TELEMETRY. Each pass wraps itself in `withSyncJobRun` (JOB_TSDB, the
 * roster pass, JOB_RI_PROFILES), so anything finished before the deadline has already recorded its
 * own run. Only the in-flight pass is unrecorded, which is correct — it did not finish — and its
 * `running` row is what `/api/cron/reap-sync-runs` exists to sweep.
 *
 * ⚠ 200, NOT 5xx. A deferral is designed behaviour for a budgeted job, matching the
 * `deferredForBudget` convention already used by `import-stat-lines`.
 */
async function handleBoundedByEdge(req: NextRequest) {
  const startedAt = Date.now()
  const { result, overran } = await respondBeforeEdge<NextResponse | null>(
    (signal) => handle(req, signal),
    () => null,
    CRON_HARD_RESPONSE_MS,
    'import-schedules',
  )
  if (!overran && result) return result

  return NextResponse.json(
    {
      ok: true,
      deferredForBudget: true,
      note: 'stopped at the response deadline; completed passes recorded their own runs and the next fire continues',
      elapsedMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    },
    { status: 200 },
  )
}

export async function GET(req: NextRequest) {
  if (!requireCronAuth(req, 'CRON_SECRET')) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  return handleBoundedByEdge(req)
}

export async function POST(req: NextRequest) {
  if (!requireCronAuth(req, 'CRON_SECRET')) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  return handleBoundedByEdge(req)
}
