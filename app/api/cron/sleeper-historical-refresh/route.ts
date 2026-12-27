import { earlyRetries, retryDemand } from "@/lib/league-import/sleeper/SleeperSeasonEvidence"
import { NextResponse } from "next/server"

import { prisma } from "@/lib/prisma"
import { createRunBudget } from "@/lib/cron/runBudget"
import { mergeRotation, orderByStaleness } from "@/lib/league-import/rotationPolicy"
import {
  addMatchupSeasonCounters,
  emptyMatchupSeasonCounters,
} from "@/lib/league-import/sleeper/historicalRefreshCounters"
import { withSyncJobRun } from "@/lib/production-health/syncJobRunTelemetry"
import { followRenewedSleeperLeagues } from "@/lib/league-import/sleeper/followRenewedLeagues"
import { backfillTradeContexts, defaultTradeContextBackfillDeps, TRADE_CONTEXT_BACKFILL_MIN_RUNWAY_MS } from "@/lib/trade-market/tradeContextBackfill"
import { secretsMatch } from "@/lib/security/secretCompare"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 300

/**
 * GET /api/cron/sleeper-historical-refresh
 * Auth: `Authorization: Bearer ${CRON_SECRET}` (same pattern as the other decision-os crons).
 *
 * ── 🛑 STEP 1c: THE ORCHESTRATOR EXISTED AND NOTHING EVER RAN IT AGAIN ───────────────────────
 *
 * `syncSleeperHistoricalBackfillAfterImport` had exactly two callers: the import itself, and a
 * commissioner-only manual retry route with `cron: 0`. So a league imported in March held March's
 * history and nothing since — drafts, matchups, season state and (as of today) transactions all
 * frozen at the moment of import.
 *
 * ⚠ THIS COULD NOT HAVE BEEN SCHEDULED BEFORE THE GATES WERE FIXED, AND SCHEDULING IT WOULD HAVE
 * BEEN WORSE THAN LEAVING IT ALONE. Every sibling's completion gate used to test whether ROWS
 * EXISTED rather than whether the season was OVER. On a timer that converts "stale after import"
 * into "confidently reports the live season as finished, forever, on a schedule". Four gates were
 * repaired first; the fifth — `lib/dynasty-import/backfill-orchestrator.ts` — was found while
 * writing this route and repaired in the same change, because it is the one this cron would have
 * driven hardest.
 *
 * ── ⚠ WHAT THIS DELIBERATELY DOES NOT SOLVE ─────────────────────────────────────────────────
 *
 * Transactions for a given league are now fetched by up to three paths: this orchestrator (via
 * both the new transaction sibling AND `runDynastyBackfill`, which loops weeks of its own), and
 * `decision-os-activity-ingest`, which already pulls 18 transaction weeks daily for ≤40 leagues
 * into a DIFFERENT table (`DecisionOsImportedActivity`, not `TransactionFact`). With the gates
 * working each path only touches the season still being played, so the duplication is bounded —
 * but it is real, it is not free, and it is recorded here rather than discovered later. Collapsing
 * it means giving the orchestrator one fetch to share, which is a refactor and not this change.
 *
 * ── ⚠ COVERAGE, WITH THE ARITHMETIC RATHER THAN A CLAIM ─────────────────────────────────────
 *
 * Every 4 hours: 6 fires x <=60 leagues = 360 a day. Measured on production 2026-11-21, the
 * rotation holds about 770 Sleeper leagues, so it laps in roughly 2.1 days.
 *
 * The cap was 25 (150 a day) while the rotation was 199 leagues. By 2026-11-21 that was a lap of
 * over five days. Seven fires of 25 leagues on 2026-11-20/21 took 48 to 73 seconds each, about
 * 2 to 3 seconds a league, so 60 leagues is roughly 120 to 175 seconds against the 240s budget.
 * Weekly scores do not wait on this lap: the league sync writes them
 * (`currentSeasonMatchupFacts.ts`). This rotation sets how fresh brackets, drafts, transactions
 * and past seasons are.
 *
 * 🛑 AN EARLIER VERSION OF THIS HEADER SAID "a 543-league account laps in roughly eleven days".
 * That was wrong in a way worth keeping: 543 is one owner's Sleeper import HISTORY count from the
 * grounding packet, not the rotation. The rotation is leagues carrying a DynastyBackfillStatus
 * row — 199. Two plausible numbers for "how many leagues", and only one of them governs this job.
 *
 * ⚠ AND THE LAP GROWS LINEARLY WITH SIGNUPS, WHICH IS THE PART FREQUENCY CANNOT FIX.
 * lap = leagues / (LEAGUE_CAP * fires per day). The denominator is fixed; the numerator is the
 * user base. At 360/day: 2.1 days at 770 leagues, 2.8 at 1000, 5.6 at 2000. Hourly at this cap
 * would be 1440/day. So frequency
 * buys one order of magnitude and then stops — which is why the ordering below exists, and why
 * making each league cheaper matters more than firing more often.
 *
 * Bounds: two-bucket ordering (see `mergeRotation`), <=60 leagues a fire, 240s budget checked
 * BETWEEN leagues, per-league failure isolation, `SyncJobRun` telemetry.
 *
 * ⚠ THE PER-LEAGUE COST IS A MEASUREMENT OF SEVEN FIRES, NOT A GUARANTEE. If leagues get slower
 * the budget stops the fire between leagues and `skippedForTime` counts the rest, which are then
 * first in line next time. `leaguesRefreshed`, `skippedForTime` and `elapsedMs` are returned so
 * the cap can be tuned from real runs.
 */

