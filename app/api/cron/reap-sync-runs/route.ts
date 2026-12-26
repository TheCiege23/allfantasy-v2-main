import { playServerConfigured } from "@/lib/google-play/billingConfig"
import {maintainDraftResults} from '@/lib/draft-archive/ingestion/maintenance'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

import { requireCronAuth } from '../_auth'
import { purgeExpiredCache } from '@/lib/enrichment-cache'
import { refreshPrivateRelayRanges } from '@/lib/geo/privateRelayIngest'
import { prisma } from '@/lib/prisma'
import { pruneOrphanedLeagueSyncStates } from '@/lib/import-os/collector/pruneOrphanedSyncStates'
import { reapAllAbandonedRuns, recordSyncJobRun } from '@/lib/production-health/syncJobRunTelemetry'
import { pruneSyncJobRuns } from '@/lib/production-health/pruneSyncJobRuns'
import { runTradeAgentPass, type TradeAgentPassResult } from '@/lib/decision-os/trade/tradeAgentPass'
import { runComprehensiveBackgroundAnalysis, type TradeLearningPassResult } from '@/lib/comprehensive-trade-learning'
import { runTradeCalibrationPass, type TradeCalibrationPassResult } from '@/lib/trade-engine/calibrationPass'
import { runAnnualRenewalReminderPass, type RenewalReminderPassResult } from '@/lib/billing/annualRenewalReminders'
import { runProWeekEndingReminderPass, type ProWeekReminderPassResult } from '@/lib/referral/proWeekReminders'
import { runRetentionPasses, type RetentionPassResult } from '@/lib/billing/retentionPasses'
import { runRenewalFlagFillPass, type RenewalFillResult } from '@/lib/billing/renewalFlagFill'
import {
  runRelationshipRefreshPass,
  type RelationshipRefreshPassResult,
} from '@/lib/relationship-insights/relationshipRefreshPass'

/**
 * Heartbeat identity, read by PROBES in scripts/cron-freshness-check.mjs.
 *
 * ⚠ RECORDED WITH `recordSyncJobRun`, NEVER `withSyncJobRun`, AND THE DISTINCTION IS THE WHOLE
 * REASON THIS IS SAFE. The note below rules out `withSyncJobRun` because it calls `startRun`
 * first and `finishRun` later, so a sweep killed in between leaves behind the exact `running`
 * row this route exists to remove — a reaper that can orphan itself. `recordSyncJobRun` writes a
 * SINGLE already-terminal row, with startedAt and completedAt both set in one insert. There is no
 * window in which it can leave a `running` row, so the objection does not reach it.
 *
 * Worth having because the alternative was no monitoring at all: this sweep is what restores the
 * failed → very-stale escalation for every job that will never fire again, so a reaper that
 * silently stops firing takes the whole board's escalation with it and nothing says so.
 */
const JOB = 'cron-reap-sync-runs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
/*
 * 300, not 30, only for the nightly trade-agent pass below: the reap and the purge are unchanged and
 * still finish in seconds. Outside 03:00–10:59 UTC the pass returns at once and so does the route.
 */
export const maxDuration = 300

/** The trade-agent pass stops by here, leaving the platform's 300s kill well clear. */
const ROUTE_BUDGET_MS = 240_000
/** Below this, the trade-learning pass is skipped for the hour rather than run too short to finish a batch. */
const LEARNING_MIN_BUDGET_MS = 20_000
/** Below this, the calibration pass waits for the next hour; each of its steps is a bounded read. */
const CALIBRATION_MIN_BUDGET_MS = 10_000
/** Below this, the rivalry/drama refresh waits for the next hour; one league is a few bounded reads. */
const RELATIONSHIP_MIN_BUDGET_MS = 10_000

