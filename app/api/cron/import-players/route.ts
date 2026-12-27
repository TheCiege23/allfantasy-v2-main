/**
 * GET/POST /api/cron/import-players
 *
 * Vercel Cron schedule: every 6 hours (see vercel.json).
 * Calls runSportsDataImporter to build/refresh SportsPlayerRecord rows with
 * enriched stats, projections, ADP, injury status, and news for all supported sports.
 *
 * Optional query params:
 *   sport  — comma-separated sport codes to limit scope (e.g. "NFL,NBA")
 *   dryRun — "true" to skip DB writes (returns projected row count only)
 */

import type { NextRequest } from "next/server"
import { NextResponse } from "next/server"
import { requireCronAuth } from "@/app/api/cron/_auth"
import { prisma } from "@/lib/prisma"
import { toPrismaJsonInput } from "@/lib/prisma-json"
import { runSportsDataImporter } from "@/lib/workers/sports-data-importer"
import { createRunBudget, CRON_RUN_BUDGET_MS, respondBeforeEdge, CRON_HARD_RESPONSE_MS } from "@/lib/cron/runBudget"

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
 * Time held back from the import for the maintenance phases that follow it.
 *
 * 60s, and the number is a floor rather than an estimate: every one of those phases is bounded
 * by COUNT and resumes where it stopped, so a short slice does less work rather than incorrect
 * work. What it must not be is zero, which is what they were getting on every run where the
 * import used its full 240s.
 *
 * ⚠ IT DOES NOT GUARANTEE EVERY PHASE RUNS, AND IS NOT MEANT TO. `devyIntelSources` alone
 * refuses to start without ~150s of runway, which is why `?intel=1` exists as its own tick with
 * the whole window. This reserve is what lets the CHEAP phases — identity, sleeperRows,
 * canonicalBirthdays, espnIdentities — stop being collateral damage.
 *
 * ⚠ psychProfiles WAS on that list and did not survive measurement: it moved to the `?intel=1`
 * tick. The reserve fed the phases ahead of it and it was still starved — see the rotation block
 * inside `if (intelOnly)` for the numbers.
 */
const TAIL_PHASE_RESERVE_MS = 60_000

/**
 * Least runway the Sleeper trade-fact rotation needs before it may START on the `?intel=1` tick, and so the
 * runway the ESPN college basketball pass must leave above it.
 *
 * ⚠ NOT MEASURED — a guard sized from the shape of the work. The rotation (trade-history backfill, then ONE
 * batched Sleeper trade ingest for the picked leagues) is bounded by count, not time. What must not happen is
 * entering it with seconds left and carrying the request into the 270s response deadline. Until 2026-11-19
 * this was PSYCH_MIN_RUNWAY_MS and guarded the personality-profile rotation, whose prelude this rotation is
 * (re-score build item 10).
 */
const TRADE_FACT_MIN_RUNWAY_MS = 90_000

/**
 * The ESPN college basketball pass on the `?intel=1` tick: at most this long, and not at all with
 * less than the minimum (one roster plus its headshot checks). NOT MEASURED in production yet —
 * sized from the probe (each request well under a second, ~15-20 HEADs a school). Tune from the
 * `cron-espn-ncaab-rosters` heartbeat's `durationMs` and `rosters.schoolsFetched`.
 */
const ESPN_NCAAB_MAX_MS = 45_000
const ESPN_NCAAB_MIN_MS = 15_000

/**
 * The ESPN pro-league headshot pass (NBA, NHL, MLB — contracts/espn GAPS E-08) on the same tick: up to six
 * team rosters per sport, rotating, so each league comes round in about five ticks. Sized from the
 * 2026-11-27 probe (one request per team, well under a second); tune from `cron-espn-pro-headshots`.
 */
const ESPN_PRO_MAX_MS = 30_000
const ESPN_PRO_MIN_MS = 10_000
/** One sport's pass from the pro draft to a manager's roster. Stored rows only, and almost always nothing to do. */
const GRADUATION_MAX_MS = 20_000
const NBA_GRADUATION_MIN_MS = 4_000
/** College basketball recruiting (CBBD). One call in a normal week; a season's first links pass takes about ten ticks. */
const CBBD_RECRUITING_MAX_MS = 30_000
const CBBD_RECRUITING_MIN_MS = 8_000

/** The college defender headshot pass: one HEAD per player without a photo, 800 identities a tick. */
const ESPN_DEFENDER_MAX_MS = 40_000
const ESPN_DEFENDER_MIN_MS = 10_000