/** Leagues per fire. Ordering is decided by `mergeRotation`, not by this constant. */
const LEAGUE_CAP = 60

/** Slots held for the least recently refreshed leagues: the same 60% share the cap of 25 gave them. */
const STARVED_SLOTS = 36

/**
 * 240s against the 300s platform ceiling, matching `CRON_RUN_BUDGET_MS`.
 *
 * ⚠ Checked BETWEEN leagues, never during one. A league started at 239s runs to completion past
 * the check — which is the point of the 60s of headroom, not padding.
 */
const REFRESH_BUDGET_MS = 240_000

/**
 * Kept back from the leagues for the trade-context step that runs after them.
 *
 * That step took "whatever the leagues left", which was nothing useful on 63 of the 72 fires to 2026-12-27,
 * with about 15,800 trades waiting. It stops starting work 15s from the end, so 35s gives it the 20s that
 * one full draw of 200 trades takes. A league not reached is first in line on the next fire.
 */
const TRADE_CONTEXT_RESERVE_MS = 35_000

/**
 * A league not refreshed within this window is STARVED and gets a reserved slot regardless of
 * whether anyone has opened it.
 *
 * Seven days is deliberately generous against a ~1.3-day lap: it should catch leagues the demand
 * ordering is genuinely neglecting, not fire for every league on a normal rotation. If the tail
 * routinely trips it, the cap or the frequency is wrong — not this number.
 */
const STARVATION_FLOOR_MS = 7 * 24 * 60 * 60_000

function isAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const auth = request.headers.get("authorization")
  const bearer = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : null
  return secretsMatch(secret, bearer)
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const summary = await withSyncJobRun(
    { jobName: "cron-sleeper-historical-refresh", provider: "sleeper", trigger: "cron" },
    async () => {
      const budget = createRunBudget(REFRESH_BUDGET_MS)

      /*
       * ── RENEWALS FIRST, AND BOUNDED (Guap 2026-10-12) ─────────────────────────────────────────
       * A Sleeper league renewed for a new season gets a NEW league id, and nothing ever looked
       * forward for it — see lib/league-import/sleeper/followRenewedLeagues.ts. In season no row is
       * `complete`, so this is one query and no Sleeper calls. From December on it asks each importer's
       * Sleeper account once per fire (≤40 calls) and imports up to 5 renewals, on this fire's budget.
       * A failure here is reported, never allowed to stop the refresh below.
       */
      const renewals = await followRenewedSleeperLeagues({ budget }).catch((e: unknown) => ({
        error: e instanceof Error ? e.message : String(e),
      }))

      /*
       * No stored cursor is needed in either bucket. `runDynastyBackfill` upserts the status row
       * at the START of every run, so refreshing a league is what makes it least stale, and the
       * ordering maintains itself.
       *
       * ── TWO BUCKETS: THE TAIL, AND THE LEAGUES PEOPLE ARE ACTUALLY LOOKING AT ─────────────
       *
       * Pure staleness ordering is fair in the only unit it can measure and wrong in the one
       * that matters — a league nobody has opened since June outranks the one its owner has
       * open right now. Pure demand ordering is worse: it would refresh the same few active
       * leagues forever and never reach the tail, and a drifting tail is invisible precisely
       * because nobody is looking at it.
       *
       * `mergeRotation` reserves a floor of slots for the starved bucket, gives the rest to
       * demand, and lets either donate unused slots to the other. See lib/league-import/
       * rotationPolicy.ts.
       */
      const starvedBefore = new Date(Date.now() - STARVATION_FLOOR_MS)
      /*
       * The queue is built from the leagues that EXIST. Status rows outlive a deleted league and
       * used to hold the front of the queue for good; see `orderByStaleness`.
       */
      const [eligibleLeagues, statusRows, demandRows] = await Promise.all([
        prisma.league.findMany({
          // `platformLeagueId` is a non-nullable String, so the empty string is the "unset" value.
          where: { platform: "sleeper", platformLeagueId: { not: "" } },
          select: { id: true, isDynasty: true },
        }),
        prisma.dynastyBackfillStatus.findMany({
          where: { provider: "sleeper" },
          select: { leagueId: true, updatedAt: true },
        }),
        /*
         * ⚠ `lastViewedAt: { not: null }` IS LOAD-BEARING, NOT TIDINESS. Postgres sorts NULLs
         * FIRST on DESC by default, so without it every never-viewed league would rank ahead of
         * every viewed one — the exact inversion of what this bucket is for, and it would look
         * like the ordering was simply not working rather than working backwards.
         */
        prisma.league.findMany({
          where: { platform: "sleeper", platformLeagueId: { not: "" }, lastViewedAt: { not: null } },
          orderBy: { lastViewedAt: "desc" },
          take: LEAGUE_CAP,
          select: { id: true },
        }),
      ])

      const eligibleLeagueIds = eligibleLeagues.map((l) => l.id)
      const refreshedAtByLeagueId = new Map(statusRows.map((r) => [r.leagueId, r.updatedAt]))
      const statusRowsWithoutLeague = statusRows.length - eligibleLeagueIds.filter((id) => refreshedAtByLeagueId.has(id)).length
      const starvedRows = orderByStaleness({ eligibleLeagueIds, refreshedAtByLeagueId, olderThan: starvedBefore })

      // Within the existing demand share reserve up to three daily retries,
      // six partial imports per four-hour cycle, and six stale active snapshots.
      // Use the last completed check, so budget-skipped leagues stay at the front.
      const now = Date.now()
      const due = await prisma.$queryRaw<Array<{ id: string; bucket: string }>>`
        WITH candidates AS (
          SELECT id, coalesce(settings->>'historicalBackfillCompletedAt','') AS checked,
            CASE WHEN settings->>'historicalBackfillStatus' = 'source_unavailable'
              OR (settings->>'historicalBackfillStatus' = 'partial' AND
                coalesce(settings->>'historicalBackfillCompletedAt','') < ${new Date(now - 86400000).toISOString()} AND
                settings->'sleeperHistoryCoverage'->'unavailableDraftSeasons'->0 IS NOT NULL)
              THEN 'provider'
              WHEN settings->>'historicalBackfillStatus' = 'partial' THEN 'partial'
              ELSE 'stale' END AS bucket
          FROM leagues WHERE platform='sleeper' AND "platformLeagueId" <> ''
            AND settings->>'historicalBackfillStatus' IN ('complete','partial','source_unavailable')
        ), ranked AS (
          SELECT *, row_number() OVER (PARTITION BY bucket ORDER BY checked, id) AS position
          FROM candidates WHERE checked < CASE bucket
            WHEN 'provider' THEN ${new Date(now - 86400000).toISOString()}
            WHEN 'partial' THEN ${new Date(now - 4 * 3600000).toISOString()}
            ELSE ${new Date(now - 12 * 3600000).toISOString()} END
        )
        SELECT id, bucket FROM ranked WHERE position <= CASE WHEN bucket='provider' THEN 3 ELSE 6 END
        ORDER BY CASE bucket WHEN 'provider' THEN 1 WHEN 'partial' THEN 2 ELSE 3 END, position
      `
      const provider = due.filter(r => r.bucket === 'provider').map(r => r.id)
      const partial = due.filter(r => r.bucket === 'partial').map(r => r.id)
      const overdue = due.filter(r => r.bucket === 'stale').map(r => r.id)
      const rotation = mergeRotation({
        starvedLeagueIds: starvedRows.slice(0, LEAGUE_CAP).map((r) => r.leagueId),
        demandLeagueIds: retryDemand(provider, [...partial, ...overdue, ...demandRows.map((r) => r.id)], eligibleLeagueIds),
        cap: LEAGUE_CAP,
        starvedReserve: STARVED_SLOTS,
      })

      /*
       * If NOTHING is starved and nothing has been viewed, fall back to the plain staleness
       * walk — otherwise a healthy, quiet system would do no work at all and the rotation would
       * silently stop rather than idle.
       */
      const stale =
        rotation.leagueIds.length > 0
          ? earlyRetries(rotation.leagueIds, due.map(r => r.id)).map((id) => ({ leagueId: id, updatedAt: refreshedAtByLeagueId.get(id) ?? null }))
          : orderByStaleness({ eligibleLeagueIds, refreshedAtByLeagueId }).slice(0, LEAGUE_CAP)

      if (stale.length === 0) {
        return {
          status: "success" as const,
          rowsRead: 0,
          rowsWritten: 0,
          leaguesConsidered: 0,
          leaguesRefreshed: 0,
          leaguesFailed: 0,
          skippedForTime: 0,
          metadata: { note: "No Sleeper leagues to refresh.", renewals },
        }
      }

      /* `stale` holds the rotation's order; a selected id that is not an eligible league is dropped. */
      const byId = new Map(eligibleLeagues.map((l) => [l.id, l]))
      const ordered = stale.map((s) => byId.get(s.leagueId)).filter((l): l is NonNullable<typeof l> => Boolean(l))

      const { syncSleeperHistoricalBackfillAfterImport } = await import(
        "@/lib/league-import/sleeper/SleeperHistoricalBackfillService"
      )

      let leaguesRefreshed = 0
      let leaguesFailed = 0
      let skippedForTime = 0
      let unavailableLeagues = 0
      let incompleteHistories = 0
      let providerRetriesAttempted = 0
      let partialRetriesAttempted = 0
      let staleRefreshesAttempted = 0
      const errors: string[] = []
      /*
       * Summed from each league's matchup sync, so the completion gate can be watched from the
       * cron log and the SyncJobRun row. See historicalRefreshCounters.ts.
       */
      const matchupSeasons = emptyMatchupSeasonCounters()

      for (const league of ordered) {
        if (budget.remainingMs() <= TRADE_CONTEXT_RESERVE_MS) {
          skippedForTime += 1
          continue
        }
        try {
          if (provider.includes(league.id)) providerRetriesAttempted++
          if (partial.includes(league.id)) partialRetriesAttempted++
          if (overdue.includes(league.id)) staleRefreshesAttempted++
          const startedAt = new Date().toISOString()
          const result = await syncSleeperHistoricalBackfillAfterImport({
            leagueId: league.id,
            isDynasty: Boolean(league.isDynasty),
            /*
             * NEVER force from a timer. `force` here means "refetch seasons we already hold",
             * and on a schedule that is precisely the vendor load the completion gates exist to
             * avoid. A human repairing one league passes it from the retry route.
             */
          })
          if (result?.transactions?.attempted && result.backfill) {
            const { readBackfillOutcome, backfillSettingsPatch } = await import('@/lib/league-import/backfillOutcome')
            const patch = backfillSettingsPatch(readBackfillOutcome(result), new Date().toISOString())
            await prisma.$executeRaw`
              UPDATE leagues SET settings = coalesce(settings, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb
              WHERE id = ${league.id} AND platform = 'sleeper'
              AND coalesce(settings->>'historicalBackfillStatus', '') <> 'pending'
              AND coalesce(settings->>'historicalBackfillStartedAt', '') < ${startedAt}
              AND coalesce(settings->>'historicalBackfillCompletedAt', '') < ${startedAt}
            `
          }
          addMatchupSeasonCounters(matchupSeasons, result?.matchups)
          /*
           * 🛑 THE SERVICE CATCHES ITS OWN BACKFILL ERROR and returns `backfill.success === false`
           * rather than throwing, so the catch below never saw it and a failed league counted as
           * refreshed — a fire where every backfill failed was recorded `success`, `ok: true`.
           */
          if (result?.backfill?.success === false && result.providerGap) {
            if (result.providerGap === 'league') unavailableLeagues++
            else incompleteHistories++
            continue
          }
          if (result?.backfill?.success === false) {
            leaguesFailed += 1
            if (errors.length < 5) {
              errors.push(`${league.id}: backfill failed: ${result.backfill.failureMessage ?? result.backfill.status}`)
            }
            continue
          }
          leaguesRefreshed += 1
        } catch (e) {
          // Per-league isolation: one bad league must not end the rotation for the rest.
          leaguesFailed += 1
          if (errors.length < 5) {
            errors.push(`${league.id}: ${e instanceof Error ? e.message : String(e)}`)
          }
          /*
           * A league that throws before `runDynastyBackfill` stamps its status row would stay the
           * oldest in the queue and take a slot on every fire. Send it to the back; it is tried
           * again on the next lap.
           */
          try {
            await prisma.dynastyBackfillStatus.updateMany({
              where: { leagueId: league.id, provider: "sleeper" },
              data: { updatedAt: new Date() },
            })
          } catch {
            /* best effort: the failure itself is already counted above */
          }
        }
      }

      /*
       * TRADE CONTEXT FOR WHAT THE LIVE SYNC NEVER SAW (2026-11-22). The trades this rotation just wrote — and every
       * other history writer's — arrive with no situation attached; rebuild it from stored weekly rows on the time
       * held back for it (TRADE_CONTEXT_RESERVE_MS). Database only, no provider call. See lib/trade-market/tradeContextBackfill.ts.
       */
      const tradeContexts =
        budget.remainingMs() > TRADE_CONTEXT_BACKFILL_MIN_RUNWAY_MS
          ? await backfillTradeContexts(defaultTradeContextBackfillDeps(budget)).catch((e: unknown) => ({
              error: e instanceof Error ? e.message.slice(0, 160) : "failed",
            }))
          : { skipped: "no budget left" }

      return {
        status: leaguesFailed > 0 ? ("partial" as const) : ("success" as const),
        rowsRead: ordered.length,
        rowsWritten: leaguesRefreshed,
        providerGaps: unavailableLeagues + incompleteHistories,
        leaguesConsidered: ordered.length,
        leaguesRefreshed,
        leaguesFailed,
        skippedForTime,
        errors,
        oldestRefreshedAt: stale[0]?.updatedAt?.toISOString() ?? null,
        elapsedMs: budget.elapsedMs(),
        metadata: {
          leagueCap: LEAGUE_CAP,
          providerRetriesDue: provider.length,
          providerRetriesAttempted,
          partialRetriesDue: partial.length,
          partialRetriesAttempted,
          staleRefreshesAttempted,
          unavailableLeagues,
          incompleteHistories,
          leaguesFailed,
          skippedForTime,
          /* Watch these two: a fire that selects fewer than the cap while leagues are starved is the jam this replaced. */
          leaguesSelected: stale.length,
          leaguesStarved: starvedRows.length,
          statusRowsWithoutLeague,
          budgetMs: REFRESH_BUDGET_MS,
          remainingMs: budget.remainingMs(),
          matchupSeasons,
          renewals,
          tradeContexts,
        },
      }
    },
    (result) => ({
      status: result.status,
      rowsRead: result.rowsRead,
      rowsWritten: result.rowsWritten,
      rowsSkipped: result.skippedForTime + ('providerGaps' in result ? result.providerGaps ?? 0 : 0),
      errors: "errors" in result ? result.errors : undefined,
      metadata: result.metadata,
    }),
  )

  /*
   * ⚠ `ok` mirrors decision-os-activity-ingest (`ok: failed === 0`) and the SyncJobRun row carries
   * `partial`, as fantasy-os-exec-sync does — HTTP stays 200 because the fire itself ran. This was
   * a hard-coded `ok: true`, which hid every per-league failure from the scheduler's log.
   */
  return NextResponse.json({ ok: summary.leaguesFailed === 0, ...summary })
}