/**
 * GET /api/cron/reap-sync-runs
 *
 * Marks `SyncJobRun` rows stuck in `running` as `failed`, across every job name, then deletes a
 * bounded batch of expired `SportsDataCache` rows (see the note at the purge below).
 *
 * Runtime jobs share a best-effort sweep. This scheduled pass also closes abandoned runs
 * independently when regular job traffic stops, so monitoring still escalates those failures.
 *
 * DELIBERATELY NOT WRAPPED IN `withSyncJobRun`. The reaper is the thing that cleans up orphaned
 * `running` rows; instrumenting it would let it create the exact row it exists to remove, and a
 * reaper that can orphan itself is worse than no reaper. Its observability is this response body
 * and the GitHub Actions run log instead.
 */
/** A coarse, non-identifying class for a draft-maintenance failure (the message can name sources). */
function draftMaintenanceErrorKind(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  if (/inventory bound/.test(message)) return 'inventory_bound_exceeded'
  if (/timed? ?out|timeout|aborted/i.test(message)) return 'timeout'
  if (/prisma|database|P\d{4}/i.test(message) || (error instanceof Error && error.constructor.name.startsWith('Prisma'))) return 'database'
  return error instanceof Error ? `error:${error.name}` : 'non_error_thrown'
}

export async function GET(request: NextRequest) {
  if (!requireCronAuth(request)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }

  const startedAt = Date.now()
  const { available, reaped, cutoff } = await reapAllAbandonedRuns()

  // `reaped: 0` is ambiguous on its own — it reads the same for "nothing was stale" and "the
  // model was unreachable". Report which, so a silently blind sweep cannot pass for a clean one.
  if (!available) {
    return NextResponse.json(
      {
        ok: false,
        reaped: 0,
        cutoff,
        error: 'sync-job telemetry unavailable — the sweep could not run, this is NOT a clean zero',
      },
      { status: 503 },
    )
  }

  /*
   * The second sweep: expired `SportsDataCache` rows, which nothing deleted before 2026-09-17.
   * It rides here because this is the hourly housekeeping job, and it runs only past the guard
   * above — an unreachable telemetry model means an unreachable database.
   *
   * Its outcome never changes the reaper's: a purge that could not run is reported as a warning
   * (status `partial`, which the freshness check surfaces as a caveat) and in `cachePurge`, never
   * as a failed reap. Bounded inside `purgeExpiredCache` to 10s of this route's 30s.
   */
  const cachePurge = await purgeExpiredCache(prisma)
  const purgeWarnings =
    cachePurge.available || cachePurge.error === 'disabled' ? [] : [`cache purge: ${cachePurge.error ?? 'unavailable'}`]

  /*
   * The third job: Apple's iCloud Private Relay egress ranges, which let the VPN
   * gate PLACE a relay user by state instead of refusing them
   * (lib/geo/privateRelayRanges). Called every hour, acts at most once a day —
   * see lib/geo/privateRelayIngest for why it rides here (the cron schedule is
   * at its ceiling). Like the purge, its outcome is a warning, never a failed reap;
   * a failed refresh keeps the last good set, and the stored set retires itself
   * after 30 days without one, returning relay users to "blocked".
   */
  const privateRelay = await refreshPrivateRelayRanges().catch((err: unknown) => ({
    status: 'failed' as const,
    error: String((err as Error)?.message ?? err),
    keptFetchedAt: null,
  }))
  if (privateRelay.status === 'failed') purgeWarnings.push(`private relay ranges: ${privateRelay.error}`)

  /*
   * Sync-state rows left behind by deleted leagues (lib/import-os/collector/pruneOrphanedSyncStates).
   * Nothing else deletes them, and every health reader that counts state rows reported them as
   * leagues that had stopped updating. Same contract as the purge: a warning, never a failed reap.
   */
  const syncStatePrune = await pruneOrphanedLeagueSyncStates()
  if (!syncStatePrune.ran) purgeWarnings.push(`league sync-state prune: ${syncStatePrune.reason}`)

  /*
   * Retention for this table itself (lib/production-health/pruneSyncJobRuns, approved 2026-12-12):
   * 30 days for clean runs, 90 for failed or partial ones, never a job's newest row. 15s of the
   * route's budget. Same contract as the purge: a warning, never a failed reap.
   */
  const runPrune = await pruneSyncJobRuns(prisma)
  if (!runPrune.available && runPrune.error !== 'disabled') purgeWarnings.push(`sync_job_runs prune: ${runPrune.error ?? 'unavailable'}`)

  // Play refunds, consumption retries and renewals share this existing hourly slot.
  // The pass skips immediately until configured; failures remain visible in maintenance warnings.
  const playBilling = playServerConfigured()
    ? await import("@/lib/google-play/billingReconciliation").then(m => m.reconcileGooglePlayBilling(30_000)).catch(() => ({ failures: 1, refreshed: 0, voids: 0 }))
    : { skipped: true, failures: 0, refreshed: 0, voids: 0 }
  if (playBilling.failures) purgeWarnings.push("Google Play billing reconciliation needs a retry")

  // Recorded AFTER the `available` guard above, so an unreachable telemetry model cannot write a
  // clean-looking heartbeat for a sweep that never swept. The 503 path deliberately records
  // nothing: if the model is unreachable, this insert would fail anyway.
  //
  // ⚠ `rowsWritten` AND `rowsUpdated`, on this row and the two passes below. SyncJobRun has a
  // `rows_written` column and no `rows_updated` one; `rowsUpdated` is carried in metadata only
  // (syncJobRunTelemetry.ts header). Every health reader — productionHealthCore's `lastRows.written`,
  // the cron-freshness probes — reads the COLUMN, so a pass that reported its work only as
  // `rowsUpdated` showed `rows_written 0` on every run. Measured on the first two
  // cron-trade-learning rows in production, 2026-09-30: rows_written 0, metadata.rowsUpdated 500.
  await recordSyncJobRun(
    { jobName: JOB, trigger: 'cron' },
    { rowsWritten: reaped, rowsUpdated: reaped, warnings: purgeWarnings, metadata: { cutoff, cachePurge, privateRelay, syncStatePrune, runPrune } },
    Date.now() - startedAt,
  )

  /*
   * Annual-renewal reminders ride here too (2026-10), for the same ceiling reason: the notice
   * several states require 15–45 days before an annual plan auto-renews, promised in Terms 8.3.
   * Hourly is fine — one reminder per billing period, deduplicated in Stripe's own metadata
   * (lib/billing/annualRenewalReminders). AFTER the heartbeat, so it can never fail the reap,
   * and ahead of the budgeted passes below, because it is small and must not be starved.
   */
  const renewalReminders: RenewalReminderPassResult | { ran: false; reason: string } =
    await runAnnualRenewalReminderPass().catch((error) => ({
      ran: false as const,
      reason: error instanceof Error ? error.message.slice(0, 160) : 'the pass failed',
    }))

  /*
   * "Your free week of AF Pro ends tomorrow" for referral weeks (lib/referral/proWeekReminders) — same
   * reason to ride here, same shape: small, after the heartbeat, one notice per week keyed on the grant.
   */
  const proWeekReminders: ProWeekReminderPassResult | { ran: false; reason: string } =
    await runProWeekEndingReminderPass().catch((error) => ({
      ran: false as const,
      reason: error instanceof Error ? error.message.slice(0, 160) : 'the pass failed',
    }))

  /*
   * Retention (lib/billing/retentionPasses): the day-before "card still failing" notice, the
   * trial-ending email two days before the first charge, and the win-back note three days after a
   * cancellation. Same shape: small, after the heartbeat, one notice per case keyed on the row and date.
   */
  const retention: RetentionPassResult | { ran: false; reason: string } =
    await runRetentionPasses().catch((error) => ({
      ran: false as const,
      reason: error instanceof Error ? error.message.slice(0, 160) : 'the pass failed',
    }))

  // Whether each card plan renews, for the ones Stripe has not told us about yet (lib/billing/renewalFlagFill).
  const renewalFill: RenewalFillResult | { ran: false; reason: string } =
    await runRenewalFlagFillPass().catch((error) => ({
      ran: false as const,
      reason: error instanceof Error ? error.message.slice(0, 160) : 'the pass failed',
    }))

  /*
   * The nightly trade agent rides here (design step 9, 2026-09-27) because `cron-schedule.json` is at
   * its 60-job ceiling and docs/crons.md says to extend an existing handler first. It runs AFTER the
   * heartbeat above, so it can never delay or fail the reap, and a failure is reported beside the
   * reap's result, never as one. It records its own telemetry row (`cron-trade-agent`).
   */
  const tradeAgent: TradeAgentPassResult | { ran: false; reason: string } = await runTradeAgentPass({
    budgetMs: ROUTE_BUDGET_MS - (Date.now() - startedAt),
  }).catch((error) => ({ ran: false as const, reason: error instanceof Error ? error.message.slice(0, 160) : 'the pass failed' }))

  /*
   * The trade-learning writer rides here too (2026-09-30), for the same ceiling reason, AFTER the
   * agent so it only ever gets the budget the agent left. It is the only writer of
   * `TradeLearningInsight`, which four live AI paths read and which had never been written (see
   * runComprehensiveBackgroundAnalysis). Market values only — owner's ruling. Its own telemetry row
   * (`cron-trade-learning`) makes a stalled writer visible instead of an empty context looking fine.
   */
  const learningStartedAt = Date.now()
  const learningBudgetMs = ROUTE_BUDGET_MS - (learningStartedAt - startedAt)
  const tradeLearning: TradeLearningPassResult | { ran: false; reason: string } =
    learningBudgetMs < LEARNING_MIN_BUDGET_MS
      ? { ran: false as const, reason: `only ${Math.round(learningBudgetMs / 1000)}s of budget left` }
      : await runComprehensiveBackgroundAnalysis({ budgetMs: learningBudgetMs }).catch((error) => ({
          ran: false as const,
          reason: error instanceof Error ? error.message.slice(0, 160) : 'the pass failed',
        }))
  if ('valued' in tradeLearning) {
    try {
      await recordSyncJobRun(
        { jobName: 'cron-trade-learning', trigger: 'cron' },
        {
          // Every examined trade is written back (valued, or marked analyzed without values).
          rowsWritten: tradeLearning.valued + tradeLearning.refused,
          rowsUpdated: tradeLearning.valued + tradeLearning.refused,
          warnings: tradeLearning.error ? [tradeLearning.error] : [],
          metadata: { ...tradeLearning },
        },
        Date.now() - learningStartedAt,
      )
    } catch {
      // Telemetry for the learning pass must never fail the reap it rides.
    }
  }

  /*
   * The calibration cycle rides here last (2026-09-30): feedback calibration, drift detection and
   * the outcome-event backfill that the retired /api/internal/analyze-trades pipeline used to run
   * after valuing trades. Same trigger it had there — only when the learning pass valued something
   * or re-aggregated — so an idle hour costs nothing. Its own telemetry row (`cron-trade-calibration`)
   * carries each step's failure as a warning; none of it can fail the reap.
   */
  const calibrationStartedAt = Date.now()
  const calibrationBudgetMs = ROUTE_BUDGET_MS - (calibrationStartedAt - startedAt)
  const calibrationDue = 'valued' in tradeLearning && (tradeLearning.valued > 0 || tradeLearning.aggregated)
  const tradeCalibration: TradeCalibrationPassResult | { ran: false; reason: string } = !calibrationDue
    ? { ran: false as const, reason: 'nothing newly valued or aggregated' }
    : calibrationBudgetMs < CALIBRATION_MIN_BUDGET_MS
      ? { ran: false as const, reason: `only ${Math.round(calibrationBudgetMs / 1000)}s of budget left` }
      : await runTradeCalibrationPass({ budgetMs: calibrationBudgetMs }).catch((error) => ({
          ran: false as const,
          reason: error instanceof Error ? error.message.slice(0, 160) : 'the pass failed',
        }))
  if (tradeCalibration.ran) {
    try {
      await recordSyncJobRun(
        { jobName: 'cron-trade-calibration', trigger: 'cron' },
        {
          // The outcome backfill inserts one TradeOutcomeEvent per newly valued trade.
          rowsWritten: tradeCalibration.outcomesLogged ?? 0,
          rowsUpdated: tradeCalibration.outcomesLogged ?? 0,
          warnings: tradeCalibration.errors,
          metadata: { ...tradeCalibration },
        },
        Date.now() - calibrationStartedAt,
      )
    } catch {
      // Telemetry for the calibration pass must never fail the reap it rides.
    }
  }

  // Draft archive refresh rides the existing hourly pass after all earlier work.
  // Reserve response/telemetry time and do not start a source with insufficient headroom.
  const draftStartedAt = Date.now()
  const draftBudgetMs = ROUTE_BUDGET_MS - (draftStartedAt - startedAt)
  const draftMaintenance = draftBudgetMs < 140_000
    ? { ran: false as const, reason: 'insufficient remaining maintenance budget' }
    : await maintainDraftResults(Math.min(180_000, draftBudgetMs - 30_000)).catch((error: unknown) => ({
        ran: false as const, reason: 'draft maintenance failed',
        // 157 of 157 runs failed with only the line above to go on (2026-12-12). The message itself can
        // carry private source detail, so the row gets a CLASS, never the text.
        errorKind: draftMaintenanceErrorKind(error),
      }))
  try {
    await recordSyncJobRun({jobName:'draft-analysis-maintenance',sport:'NFL',provider:'sleeper',trigger:'cron'}, {
      rowsRead:'inventory' in draftMaintenance ? draftMaintenance.inventory : 0,
      rowsWritten:'ready' in draftMaintenance ? draftMaintenance.ready + draftMaintenance.partial : 0,
      warnings:'failed' in draftMaintenance && draftMaintenance.failed ? ['Some draft sources need evidence or retry'] : 'ran' in draftMaintenance && !draftMaintenance.ran && !('errorKind' in draftMaintenance) ? [draftMaintenance.reason] : [],
      errors:'errorKind' in draftMaintenance ? [`draft maintenance failed: ${draftMaintenance.errorKind}`] : [],
      metadata:{...draftMaintenance},
    },Date.now()-draftStartedAt)
  } catch {
    // Draft telemetry cannot fail the completed reap.
  }

  /*
   * The rivalry + drama writer rides here last (2026-10-01). It is the ONLY scheduled writer of
   * rivalry_records and drama_events, which the commissioner storyline/rivalry feeds read — both were
   * empty in production because nothing ran it. Change-driven (only leagues whose matchup facts moved),
   * window-gated, and it records its own telemetry row (`cron-relationship-refresh`).
   * Gets only the budget left after everything above, so it can never delay the reap. After the draft
   * upkeep, not before it: that one will not start with under 140s left and takes about 50s, while this
   * one uses every second it is given.
   */
  const relationshipBudgetMs = ROUTE_BUDGET_MS - (Date.now() - startedAt)
  const relationshipRefresh: RelationshipRefreshPassResult =
    relationshipBudgetMs < RELATIONSHIP_MIN_BUDGET_MS
      ? { ran: false as const, reason: `only ${Math.round(relationshipBudgetMs / 1000)}s of budget left` }
      : await runRelationshipRefreshPass({ budgetMs: relationshipBudgetMs }).catch((error) => ({
          ran: false as const,
          reason: error instanceof Error ? error.message.slice(0, 160) : 'the pass failed',
        }))

  return NextResponse.json({
    ok: true,
    reaped,
    cutoff,
    cachePurge,
    privateRelay,
    syncStatePrune,
    playBilling,
    renewalReminders,
    proWeekReminders,
    retention,
    renewalFill,
    tradeAgent,
    tradeLearning,
    tradeCalibration,
    relationshipRefresh,
    draftMaintenance,
  })
}