async function handle(req: NextRequest, signal?: AbortSignal) {
  const url = new URL(req.url)
  const sportParam = url.searchParams.get("sport")
  const dryRun = url.searchParams.get("dryRun") === "true"
  const seedPageSizeParam = Number(url.searchParams.get("seedPageSize"))
  /*
   * `?intel=1` — run ONLY the four CFBD intel feeds, with the whole budget.
   *
   * 🛑 WHY THIS MODE HAS TO EXIST. The intel phase sits behind
   * `runSportsDataImporter` plus the devy pool and stats phases, and it refuses
   * to start with less than MIN_RUNWAY_MS (150s) left of a 240s budget — a
   * deliberate guard, because its slowest feed measured 137s and a phase killed
   * mid-write is worse than one deferred. The arithmetic never worked: the
   * three phases ahead of it do not finish inside 90s, so it was skipped BEFORE
   * running, every single tick.
   *
   * Measured on production 2026-08-28: `devy_pool_refresh:2025`,
   * `devy_pool_refresh:2026` and `devy_stats_refresh:2025` markers all present
   * and fresh; `devy_intel_refresh:*` — NONE, EVER. Not a failure, a starvation.
   * The columns it owns were still empty across all 1,718 rows: usageOverall 0,
   * ppaTotal 0, teamSpRating 0, returningProdPct 0, portalStatus 0.
   *
   * ⚠ It is the SAME shape as `ingestCFBDStats` and `ingestRosters` before it —
   * correct code that nothing ever reached — and it is fixed the same way
   * `ingestRosters` was: a mode on an EXISTING cron route with its own schedule,
   * never a new route (the build excludes new cron routes at the route budget).
   *
   * A dedicated tick also means the phase gets the full 240s rather than the
   * remainder, so its own per-feed cadence gating is what limits work, which is
   * what that gating was written to do.
   */
  const sleeperRowsOnly = url.searchParams.get("sleeperRows") === "1"
  const intelOnly = url.searchParams.get("intel") === "1"

  const sports = sportParam
    ? sportParam
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean)
    : undefined

  const startedAt = Date.now()
  /*
   * ⚠ THE IMPORTER ALREADY SELF-BUDGETS AT 240s; THIS BUDGETS EVERYTHING AFTER IT.
   *
   * Measured 2026-08-23: this route returned HTTP 502 at ~300,262ms. The platform edge cuts
   * the connection at 300s and answers 502 itself, so neither maxDuration nor a client
   * timeout buys more room.
   *
   * `sports-data-importer` stops politely at IMPORT_BUDGET_MS (240s) — and then more
   * phases run ON TOP of that: identity repair/backfill and devy enrichment (and, until 2026-11-19, psych
   * profile refresh). Each is capped by COUNT, not by time, so the handler routinely overshoots the
   * ceiling even though its biggest phase behaved. A budget bolted onto the sport loop would
   * have changed nothing; the budget has to span the whole handler.
   *
   * Deferring a maintenance phase is cheap: each drains oldest-first and resumes next run.
   * Losing the entire response to a 502 is not — that is when nothing gets recorded at all.
   */
  const budget = createRunBudget(CRON_RUN_BUDGET_MS, Date.now, signal)
  const deferredPhases: string[] = []

  try {
    if (dryRun) {
      return NextResponse.json({
        ok: true,
        dryRun: true,
        sports: sports ?? "all",
        message: "Dry run — no DB writes performed (identity sync also skipped).",
        durationMs: Date.now() - startedAt,
      })
    }

    if (sleeperRowsOnly) {
      const sport = sports?.length === 1 ? sports[0] : undefined
      if (intelOnly || (sport !== 'NFL' && sport !== 'NBA')) {
        return NextResponse.json({ ok: false, error: 'sleeperRows requires a single sport (NFL or NBA) and cannot combine with intel.' }, { status: 400 })
      }
      const { refreshSleeperPlayerRows } = await import('@/lib/sleeper/refreshSleeperPlayerRows')
      const result = await refreshSleeperPlayerRows({ sport, limit: sport === 'NBA' ? 600 : 1500, isExhausted: () => budget.exhausted() })
      const nbaIdentities = sport === 'NBA' && !result.feedUnavailable && !budget.exhausted()
        ? await import('@/lib/player-identity/reconcileSleeperNbaIdentities')
          .then(({ reconcileSleeperNbaIdentities }) => reconcileSleeperNbaIdentities({ isExhausted: () => budget.exhausted() }))
          .catch(() => ({ error: 'NBA identity reconciliation failed' }))
        : { skipped: true }
      return NextResponse.json({ ok: !result.feedUnavailable, sleeperRows: result, nbaIdentities, durationMs: Date.now() - startedAt })
    }
    if (intelOnly) {
      /*
       * Heartbeat, not a table probe — and the distinction is the whole point.
       *
       * This phase writes `DevyPlayer` columns, and the main import-players run
       * writes `DevyPlayer` too, far more often. A table probe here would be
       * satisfied by THAT job's run and report this one healthy while it did
       * nothing — the same false green `?rosters=1` and `?riProfiles=1` are
       * documented as waiting on in cron-freshness-check.mjs, and the shape that
       * hid a dead fast tier for six days.
       *
       * The heartbeat wraps the whole sweep, one row per fire, so a tick that
       * cadence-gates every phase still records that it RAN. That matters here:
       * "all four feeds were inside their cadence" and "the job never fired" are
       * the two states this job spends most of its life in, and only one is a
       * problem.
       */
      const { withSyncJobRun } = await import('@/lib/production-health/syncJobRunTelemetry')
      const { ingestMlbFantraxIdentities } = await import('@/lib/player-identity/ingestMlbFantraxIdentities')
      // The dedicated intel tick has runway for this weekly, batched identity refresh.
      // It must run before the long feeds, rather than starve at the main import's tail.
      await withSyncJobRun(
        { jobName: 'mlb-fantrax-identities', sport: 'MLB', provider: 'fantrax', trigger: 'cron' },
        () => ingestMlbFantraxIdentities(),
        result => ({ rowsWritten: result.updated, metadata: result }),
      ).catch(error => console.error('[cron/import-players] MLB Fantrax identities:', error instanceof Error ? error.message : 'refresh failed'))
      // NBA/NHL: the same weekly, batched, additive link for Fantrax basketball and hockey leagues.
      // Each sport keeps its own cadence marker, so after the first week these are one cache read each.
      const { ingestNbaFantraxIdentities, ingestNhlFantraxIdentities, ingestSoccerFantraxIdentities } = await import('@/lib/player-identity/ingestProFantraxIdentities')
      for (const [sport, ingest] of [['NBA', ingestNbaFantraxIdentities], ['NHL', ingestNhlFantraxIdentities], ['SOCCER', ingestSoccerFantraxIdentities]] as const) {
        await withSyncJobRun(
          { jobName: `${sport.toLowerCase()}-fantrax-identities`, sport, provider: 'fantrax', trigger: 'cron' },
          () => ingest(),
          result => ({ rowsWritten: result.updated, metadata: result }),
        ).catch(error => console.error(`[cron/import-players] ${sport} Fantrax identities:`, error instanceof Error ? error.message : 'refresh failed'))
      }
      /*
       * The soccer youth prospect pool's ONLY scheduled writer (`lib/player-identity/ingestSoccerYouthProspects.ts`):
       * at most 6 API-Football pages a tick, stopping while the shared Free-plan key still has 40 requests left today,
       * and nothing at all once the 2024 season is fully stored. Errors are caught so the rest of the tick runs.
       */
      const { ingestSoccerYouthProspectsFromProvider } = await import('@/lib/player-identity/ingestSoccerYouthProspects')
      await withSyncJobRun(
        { jobName: 'soccer-youth-prospects', sport: 'SOCCER', provider: 'api_football', trigger: 'cron' },
        () => ingestSoccerYouthProspectsFromProvider({ deadlineAt: Date.now() + Math.min(60_000, Math.max(0, budget.remainingMs() - 150_000)) }),
        result => ({ rowsWritten: 'pagesRead' in result ? result.pagesRead : 0, metadata: result }),
      ).catch(error => console.error('[cron/import-players] soccer youth prospects:', error instanceof Error ? error.message : 'refresh failed'))
      /*
       * Then link any youth who is now in our SOCCER pool to that identity (`linkSoccerYouthIdentities.ts`), so a drafted
       * `apifootball:` prospect starts scoring and shows "Called up!". DB only, additive, no provider call.
       */
      const { linkSoccerYouthIdentities } = await import('@/lib/player-identity/linkSoccerYouthIdentities')
      await withSyncJobRun(
        { jobName: 'soccer-youth-links', sport: 'SOCCER', provider: 'internal', trigger: 'cron' },
        () => linkSoccerYouthIdentities(prisma as never),
        result => ({ rowsWritten: result.written, metadata: result }),
      ).catch(error => console.error('[cron/import-players] soccer youth links:', error instanceof Error ? error.message : 'link failed'))
      const { ingestNcaafFantraxIdentities } = await import('@/lib/player-identity/ingestNcaafFantraxIdentities')
      await withSyncJobRun(
        { jobName: 'ncaaf-fantrax-identities', sport: 'NCAAF', provider: 'fantrax', trigger: 'cron' },
        () => ingestNcaafFantraxIdentities(),
        result => ({ rowsWritten: result.updated, metadata: result }),
      ).catch(error => console.error('[cron/import-players] NCAAF Fantrax identities:', error instanceof Error ? error.message : 'refresh failed'))
      /*
       * 🛑 THE ROLLING INSIGHTS NCAAB SEED IS STOPPED (2026-12-12, work order §2e), and the heartbeat stays so the
       * stop is visible. It never wrote a row: every attempt rejected all ~21,900 provider rows, because RI names
       * the player in `player` and `seedCollegePlayers` reads `name`/`fullName`/`displayName`. Fixing that key is
       * WORSE than leaving it: every one of the 5,532 NCAAB DevyPlayer rows comes from `espn-ncaab-rosters`
       * (below), whose schools read "Ohio State Buckeyes" where RI says "Ohio State", and `uniq_devy_player`
       * includes the school, so each player would be inserted a second time. ESPN is the pool's writer; this
       * tick only spent a 21,900-row provider fetch a day failing.
       */
      const ncaabDevyPool = await withSyncJobRun(
        { jobName: 'ncaab-devy-pool', jobScope: 'NCAAB', sport: 'NCAAB', trigger: 'cron' },
        async () => ({ skipped: 'superseded: espn-ncaab-rosters writes the NCAAB devy pool' as const }),
        (r) => ({ metadata: { skipped: r.skipped } }),
      ).catch((err: unknown) => ({
        error: err instanceof Error ? err.message.slice(0, 160) : 'ncaab devy pool heartbeat failed',
      }))
      const { refreshDevyIntelSources } = await import('@/lib/devy/devyIntelRefresh')
      const { refreshDevyHeadshots, refreshCollegeSportsPlayerHeadshots } = await import(
        '@/lib/devy/devyHeadshotRefresh',
      )

      /*
       * The CFBD quota reserve, asked once for this tick. The main run's devy phases already
       * stand down below the reserve; this dedicated tick runs three more CFBD background jobs
       * (intel feeds, team directory, roster pool) and asked nothing, so a quiet week's worth of
       * them could still eat the calls kept for the stats and scores imports.
       */
      const { cfbdBackgroundAllowed } = await import('@/lib/cfbd-quota')
      const cfbdGate = await cfbdBackgroundAllowed().catch(() => ({ allowed: true, remaining: null, reason: null }))
      const cfbdReserved = () => ({ skipped: cfbdGate.reason ?? 'CFBD quota reserve', cfbdRemaining: cfbdGate.remaining })

      const outcome = await withSyncJobRun(
        { jobName: 'cron-devy-intel-sources', jobScope: 'NCAAF', trigger: 'cron' },
        async () => {
          const devyIntelSources = cfbdGate.allowed ? await refreshDevyIntelSources(budget) : cfbdReserved()
          /*
           * Headshots run AFTER the intel feeds and on the leftover budget, on
           * purpose. The intel feeds fill the columns draftProjectionScore
           * reasons over — they change what the product KNOWS. A headshot only
           * changes how a card looks. When the budget is short the picture is
           * the right thing to defer, and it drains across ticks anyway.
           *
           * It is inside the same heartbeat because it is the same tick: one
           * row per fire, whatever the tick managed to do.
           */
          /*
           * ⚠ ADP BEFORE HEADSHOTS, BY THE RULE STATED DIRECTLY ABOVE. It changes
           * what the product KNOWS — `DevyPlayer.devyAdp` is the market signal
           * `devyOutlook` says nothing prices, read in a dozen places and until
           * now written by nothing — where a headshot changes how a card looks.
           * When the budget is short, the picture is the right thing to defer.
           *
           * ⚠ IT CADENCE-GATES ITSELF at 24h rather than running every tick. The
           * cron fires every 6 hours; ADP does not move that fast, and a tick
           * costs two provider fetches plus up to 997 row lookups. `skipped` in
           * the response means the gate declined, NOT that it found nothing —
           * they are different states and only one is a problem.
           */
          const { ingestFantraxDevyAdp } = await import('@/lib/devy/ingestFantraxDevyAdp')
          const devyAdp = await ingestFantraxDevyAdp().catch((err: unknown) => ({
            priced: 0,
            withSchool: 0,
            updated: 0,
            unmatched: 0,
            ambiguous: 0,
            /* Kept in step with the success shape on purpose — a failure path
               that reports fewer fields makes the two runs look like different
               jobs in the cron response. */
            teamEntries: 0,
            error: err instanceof Error ? err.message : String(err),
          }))

          /*
           * The CFBD team directory: every college reader's identity index, and since
           * 2026-09-30 its stadiums too (My Team's college weather, the weather prewarm).
           * It had NO scheduled writer before this — see `ingestCollegeTeamsIfDue`.
           * Weekly-gated inside the helper, and placed before headshots by the rule above:
           * it changes what the product knows. Needs room for one CFBD fetch and one
           * directory write, so it defers rather than starting on a nearly spent budget.
           */
          const { ingestCollegeTeamsIfDue } = await import('@/lib/sport-teams/ingestCollegeTeams')
          const COLLEGE_TEAMS_MIN_MS = 30_000
          const collegeTeams =
            !cfbdGate.allowed
              ? cfbdReserved()
              : budget.remainingMs() < COLLEGE_TEAMS_MIN_MS
              ? { skipped: 'deferred: run budget too low to start' }
              : await ingestCollegeTeamsIfDue({ deadlineAt: Date.now() + budget.remainingMs() - 15_000 }).catch(
                  (err: unknown) => ({ error: err instanceof Error ? err.message.slice(0, 200) : String(err) }),
                )

          /*
           * The NCAAF skill-player pool on the CURRENT season's FBS rosters. Its only writer
           * used to be a hand-run script last run against the 2025 rosters, which left 593
           * players on 2026 rosters (461 freshmen) with no pool row at all. After the team
           * directory, whose list it reads; before the headshots, which fill the rows it adds.
           * Weekly-gated and resumable, so a short budget defers rows rather than redoing them.
           */
          const { refreshCollegeRosterPoolIfDue } = await import('@/lib/ncaaf/cfbdRosterPool')
          const COLLEGE_ROSTER_POOL_MIN_MS = 30_000
          const collegeRosterPool =
            !cfbdGate.allowed
              ? cfbdReserved()
              : budget.remainingMs() < COLLEGE_ROSTER_POOL_MIN_MS
              ? { skipped: 'deferred: run budget too low to start' }
              : await refreshCollegeRosterPoolIfDue({ deadlineAt: Date.now() + budget.remainingMs() - 15_000 }).catch(
                  (err: unknown) => ({ error: err instanceof Error ? err.message.slice(0, 200) : String(err) }),
                )

          /*
           * The NBA draft, linked to our college basketball players by ESPN id (contracts/cbbd B-01),
           * for the C2C / Devy "Moving up" section. About 25 calls a draft against the shared CFBD
           * quota, refreshed through the late-June window and then never again for that year, so on
           * almost every tick this is one stored-row read.
           */
          const { refreshCbbdDraftPicks } = await import('@/lib/devy/cbbdDraftPicksStore')
          const NBA_DRAFT_PICKS_MIN_MS = 30_000
          const nbaDraftPicks =
            !cfbdGate.allowed
              ? cfbdReserved()
              : budget.remainingMs() < NBA_DRAFT_PICKS_MIN_MS
              ? { skipped: 'deferred: run budget too low to start' }
              : await refreshCbbdDraftPicks({ deadlineAt: Date.now() + budget.remainingMs() - 15_000 }).catch(
                  (err: unknown) => ({ error: err instanceof Error ? err.message.slice(0, 200) : String(err) }),
                )

          const devyHeadshots = await refreshDevyHeadshots(budget)
          // SportsPlayer is what the player cards and search actually read —
          // the devy pool is 1,718 of 73,883 NCAAF rows.
          const collegeHeadshots = await refreshCollegeSportsPlayerHeadshots(budget)
          return { devyIntelSources, devyAdp, collegeTeams, collegeRosterPool, nbaDraftPicks, devyHeadshots, collegeHeadshots }
        },
        /*
         * The heartbeat recorded 0 rows read and written on every run (7 days to 2026-12-12) because no
         * outcome was passed, so "the feeds wrote nothing" and "nothing was due" looked identical. The intel
         * phases' own counts are recorded now; skipped phases (cadence-gated or CFBD reserve) are named.
         */
        (r) => {
          const intel = r.devyIntelSources as { phases?: Array<{ phase: string; updated?: number; errors?: number; skipped?: string }>; skipped?: string }
          const phases = Array.isArray(intel.phases) ? intel.phases : []
          return {
            rowsWritten: phases.reduce((n, p) => n + (Number(p.updated) || 0), 0),
            warnings: [
              ...(typeof intel.skipped === 'string' ? [`intel feeds skipped: ${intel.skipped}`] : []),
              ...phases.filter((p) => (Number(p.errors) || 0) > 0).map((p) => `${p.phase}: ${p.errors} errors`),
              ...('defenderError' in r.collegeRosterPool && r.collegeRosterPool.defenderError ? [`college defenders: ${r.collegeRosterPool.defenderError}`] : []),
            ],
            metadata: {
              phases: phases.map((p) => ({ phase: p.phase, updated: p.updated ?? 0, skipped: p.skipped ?? null })),
              collegeRosterPool: r.collegeRosterPool,
              collegeHeadshots: r.collegeHeadshots,
            },
          }
        },
      )

      /*
       * ESPN college basketball rosters -> identities + headshots (lib/espn/ncaabEspnIngest.ts).
       *
       * ⚠ BOUNDED SO IT CANNOT STARVE THE TRADE-FACT ROTATION BELOW. That rotation needs
       * TRADE_FACT_MIN_RUNWAY_MS, so this phase takes at most ESPN_NCAAB_MAX_MS and only what is
       * left above that floor. Roughly 40 schools a tick, four
       * ticks a day: every one of 362 is revisited about every two days.
       *
       * ITS OWN HEARTBEAT, so "out of season", "no runway" and "ESPN blocked us" each leave a row
       * the freshness check can read, instead of looking like a tick that never fired.
       */
      const espnNcaab = await withSyncJobRun(
        { jobName: 'cron-espn-ncaab-rosters', jobScope: 'NCAAB', trigger: 'cron' },
        async () => {
          const { isNcaabRosterSeason, syncEspnNcaabTeamMapIfDue, syncEspnNcaabRosters } = await import(
            '@/lib/espn/ncaabEspnIngest'
          )
          if (!isNcaabRosterSeason()) return { skipped: 'out of season' as const }
          const allowanceMs = Math.min(ESPN_NCAAB_MAX_MS, budget.remainingMs() - TRADE_FACT_MIN_RUNWAY_MS)
          if (allowanceMs < ESPN_NCAAB_MIN_MS) return { skipped: 'no runway' as const, remainingMs: budget.remainingMs() }
          const deadlineAt = Date.now() + allowanceMs
          const teamMap = await syncEspnNcaabTeamMapIfDue()
          const rosters = teamMap.skipped === 'blocked' ? null : await syncEspnNcaabRosters({ deadlineAt })
          const pool = rosters && !rosters.blocked && deadlineAt - Date.now() > 3_000
            ? await (await import('@/lib/devy/ncaabRosterPool')).materializeNcaabRosterPool(prisma, { now: new Date(), deadlineAt: deadlineAt - 2_000 }).catch((err: unknown) => ({ created: 0, updated: 0, error: err instanceof Error ? err.message.slice(0, 160) : 'college pool update failed' }))
            : null
          // Class year, recruiting rank and draft outlook on those rows, from stored rows only (no provider call).
          const profiles = pool && !('error' in pool) && deadlineAt - Date.now() > 3_000
            ? await (await import('@/lib/devy/ncaabProspectProfile')).refreshNcaabProspectProfiles(prisma, { now: new Date(), deadlineAt: deadlineAt - 1_000 }).catch((err: unknown) => ({ error: err instanceof Error ? err.message.slice(0, 120) : 'failed' }))
            : null
          return { teamMap, rosters, pool, profiles }
        },
        (r) =>
          'skipped' in r
            ? { warnings: r.skipped === 'out of season' ? [] : [`skipped: ${r.skipped}`] }
            : {
                rowsWritten: (r.rosters?.identitiesCreated ?? 0) + (r.rosters?.headshotsWritten ?? 0) + (r.rosters?.rosterSnapshotsStored ?? 0) + (r.pool?.created ?? 0) + (r.pool?.updated ?? 0) + (r.profiles && 'written' in r.profiles ? r.profiles.written : 0),
                warnings: [
                  ...(r.teamMap.skipped === 'blocked' || r.rosters?.blocked ? ['ESPN returned 403 — pass stopped'] : []),
                  ...(r.rosters && r.rosters.errors > 0 ? [`${r.rosters.errors} school/row errors`] : []),
                  ...(r.rosters && (r.rosters.rosterSnapshotsRejected ?? 0) > 0 ? [`${r.rosters.rosterSnapshotsRejected} roster snapshots rejected`] : []),
                  ...(r.pool && 'error' in r.pool ? [`college pool: ${r.pool.error}`] : []),
                  ...(r.profiles && 'error' in r.profiles ? [`prospect profiles: ${r.profiles.error}`] : []),
                ],
                metadata: { teamMap: { ...r.teamMap, unmatched: r.teamMap.unmatched.length }, rosters: r.rosters, pool: r.pool },
              },
      ).catch((err: unknown) => ({
        error: err instanceof Error ? err.message.slice(0, 160) : 'espn ncaab pass failed',
      }))

      /*
       * ESPN CURRENT-TEAM HEADSHOTS for NBA / NHL / MLB (owner, 2026-11-27): TheSportsDB's cutouts keep a
       * traded player's old jersey. Writes the ESPN photo onto the Rolling Insights player row, which every
       * surface then prefers (lib/espn/espnProHeadshots.ts). Its own heartbeat, like the college pass.
       */
      const espnPro = await withSyncJobRun(
        { jobName: 'cron-espn-pro-headshots', trigger: 'cron' },
        async () => {
          const allowanceMs = Math.min(ESPN_PRO_MAX_MS, budget.remainingMs() - TRADE_FACT_MIN_RUNWAY_MS)
          if (allowanceMs < ESPN_PRO_MIN_MS) return { skipped: 'no runway' as const, remainingMs: budget.remainingMs() }
          const { syncEspnProHeadshots } = await import('@/lib/espn/proEspnHeadshotIngest')
          return syncEspnProHeadshots({ deadlineAt: Date.now() + allowanceMs })
        },
        (r) =>
          'skipped' in r
            ? { warnings: [`skipped: ${r.skipped}`] }
            : {
                rowsWritten: Object.values(r.bySport).reduce((t, x) => t + x.photosWritten + x.espnIdsLinked, 0),
                warnings: [...(r.blocked ? ['ESPN returned 403 — pass stopped'] : []), ...(r.errors > 0 ? [`${r.errors} team/row errors`] : [])],
                metadata: { bySport: r.bySport },
              },
      ).catch((err: unknown) => ({
        error: err instanceof Error ? err.message.slice(0, 160) : 'espn pro headshot pass failed',
      }))

      /*
       * THE NBA DRAFT, ALL THE WAY TO A MANAGER'S ROSTER (lib/devy/nbaGraduationSweep.ts): prospects who were drafted,
       * or signed with an NBA team after going undrafted, stop being devy-eligible, their rights move on, each is
       * matched to his NBA player, and leagues set to automatic promotion promote him. Stored rows only, no provider call.
       *
       * 🛑 ON ITS OWN, NOT INSIDE THE COLLEGE ROSTER PASS ABOVE. Marking drafted players lived there, and that pass is
       * off from May to September: the NBA draft is in late June, so nobody would have graduated before October.
       * After the ESPN pro pass, which writes the NBA ids it matches on.
       */
      const nbaGraduation = await withSyncJobRun(
        { jobName: 'cron-nba-devy-graduation', jobScope: 'NBA', trigger: 'cron' },
        async () => {
          const allowanceMs = Math.min(GRADUATION_MAX_MS, budget.remainingMs() - TRADE_FACT_MIN_RUNWAY_MS)
          if (allowanceMs < NBA_GRADUATION_MIN_MS) return { skipped: 'no runway' as const, remainingMs: budget.remainingMs() }
          const { sweepNbaGraduations } = await import('@/lib/devy/nbaGraduationSweep')
          return sweepNbaGraduations({ now: new Date(), deadlineAt: Date.now() + allowanceMs })
        },
        (r) =>
          'skipped' in r
            ? { warnings: [`skipped: ${r.skipped}`] }
            : {
                rowsWritten: r.marked.marked + r.signed.marked + r.drafted + r.linked + r.promoted,
                warnings: [...(r.errors.length ? [`${r.errors.length} errors: ${r.errors[0]}`] : []), ...(r.complete ? [] : ['stopped at the time limit'])],
                metadata: { marked: r.marked, signed: r.signed, leagues: r.leagues, drafted: r.drafted, linked: r.linked, promoted: r.promoted, blocked: r.blocked, notified: r.notified, waiting: r.waiting },
              },
      ).catch((err: unknown) => ({
        error: err instanceof Error ? err.message.slice(0, 160) : 'nba devy graduation failed',
      }))

      /*
       * Recruiting ranks for college basketball prospects (lib/devy/cbbdRecruitingRefresh.ts): asks CBBD weekly for a
       * class whose recruits have no athlete ids yet, which is what this season's freshmen wait for, and reads a new
       * season's rosters in slices. The prospect rows are filled from it by the ESPN roster pass on the next tick.
       * It takes only what is left above the trade-fact rotation's runway.
       */
      const cbbdRecruiting = await withSyncJobRun(
        { jobName: 'cron-cbbd-recruiting', jobScope: 'NCAAB', sport: 'NCAAB', provider: 'cbbd', trigger: 'cron' },
        async () => {
          if (!cfbdGate.allowed) return { skipped: cfbdGate.reason ?? 'CFBD quota reserve', remainingMs: budget.remainingMs() }
          const allowanceMs = Math.min(CBBD_RECRUITING_MAX_MS, budget.remainingMs() - TRADE_FACT_MIN_RUNWAY_MS)
          if (allowanceMs < CBBD_RECRUITING_MIN_MS) return { skipped: 'no runway', remainingMs: budget.remainingMs() }
          const { refreshCbbdRecruiting } = await import('@/lib/devy/cbbdRecruitingRefresh')
          return refreshCbbdRecruiting({ deadlineAt: Date.now() + allowanceMs })
        },
        (r) =>
          'skipped' in r
            ? { warnings: [`skipped: ${r.skipped}`] }
            : {
                rowsWritten: r.classes.filter((c) => c.outcome === 'stored').length + (r.links.outcome === 'stored' ? 1 : 0),
                warnings: r.errors,
                metadata: { season: r.season, calls: r.calls, classes: r.classes, links: r.links, stopped: r.stopped },
              },
      ).catch((err: unknown) => ({
        error: err instanceof Error ? err.message.slice(0, 160) : 'cbbd recruiting refresh failed',
      }))

      /*
       * ESPN headshots for college DEFENDERS, whose player row is Rolling Insights' and so is never seen by
       * the CFBD-row pass above. Reached by identity, resumed by cursor (lib/devy/devyHeadshotRefresh.ts).
       */
      const espnDefenders = await withSyncJobRun(
        { jobName: 'cron-espn-ncaaf-defender-headshots', jobScope: 'NCAAF', sport: 'NCAAF', trigger: 'cron' },
        async () => {
          const allowanceMs = Math.min(ESPN_DEFENDER_MAX_MS, budget.remainingMs() - TRADE_FACT_MIN_RUNWAY_MS)
          if (allowanceMs < ESPN_DEFENDER_MIN_MS) return { skipped: 'no runway' as const, remainingMs: budget.remainingMs() }
          const { refreshLinkedCollegeDefenderHeadshots } = await import('@/lib/devy/devyHeadshotRefresh')
          return refreshLinkedCollegeDefenderHeadshots({ deadlineAt: Date.now() + allowanceMs })
        },
        (r) =>
          'remainingMs' in r
            ? { warnings: [`skipped: ${r.skipped}`] }
            : {
                rowsRead: r.checked,
                rowsWritten: r.written,
                warnings: r.errors > 0 ? [`${r.errors} row errors`] : [],
                metadata: { noPhoto: r.missing, deferred: r.deferred },
              },
      ).catch((err: unknown) => ({
        error: err instanceof Error ? err.message.slice(0, 160) : 'college defender headshot pass failed',
      }))

      /*
       * NEW SLEEPER TRADES -> `dw_transaction_facts` (lib/league-import/sleeper/sleeperTradeFactRotation.ts).
       *
       * The psych profile rotation ran here until 2026-11-19, when the manager-profile engine was retired
       * (re-score build item 10): its personality scores were labels about people, and every reader is gone.
       * Its `cron-psych-profile-rotation` heartbeat stops with it. 🛑 But its PRELUDE was the only scheduled
       * writer of Sleeper trades after import, so that part stays, on its own heartbeat and its own stateless
       * order. Why it sits on this tick and not the main run is unchanged: the main run fills its 240s budget.
       */
      const sleeperTradeFacts = await withSyncJobRun(
        { jobName: 'cron-sleeper-trade-facts', provider: 'sleeper', trigger: 'cron' },
        async () => {
          const remainingMs = budget.remainingMs()
          if (remainingMs < TRADE_FACT_MIN_RUNWAY_MS) return { skipped: 'no runway' as const, remainingMs }
          const { rotateSleeperTradeFacts } = await import('@/lib/league-import/sleeper/sleeperTradeFactRotation')
          return rotateSleeperTradeFacts()
        },
        (r) =>
          'skipped' in r
            ? // A warning, so a tick that keeps declining reads as partial rather than healthy.
              { warnings: [`no runway: ${r.remainingMs}ms left, needs ${TRADE_FACT_MIN_RUNWAY_MS}ms`] }
            : {
                rowsWritten: (r.historyFactsWritten ?? 0) + (r.ingest?.factsWritten ?? 0),
                warnings: r.errors,
                metadata: {
                  sleeperLeagues: r.sleeperLeagues,
                  picked: r.picked,
                  slot: r.slot,
                  historyFactsWritten: r.historyFactsWritten,
                  ingestFactsWritten: r.ingest?.factsWritten ?? null,
                  rateLimited: r.ingest?.rateLimited ?? null,
                },
              },
      ).catch((err: unknown) => ({
        error: err instanceof Error ? err.message.slice(0, 160) : 'sleeper trade facts failed',
      }))

      /*
       * ESPN / MFL WAIVER CLAIMS -> `dw_transaction_facts`, THIS SEASON ONLY, once a day per league
       * (lib/league-import/providerWaiverRefresh.ts; owner's "daily current-season refresh", 2026-11-21). The manager
       * record counted these from the import-time backfill alone. On spare runway after the Sleeper trades, its own
       * heartbeat, each league started only while the run budget allows one more fetch.
       */
      const providerWaivers = await withSyncJobRun(
        { jobName: 'cron-provider-waiver-refresh', trigger: 'cron' },
        async () => {
          const { refreshProviderWaivers, defaultRefreshDeps } = await import('@/lib/league-import/providerWaiverRefresh')
          return refreshProviderWaivers(defaultRefreshDeps(budget))
        },
        (r) => ({
          rowsRead: r.claimsRead,
          rowsWritten: r.factsWritten,
          warnings: [...r.errors, ...(r.deferred ? [`${r.deferred} league(s) deferred: run budget`] : [])],
          metadata: { off: r.off ?? false, leagues: r.leagues, picked: r.picked, refreshed: r.refreshed, lapDays: r.lapDays, slot: r.slot },
        }),
      ).catch((err: unknown) => ({
        error: err instanceof Error ? err.message.slice(0, 160) : 'provider waiver refresh failed',
      }))

      // Run this weekly identity bridge only on spare runway, after the existing intel work.
      const ncaabFantraxIdentities = await withSyncJobRun(
        { jobName: 'ncaab-fantrax-identities', sport: 'NCAAB', provider: 'fantrax', trigger: 'cron' },
        async () => {
          if (budget.remainingMs() < 60_000) return { skipped: 'deferred: run budget too low', proposed: 0, updated: 0 }
          const { ingestNcaabFantraxIdentities } = await import('@/lib/player-identity/ingestNcaabFantraxIdentities')
          return ingestNcaabFantraxIdentities()
        },
        result => ({ rowsWritten: result.updated,
          warnings: 'skipped' in result && result.skipped?.startsWith('deferred') ? [result.skipped] : [],
          metadata: result }),
      ).catch(error => ({ error: error instanceof Error ? error.message.slice(0, 160) : 'NCAAB Fantrax identities failed' }))

      return NextResponse.json({
        ok: true,
        mode: 'intel',
        ...outcome,
        espnNcaab,
        espnPro,
        nbaGraduation,
        cbbdRecruiting,
        espnDefenders,
        sleeperTradeFacts,
        providerWaivers,
        // After the existing keys: the dispatcher echoes only the first 1500 chars of the body.
        ncaabDevyPool,
        ncaabFantraxIdentities,
        durationMs: Date.now() - startedAt,
      })
    }

    // Refresh NBA before the bulk import so it cannot be starved by the tail phases.
    let sleeperNbaRows: unknown = { skipped: true }
    let sleeperNbaIdentities: unknown = { skipped: true }
    if (!dryRun && (!sports || sports.includes('NBA'))) {
      const nbaBudget = createRunBudget(25_000, Date.now, signal)
      if (budget.exhausted()) {
        deferredPhases.push('sleeperNbaRows')
      } else {
        try {
          const { refreshSleeperPlayerRows } = await import('@/lib/sleeper/refreshSleeperPlayerRows')
          const refreshed = await refreshSleeperPlayerRows({
            sport: 'NBA',
            limit: 600,
            isExhausted: () => nbaBudget.exhausted() || budget.exhausted(),
          })
          sleeperNbaRows = refreshed
          if (!refreshed.feedUnavailable) {
            if (nbaBudget.exhausted() || budget.exhausted()) {
              deferredPhases.push('sleeperNbaIdentities')
            } else {
              try {
                const { reconcileSleeperNbaIdentities } = await import('@/lib/player-identity/reconcileSleeperNbaIdentities')
                sleeperNbaIdentities = await reconcileSleeperNbaIdentities({
                  isExhausted: () => nbaBudget.exhausted() || budget.exhausted(),
                })
              } catch {
                sleeperNbaIdentities = { error: 'NBA identity reconciliation failed' }
              }
            }
          }
        } catch (error) {
          sleeperNbaRows = { error: error instanceof Error ? error.message.slice(0, 160) : 'Sleeper NBA refresh failed' }
        }
      }
    }

    /*
     * 🛑 THE IMPORT GETS A SLICE OF THIS RUN'S BUDGET, NOT ALL OF IT.
     *
     * `IMPORT_BUDGET_MS` defaults to 240s and `CRON_RUN_BUDGET_MS` is also 240s, so before this
     * the importer was entitled to spend the entire window and routinely did — measured in
     * production 2026-09-10 at 240,580 / 240,884 / 240,413 ms on three consecutive runs. Every
     * one of the ten phases below then saw `budget.exhausted()` and deferred, on roughly half
     * of all runs. The other half completed in 12-22s, which is why the tail ran at all.
     *
     * ⚠ THIS PRESENTED AS A PHASE-ORDERING BUG AND IS NOT ONE. `psychProfiles` is last and so
     * was the visible casualty, but identity, devy, sleeperRows, canonicalBirthdays and
     * espnIdentities were dropped on exactly the same ticks. Moving any one of them earlier
     * would have starved whichever took its place — the fix has to be upstream, in who owns
     * the clock.
     *
     * ⚠ DERIVED FROM `budget.remainingMs()` AT THE CALL, NOT FROM THE CONSTANT. Anything that
     * runs before this point is then already accounted for, and the two clocks cannot drift
     * apart the way two independent 240s constants did. `runSportsDataImporter` floors the
     * value, so a late arrival still gets a coherent budget rather than a negative one.
     */
    const importBudgetMs = budget.remainingMs() - TAIL_PHASE_RESERVE_MS

    const result = await runSportsDataImporter({
      sports,
      budgetMs: importBudgetMs,
      ...(Number.isFinite(seedPageSizeParam) && seedPageSizeParam > 0 ? { seedPageSize: seedPageSizeParam } : {}),
    })

    // Durable run record: admin production-health (?view=warehouse) reads teamCodeCounts from
    // here to flag truncated_fallback growth, and the NEXT run reads seedCursors from here to
    // resume the paged college source read where this one stopped (no rescanning).
    const telemetryRunId = await prisma.syncJobRun.create({
      select: { id: true },
      data: {
        jobName: "import-players",
        jobScope: result.sports.join(","),
        trigger: "cron",
        // `success`, not `completed` — the column had two words for the same thing and the history
        // was normalised on 2026-09-06. `syncJobRunTelemetry` is the vocabulary of record.
        status: "success",
        rowsWritten: result.imported,
        rowsSkipped: result.rowsSkippedByGuard,
        completedAt: new Date(),
        durationMs: result.durationMs,
        metadata: toPrismaJsonInput({
          teamCodeCounts: result.teamCodeCounts,
          skippedSports: result.skippedSports,
          staleFallbackApplied: result.staleFallbackApplied,
          pagedSeeds: result.pagedSeeds,
          seedCursors: result.seedCursors,
          // Rows whose `injuryStatus` the importer cleared, and why — see sports-data-importer.ts.
          injuryCleanup: result.injuryCleanup,
        }),
      },
    })
      .then((row) => row.id)
      .catch((telemetryError) => {
        console.error("[cron/import-players] telemetry write failed:", telemetryError)
        return null
      })

    // --- identity maintenance -------------------------------------------------------
    // Folded in here rather than left as one-shot scripts, because both degrade silently.
    // New players entering the league arrive unmapped, and an unmapped player falls back to
    // a weaker projection basis with lower confidence. A wrong mapping is worse still: the
    // sleeperId is how weekly stats and projections are fetched, so a bad bind attaches one
    // player's entire production history to another. A one-off run measured 77 such binds
    // already in the data (Jahmyr Gibbs -> Bill Murray, Lamar Jackson -> Cre'Von LeBlanc).
    //
    // Both are NON-FATAL: player import is the job here, and identity upkeep must never fail
    // the run that populated the roster. Both are additionally sport-gated to NFL, which is
    // the only sport the identity map covers.
    let identity: Record<string, unknown> | null = null
    const wantsNfl = !sports || sports.includes('NFL')
    // Single evaluation, if/else. Two separate `budget.exhausted()` checks could disagree if the
    // clock crossed the threshold between them, and the phase would then appear in NEITHER the
    // result nor deferredPhases — silently vanishing, which is the failure mode this whole change
    // exists to stop.
    if (wantsNfl && budget.exhausted()) {
      deferredPhases.push('identity')
    } else if (wantsNfl) {
      try {
        const { backfillSleeperIds, repairSleeperIds } = await import('@/lib/player-match/sleeperIdentitySync')
        /*
         * 🛑 THE `budget.exhausted()` GATE ABOVE DOES NOT BOUND THIS PHASE, AND THAT IS WHY THIS
         * ROUTE DIED AT THE EDGE ON EVERY RUN. Each of these two downloads Sleeper's whole player
         * universe, and neither carried a timeout — so a phase entered with a second left ran for
         * as long as the network allowed. Measured from the slow-tier dispatcher log 2026-09-06:
         *
         *     -> /api/cron/import-players ... FAIL HTTP 502 (300037ms)
         *
         * and every run in the preceding 48h took 378-582s, recording `success` in sync_job_runs
         * for runs the dispatcher had already been told were 502s. `deadlineAt` makes the gate a
         * real ceiling instead of a starting gun.
         */
        const identityDeadlineAt = Date.now() + budget.remainingMs()
        // Repair BEFORE backfill: repair only inspects rows that already carry an id, and
        // running it first means the backfill's uniqueness guard sees the corrected set.
        const repaired = await repairSleeperIds({ sport: 'NFL', deadlineAt: identityDeadlineAt })
        /*
         * ⚠ RE-DERIVED, NOT REUSED. The repair above consumes part of the budget, so handing the
         * backfill the SAME deadline it started with would let the pair overrun together — the
         * two-calls-one-budget shape this whole change exists to remove.
         */
        const filled = await backfillSleeperIds({
          sport: 'NFL',
          deadlineAt: Date.now() + budget.remainingMs(),
        })
        // Database only: moves a stats link to the record with the player's exact birth date.
        const { repairNflStatsLinks } = await import('@/lib/player-match/nflStatsLinkRepair')
        const { prisma: identityDb } = await import('@/lib/prisma')
        const statsLinks = await repairNflStatsLinks(identityDb, { write: true, isExhausted: () => budget.exhausted() })
          .catch((e: unknown) => ({ error: e instanceof Error ? e.message.slice(0, 200) : 'failed' }))
        if ('written' in statsLinks && statsLinks.repairs.length > 0) {
          console.log(`[cron/import-players] stats links moved ${statsLinks.written}/${statsLinks.planned}: ${statsLinks.repairs.join('; ')}`)
        }
        identity = {
          statsLinks,
          birthDateRefused: filled.birthDateRefused,
          repairChecked: repaired.checked,
          repaired: repaired.repaired,
          leftForReview: repaired.leftForReview,
          newlyMapped: filled.written,
          coverage: filled.coverageAfter,
          // ESPN ids filled from the same Sleeper directory (lib/player-match/sleeperEspnIdFill.ts).
          espnIds: filled.espnIds ?? null,
        }
      } catch (identityError) {
        const message = identityError instanceof Error ? identityError.message : String(identityError)
        /*
         * ⚠ RUNNING OUT OF TIME IS NOT A FAILURE, AND FILING IT AS ONE IS HOW A HEALTHY DEFERRAL
         * BECOMES A RED PROBE. Matched on `name` rather than `instanceof`: the class is behind a
         * dynamic import inside the `try`, so its binding is not in scope here, and a name check
         * also survives a bundler giving the constructor a different identity.
         */
        if (identityError instanceof Error && identityError.name === 'SleeperIdentityBudgetExhausted') {
          deferredPhases.push('identity')
          identity = { skipped: message }
        } else {
          console.error('[cron/import-players] identity sync failed:', message)
          identity = { error: message.slice(0, 200) }
        }
      }
    }

    // Structural devy pool refresh (new rosters / classes) rides along here
    // because this is the only scheduled devy write path in production:
    // runFullDevySync has zero callers and seedCollegePlayers is reachable only
    // via excluded routes or the Redis worker. Bounded to a rotating slice of
    // TOP_CFB_TEAMS per run (~10-15s) and stops between teams once the handler
    // budget is spent. Runs BEFORE intel enrichment so rows seeded this run are
    // already in the pool that enrichment drains.
    /*
     * 🛑 THESE DEVY PHASES SHARE ONE 75,000-CALL CFBD MONTH WITH THE STATS AND SCORES IMPORTS, AND ON
     * 2026-11-10 THEY HAD SPENT IT. College game stats stopped at week 10 for the rest of the month.
     * Below the reserve they stand down so what is left goes to stats and scores (lib/cfbd-quota.ts).
     * An unknown quota never blocks them.
     */
    const { cfbdBackgroundAllowed } = await import('@/lib/cfbd-quota')
    const cfbdGate = await cfbdBackgroundAllowed().catch(() => ({ allowed: true, remaining: null, reason: null }))
    const cfbdReserved = (phase: string) => {
      deferredPhases.push(phase)
      return { skipped: cfbdGate.reason ?? 'CFBD quota reserve', cfbdRemaining: cfbdGate.remaining }
    }

    let devyPool: unknown = { skipped: 'deferred: run budget exhausted before phase start' }
    if (budget.exhausted()) {
      deferredPhases.push('devyPool')
    } else if (!cfbdGate.allowed) {
      devyPool = cfbdReserved('devyPool')
    } else try {
      const { refreshDevyPoolSlice } = await import('@/lib/devy-pool-refresh')
      devyPool = await refreshDevyPoolSlice(budget)
    } catch (poolError) {
      // Maintenance must never fail the player import it rides along with.
      const message = poolError instanceof Error ? poolError.message : String(poolError)
      console.error('[cron/import-players] devy pool refresh failed:', message)
      devyPool = { error: message.slice(0, 200) }
    }

    // Stat lines for the schools the phase above just refreshed, same rotating
    // slice, so a school is seeded and statted in one fire.
    //
    // This is the ONLY scheduled writer of DevyPlayer.passingYards and its
    // siblings. Before it existed those columns were written solely by
    // seedCollegePlayers — reachable only from excluded routes and the Redis
    // worker — so in production they simply went stale, which is why
    // /api/market-alerts fetched CFBD live on the request path instead of
    // reading them. That surface now reads the DB and depends on this phase.
    let devyStats: unknown = { skipped: 'deferred: run budget exhausted before phase start' }
    if (budget.exhausted()) {
      deferredPhases.push('devyStats')
    } else if (!cfbdGate.allowed) {
      devyStats = cfbdReserved('devyStats')
    } else try {
      const { refreshDevyStatsSlice } = await import('@/lib/devy/devyStatsRefresh')
      devyStats = await refreshDevyStatsSlice(budget)
    } catch (statsError) {
      // Maintenance must never fail the player import it rides along with.
      const message = statsError instanceof Error ? statsError.message : String(statsError)
      console.error('[cron/import-players] devy stats refresh failed:', message)
      devyStats = { error: message.slice(0, 200) }
    }

    /*
     * Retire prospects who have been drafted.
     *
     * 🛑 `classifyDraftStatus` HAD NO CALLER, AND IT IS THE SOLE WRITER OF FOUR COLUMNS.
     * `draftYear`, `graduatedToNFL`, `devyEligible=false` and `league='NFL'` are set nowhere
     * else, so with nothing calling it the devy pool never shed a drafted player. Measured on
     * production 2026-08-30: 1,721 DevyPlayer rows, ZERO with `graduatedToNFL = true`, ZERO
     * carrying a `draftYear`, and 335 sitting at `draftEligibleYear` 2026 — a draft that has
     * already happened. This is the same shape as `ingestCFBDStats` and the notification outbox:
     * a correct writer nobody scheduled.
     *
     * ⚠ AND THE `auto_graduation_after_draft` JOB IS NOT A SUBSTITUTE — it is a decoy. It keys
     * on `draftYear = seasonYear`, a column only this function writes, so its predicate matched
     * 0 rows for every year and would even if something enqueued it (nothing does) and Redis
     * were configured (the worker disables itself without it).
     *
     * ⚠ IT DOES NOT BLANKET-GRADUATE THE 335. It graduates only prospects it can MATCH to a real
     * CFBD draft pick; the rest keep their existing status. The count that moves is therefore
     * the drafted subset, not the eligible cohort.
     *
     * BLAST RADIUS MEASURED BEFORE WIRING, not assumed: `DevyRights` holds 0 rows, and a scan of
     * all 1,153 rosters found ZERO referencing a devy player by id or by sleeperId. No league
     * holds a devy asset, so retiring a drafted prospect cannot remove anything anyone owns.
     * That is why this is safe to schedule now rather than being a migration-shaped decision.
     */
    /*
     * ⚠ RUNWAY AND CADENCE, BECAUSE THIS PHASE IS NOT BUDGET-AWARE INTERNALLY. Its siblings take
     * the budget and stop politely mid-slice; `classifyDraftStatus` does not — it pulls the whole
     * Sleeper NFL index (~5MB) and walks the entire devy pool in one pass. Starting it with a
     * thin remainder is how this handler reaches the platform's 300s edge cut and returns a 502,
     * which loses every phase's result, not just this one. 60s is deliberately generous next to
     * devyHeadshotRefresh's 20s: that phase can stop between items and this one cannot.
     *
     * ⚠ AND ONCE A DAY, NOT EVERY SIX HOURS. Draft status changes a handful of times a YEAR — the
     * draft, declarations, undrafted signings. Re-running it every tick would spend a full Sleeper
     * index fetch and a full-pool walk to discover nothing four times a day. The marker is the
     * same `sportsDataCache` convention the pool and stats phases already gate on.
     */
    const DRAFT_STATUS_MIN_RUNWAY_MS = 60_000
    const DRAFT_STATUS_CADENCE_MS = 20 * 60 * 60 * 1000
    let devyDraftStatus: unknown = { skipped: 'deferred: run budget exhausted before phase start' }
    const draftStatusMarker = 'devy_draft_status_classify'
    let draftStatusDue = true
    try {
      const last = await prisma.sportsDataCache.findFirst({
        where: { cacheKey: draftStatusMarker },
        select: { createdAt: true },
        orderBy: { createdAt: 'desc' },
      })
      if (last && Date.now() - last.createdAt.getTime() < DRAFT_STATUS_CADENCE_MS) {
        draftStatusDue = false
        devyDraftStatus = { skipped: 'within cadence', lastRunAt: last.createdAt.toISOString() }
      }
    } catch {
      /* A marker we cannot read is not a reason to skip real work — fall through and run. */
    }

    if (!draftStatusDue) {
      /* already reported above */
    } else if (budget.exhausted() || budget.remainingMs() < DRAFT_STATUS_MIN_RUNWAY_MS) {
      deferredPhases.push('devyDraftStatus')
      devyDraftStatus = { skipped: 'no runway', remainingMs: budget.remainingMs() }
    } else if (!cfbdGate.allowed) {
      devyDraftStatus = cfbdReserved('devyDraftStatus')
    } else try {
      const { classifyDraftStatus } = await import('@/lib/devy-classification')
      devyDraftStatus = await classifyDraftStatus(new Date().getFullYear())
      /*
       * ⚠ UPSERT, NOT CREATE — `cacheKey` is the model's @id, so a second run would collide.
       * And `expiresAt` has no default, so it must be set on both branches. Both of those were
       * wrong in the first draft of this block and would have thrown on the very first repeat
       * fire, turning a working phase into a logged error every tick.
       */
      const draftStatusExpiry = new Date(Date.now() + DRAFT_STATUS_CADENCE_MS * 2)
      await prisma.sportsDataCache
        .upsert({
          where: { cacheKey: draftStatusMarker },
          update: { data: toPrismaJsonInput(devyDraftStatus), expiresAt: draftStatusExpiry },
          create: {
            cacheKey: draftStatusMarker,
            data: toPrismaJsonInput(devyDraftStatus),
            expiresAt: draftStatusExpiry,
          },
        })
        .catch(() => {
          /* The marker is a cadence hint, not the work. Failing to write it costs one extra
             run tomorrow, which is cheaper than failing a phase that already succeeded. */
        })
    } catch (classifyError) {
      // Maintenance must never fail the player import it rides along with.
      const message = classifyError instanceof Error ? classifyError.message : String(classifyError)
      console.error('[cron/import-players] devy draft-status classification failed:', message)
      devyDraftStatus = { error: message.slice(0, 200) }
    }

    // Devy intel metrics ride along here because this is a built, scheduled
    // player-data cron. The natural home, /api/devy/automation, is excluded
    // from the production build by scripts/vercel-next-build.cjs (route budget)
    // and would 404 forever.
    //
    // Bounded and draining oldest-enriched-first: ~1,700 devy players take about
    // 50s for a full pass, and this route shares a 300s budget with the import
    // above. 500 per run across four daily runs refreshes the whole board daily.
    //
    // Safe only because the intel model returns null for unevidenced fields —
    // before that it wrote a manufactured recruitingComposite to 991 players.
    /*
     * The four CFBD intel FEEDS, which fill the columns the enrichment below
     * then reasons over. Runs BEFORE it for that reason.
     *
     * ⚠ THESE HAD NEVER RUN. Reachable only via runFullDevySync (zero callers),
     * so in production every column they own was empty across all 1,718 rows:
     * usageOverall 0, ppaTotal 0, wepaTotal 0, returningProdPct 0,
     * teamSpRating 0, portalStatus 0. Same shape as ingestCFBDStats — correct
     * code, no scheduled caller — and the reason draftProjectionScore covered
     * only 812 of 1,718.
     *
     * Cheap on quota (8-11 season-wide provider calls, not per-team) but each
     * writes across TOP_CFB_TEAMS, so the module gates each feed on its own
     * cadence rather than redoing identical writes every six hours.
     */
    let devyIntelSources: unknown = { skipped: 'deferred: run budget exhausted before phase start' }
    if (budget.exhausted()) {
      deferredPhases.push('devyIntelSources')
    } else if (!cfbdGate.allowed) {
      devyIntelSources = cfbdReserved('devyIntelSources')
    } else try {
      const { refreshDevyIntelSources } = await import('@/lib/devy/devyIntelRefresh')
      devyIntelSources = await refreshDevyIntelSources(budget)
    } catch (intelError) {
      // Maintenance must never fail the player import it rides along with.
      const message = intelError instanceof Error ? intelError.message : String(intelError)
      console.error('[cron/import-players] devy intel sources failed:', message)
      devyIntelSources = { error: message.slice(0, 200) }
    }

    let devyIntel: Record<string, number> | { error: string } | { skipped: string; cfbdRemaining: number | null } = { enriched: 0, errors: 0 }
    // Guarded OUTSIDE the try on purpose: routing a deferral through the catch would report it as
    // `{ error: ... }`, turning "we ran out of time" into "enrichment failed" — the opposite of
    // what happened, and the kind of misreported state that sends someone debugging a healthy path.
    if (budget.exhausted()) {
      deferredPhases.push('devyIntel')
    } else if (!cfbdGate.allowed) {
      devyIntel = cfbdReserved('devyIntel')
    } else try {
      const { enrichDevyIntelMetrics } = await import('@/lib/devy-classification')
      const intel = await enrichDevyIntelMetrics({ limit: 500 })
      devyIntel = { enriched: intel.updated, errors: intel.errors.length }
    } catch (devyError) {
      // Maintenance must never fail the player import it rides along with.
      const message = devyError instanceof Error ? devyError.message : String(devyError)
      console.error('[cron/import-players] devy intel enrichment failed:', message)
      devyIntel = { error: message.slice(0, 200) }
    }

    /*
     * NFL draft picks keyed by COLLEGE athlete id: the link the C2C / Devy pipeline needs to move a
     * drafted college player to the NFL roster and to size the shortened rookie draft
     * (lib/devy/cfbdDraftPicksStore.ts). One CFBD call per draft year at most daily, behind the
     * same quota reserve as the other devy phases.
     */
    let cfbdDraftPicks: unknown = { skipped: 'deferred: run budget exhausted before phase start' }
    let nflDraftDeclarations: unknown = { skipped: 'no runway' }
    let nflDraftRosterMoves: unknown = { skipped: 'no runway' }
    let nflDevyGraduation: unknown = { skipped: 'no runway' }
    if (budget.exhausted()) {
      deferredPhases.push('cfbdDraftPicks')
    } else if (!cfbdGate.allowed) {
      cfbdDraftPicks = cfbdReserved('cfbdDraftPicks')
    } else try {
      const { refreshCfbdDraftPicks } = await import('@/lib/devy/cfbdDraftPicksStore')
      cfbdDraftPicks = await refreshCfbdDraftPicks()
    } catch (picksError) {
      const message = picksError instanceof Error ? picksError.message : String(picksError)
      console.error('[cron/import-players] CFBD draft picks failed:', message)
      cfbdDraftPicks = { error: message.slice(0, 200) }
    }
    if (budget.remainingMs() >= 45_000) {
      try {
        const { refreshNflDraftDeclarationTracker } = await import('@/lib/devy/nflDraftDeclarationTracker')
        nflDraftDeclarations = await refreshNflDraftDeclarationTracker()
      } catch (error) {
        console.error('[cron/import-players] NFL draft declarations failed:', error)
        nflDraftDeclarations = { error: true }
      }
    }
    // Roster moves only read cached evidence, so retries also run during provider quota pauses.
    if (budget.remainingMs() >= 35_000) {
      try {
        const { syncNativeFootballDraftPromotions } = await import('@/lib/league/collegePro/footballDraftPromotion')
        nflDraftRosterMoves = await syncNativeFootballDraftPromotions(() => budget.remainingMs() < 35_000)
      } catch (error) {
        console.error('[cron/import-players] NFL draft roster moves failed:', error)
        nflDraftRosterMoves = { error: true }
      }
    }
    /*
     * The same for a native football league that holds its college players itself (Devy, Campus to Canton): a drafted
     * prospect is matched to his NFL player, made ready to promote and his manager told (lib/devy/graduationSweep.ts).
     * The line above is only for a pro league paired with a separate college league. Stored rows only.
     */
    if (budget.remainingMs() >= 35_000) {
      const { withSyncJobRun } = await import('@/lib/production-health/syncJobRunTelemetry')
      nflDevyGraduation = await withSyncJobRun(
        { jobName: 'cron-nfl-devy-graduation', jobScope: 'NFL', trigger: 'cron' },
        async () => {
          const { graduateHeldRights } = await import('@/lib/devy/graduationSweep')
          return graduateHeldRights('NFL', { now: new Date(), deadlineAt: Date.now() + GRADUATION_MAX_MS })
        },
        (r) => ({
          rowsWritten: r.drafted + r.linked + r.promoted,
          warnings: [...(r.errors.length ? [`${r.errors.length} errors: ${r.errors[0]}`] : []), ...(r.complete ? [] : ['stopped at the time limit'])],
          metadata: { leagues: r.leagues, drafted: r.drafted, linked: r.linked, promoted: r.promoted, blocked: r.blocked, notified: r.notified, waiting: r.waiting },
        }),
      ).catch((err: unknown) => ({
        error: err instanceof Error ? err.message.slice(0, 160) : 'nfl devy graduation failed',
      }))
    }

    /*
     * ── Sleeper player rows ───────────────────────────────────────────────
     *
     * ⚠ THE SEED SERVICE THAT WRITES THESE HAS NO CALLER. `SleeperPlayerSeedService`
     * is complete, correct and unreachable — no route, no cron, no script — so the
     * Sleeper-sourced `SportsPlayer` rows have never had a maintained refresh. That
     * is not an oversight to fix by calling it: its shape is `deleteMany` then
     * `createMany`, which on a live product means deleting every Sleeper player row
     * and rebuilding it, and there is no safe moment for that. `refreshSleeperPlayerRows`
     * upserts instead, and matches on `sleeperId` so it updates whichever externalId
     * format a row already carries rather than creating a second one.
     *
     * A phase, not the job: bounded per run, stalest first, and dropped whole when
     * the budget is gone.
     */
    let sleeperRows: unknown = { skipped: true }
    if (!dryRun && wantsNfl && budget.exhausted()) {
      deferredPhases.push('sleeperRows')
    } else if (!dryRun && wantsNfl) {
      try {
        const { refreshSleeperPlayerRows } = await import('@/lib/sleeper/refreshSleeperPlayerRows')
        sleeperRows = await refreshSleeperPlayerRows({
          sport: 'NFL',
          /*
           * Sized against how long a full pass takes, not picked round. Sleeper
           * lists roughly 11.4k NFL players and this cron fires every 6 hours,
           * so 1,500 a run is four passes a day and a complete sweep inside two
           * — where 400 would have taken a week. The writes are serial single
           * updates, so 1,500 is a few tens of seconds, and the budget check
           * between rows is what actually bounds it if the run is already late.
           */
          limit: 1500,
          isExhausted: () => budget.exhausted(),
        })
      } catch (sleeperErr) {
        /* Enrichment must never fail the import it rides on. */
        sleeperRows = {
          error: sleeperErr instanceof Error ? sleeperErr.message.slice(0, 160) : 'sleeper row refresh failed',
        }
      }
    }

    /*
     * ⚠ AN ESPN LEAGUE COULD IMPORT PERFECTLY AND NAME NOBODY. Measured on the
     * first one ever imported: 252 draft facts and zero rows in the identity table
     * with `provider = 'espn'`, so Draft HQ rendered fourteen picks as
     * "(not yet mapped)". The import path cannot supply the names — `mRoster`
     * returned bare ids for that league, leaving a directory of `Player <id>`
     * placeholders with nothing to harvest.
     *
     * ESPN's per-athlete endpoint needs no credential and its ids ARE the fantasy
     * ids, verified against that board (4430737 -> Kyren Williams).
     *
     * ⚠ DRIVEN BY THE IDS WE HOLD, NOT ESPN'S CATALOGUE. The list endpoint reports
     * `pageCount: 21` and then serves the same first rows for every page, ignores
     * `offset`, and caps `limit` at 1000 — a first version walked it and wrote 994
     * athletes while reporting 20,874 seen. Asking about our own unknown ids is
     * both correct and far smaller: 252 across every imported ESPN league.
     */
    /*
     * Birthdays BEFORE the ESPN matcher, deliberately, and in the same tick.
     *
     * `matchProviderAthlete` refuses to link on a name alone and treats an agreeing
     * birthday as near decisive. ESPN's athlete document supplies a birthday and
     * nothing else — no position, no team — so with `Player.birthDate` empty the
     * first production run refused all 157 candidates it looked at. Running this
     * first means the birthdays it writes are available to the matcher immediately
     * rather than a tick later.
     */
    let canonicalBirthdays: unknown = { skipped: true }
    if (!dryRun && wantsNfl && budget.exhausted()) {
      deferredPhases.push('canonicalBirthdays')
    } else if (!dryRun && wantsNfl) {
      try {
        const { backfillCanonicalBirthdays, promoteSleeperBirthdays } = await import(
          '@/lib/player-identity/backfillCanonicalBirthdays'
        )
        /*
         * SLEEPER FIRST, and it may correct: a canonical player's Sleeper identity IS Sleeper's player,
         * so Sleeper's birthday is his by id. TheSportsDB then only fills players Sleeper sent none for
         * — its dates put Justin Jefferson, Josh Allen and Kyler Murray on the wrong birthday and the
         * ESPN linker (next phase) refused all three. See `promoteSleeperBirthdays`.
         */
        const sleeper = await promoteSleeperBirthdays({ sport: 'NFL', isExhausted: () => budget.exhausted() })
        const thesportsdb = await backfillCanonicalBirthdays({
          sport: 'NFL',
          isExhausted: () => budget.exhausted(),
        })
        canonicalBirthdays = { sleeper, thesportsdb }
      } catch (dobErr) {
        /* Enrichment must never fail the import it rides on. */
        canonicalBirthdays = {
          error: dobErr instanceof Error ? dobErr.message.slice(0, 160) : 'birthday backfill failed',
        }
      }
    }

    let espnIdentities: unknown = { skipped: true }
    if (!dryRun && wantsNfl && budget.exhausted()) {
      deferredPhases.push('espnIdentities')
    } else if (!dryRun && wantsNfl) {
      try {
        const { ingestEspnAthleteIdentities } = await import('@/lib/espn/ingestEspnAthleteIdentities')
        espnIdentities = await ingestEspnAthleteIdentities({
          maxPlayers: 300,
          isExhausted: () => budget.exhausted(),
        })
      } catch (espnErr) {
        /* Enrichment must never fail the import it rides on. */
        espnIdentities = {
          error: espnErr instanceof Error ? espnErr.message.slice(0, 160) : 'espn identity ingest failed',
        }
      }
    }

    /*
     * Fleaflicker / MFL -> Sleeper id bridge, filled from the FantasyCalc values already cached in
     * Postgres (no provider call). The Player Finder reads those leagues only through this bridge
     * (bridgedRosterIds.ts); left unscheduled, the columns stay empty and the leagues stay unread —
     * the "scheduled writer is the part that is easy to skip" rule from CLAUDE.md.
     */
    let identityBridge: unknown = { skipped: true }
    if (!dryRun && wantsNfl && budget.exhausted()) {
      deferredPhases.push('identityBridge')
    } else if (!dryRun && wantsNfl) {
      try {
        const { bridgeIdentityMapFromFantasyCalcCache } = await import('@/lib/player-identity/fantasyCalcIdentityBridge')
        identityBridge = await bridgeIdentityMapFromFantasyCalcCache({ isExhausted: () => budget.exhausted() })
      } catch (bridgeErr) {
        /* Enrichment must never fail the import it rides on. */
        identityBridge = {
          error: bridgeErr instanceof Error ? bridgeErr.message.slice(0, 160) : 'identity bridge failed',
        }
      }
    }

    /*
     * 🛑 WHICH PHASES WERE DROPPED, RECORDED WHERE SOMEONE CAN READ IT LATER.
     *
     * The row above is written as soon as the IMPORT finishes — deliberately, so a run killed at
     * the 300s edge still leaves telemetry — which is also why it cannot carry a decision nothing
     * has made yet. So `deferredPhases` lived only in this response body, and the slow-tier
     * dispatcher echoes 1,500 characters of that body before cutting it off.
     *
     * Measured 2026-09-17, chasing exactly this: over 8 days of runs, `sync_job_runs` could not
     * say why 20 of 36 fires profiled nothing, because the phase outcome was persisted nowhere.
     * The rotation has its own heartbeat now; this is the same gap for the phases that remain.
     *
     * ⚠ AN UPDATE, NOT A SECOND ROW, and never fatal: a telemetry write that fails must not fail
     * an import that already succeeded.
     */
    if (telemetryRunId) {
      await prisma.syncJobRun
        .update({
          where: { id: telemetryRunId },
          data: {
            metadata: toPrismaJsonInput({
              teamCodeCounts: result.teamCodeCounts,
              skippedSports: result.skippedSports,
              staleFallbackApplied: result.staleFallbackApplied,
              pagedSeeds: result.pagedSeeds,
              seedCursors: result.seedCursors,
              injuryCleanup: result.injuryCleanup,
              // [] means "every phase ran", which is a different fact from a missing field.
              deferredPhases,
              sleeperNbaRows,
              sleeperNbaIdentities,
              // Before and after of every NFL stats link moved this run, which is also how to undo one.
              nflStatsLinks: identity?.statsLinks ?? null,
              budgetExhausted: budget.exhausted(),
              budgetElapsedMs: budget.elapsedMs(),
            }),
          },
        })
        .catch((telemetryError) => {
          console.error("[cron/import-players] phase telemetry update failed:", telemetryError)
        })
    }

    return NextResponse.json({
      ok: true,
      dryRun: false,
      imported: result.imported,
      // Named so a partial run is legible: a deferred phase is time, not failure.
      deferredPhases: deferredPhases.length ? deferredPhases : undefined,
      budgetExhausted: budget.exhausted(),
      budgetElapsedMs: budget.elapsedMs(),
      devyPool,
      devyStats,
      devyDraftStatus,
      devyIntelSources,
      devyIntel,
      cfbdDraftPicks,
      nflDraftDeclarations,
      nflDraftRosterMoves,
      nflDevyGraduation,
      sleeperRows,
      sleeperNbaRows,
      sleeperNbaIdentities,
      canonicalBirthdays,
      espnIdentities,
      identityBridge,
      sports: result.sports,
      identity,
      staleFallbackApplied: result.staleFallbackApplied,
      skippedSports: result.skippedSports,
      teamCodeCounts: result.teamCodeCounts,
      rowsSkippedByGuard: result.rowsSkippedByGuard,
      pagedSeeds: result.pagedSeeds,
      seedCursors: result.seedCursors,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error("[cron/import-players] failed:", message)
    return NextResponse.json(
      { ok: false, error: message.slice(0, 240), durationMs: Date.now() - startedAt },
      { status: 500 }
    )
  }
}

/**
 * 🛑 THE 240s BUDGET GATES ENTRY TO A PHASE AND NEVER BOUNDS THE PHASE ITSELF.
 * Measured 2026-09-07 from the slow-tier dispatcher, with that budget already in place:
 * `/api/cron/import-players ... FAIL HTTP 502 (300033ms)`. `budget.exhausted()` is checked BETWEEN
 * phases, so the last one admitted runs for as long as its provider calls take and carries the
 * request past the 300s platform edge on its own.
 *
 * Bounding the RESPONSE here rather than inside `handle` on purpose: this handler is ~600 lines of
 * phases, and threading a deadline through every one of them (and the modules they call, which
 * accept no signal) is a far larger change with far more ways to be subtly wrong.
 *
 * ⚠ WHY THIS DOES NOT LOSE TELEMETRY. Every phase records itself as it completes — `withSyncJobRun`
 * for the devy phases, an explicit `syncJobRun.create` for the importer — so phases finished before
 * the deadline have ALREADY written their rows. Only the in-flight phase is unrecorded, which is
 * correct: it did not finish. Its `running` row is what `/api/cron/reap-sync-runs` sweeps.
 *
 * ⚠ 200, NOT 5xx. A deferral is designed behaviour for a budgeted job, not a failure — the same
 * convention `import-stat-lines` already uses with `deferredForBudget`. Returning 5xx here would
 * make a job that is merely late read as broken.
 */
async function handleBoundedByEdge(req: NextRequest) {
  const startedAt = Date.now()
  const { result, overran } = await respondBeforeEdge<NextResponse | null>(
    (signal) => handle(req, signal),
    () => null,
    CRON_HARD_RESPONSE_MS,
    'import-players',
  )
  if (!overran && result) return result

  return NextResponse.json(
    {
      ok: true,
      deferredForBudget: true,
      note: 'stopped at the response deadline; completed phases recorded their own runs and the next fire continues',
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
