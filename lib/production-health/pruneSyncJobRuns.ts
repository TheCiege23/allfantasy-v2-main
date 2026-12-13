import type { PrismaClient } from '@prisma/client'

/**
 * Retention for `sync_job_runs`, approved by the owner 2026-12-12 (work order §2f).
 *
 * Nothing deleted from this table before. Measured that day: 3.09 M rows since 2026-04-27, 2.9 GB,
 * the largest table in the database, and 1.77 M rows older than 30 days. The rule:
 *
 *   - success / skipped / no_work / waiting:   kept 30 days
 *   - failed / partial / timed_out:            kept 90 days (they are the ones anyone goes back for)
 *   - running:                                 never deleted here (the reaper closes those)
 *   - any other status:                        never deleted (an unknown status is not a verdict)
 *
 * 🛑 THE NEWEST ROW OF EVERY JOB IS NEVER DELETED, whatever its age. A job that runs monthly, or was
 * switched off, would otherwise lose its last row, and the freshness check would report "no rows for
 * job_name" (CONFIG) — a false alarm in place of a true "last ran 45 days ago". A row is eligible only
 * when a newer row of the same job exists.
 *
 * ⚠ ONE STATUS AT A TIME, OLDEST FIRST. `status = $1 AND started_at < $2 ORDER BY started_at` walks
 * `sync_job_runs_status_started_at_idx`: 87 ms for a 5,000-row batch in production. Matching every
 * status at once with `= ANY(...)` made the planner choose a sequential scan, 2.4 s per batch, and every
 * batch would have restarted that scan.
 *
 * ⚠ DELETED SPACE IS REUSED, NOT RETURNED. Autovacuum lets new rows fill the freed pages, so the table
 * stops growing; its size on disk does not drop without a VACUUM FULL, which locks the table.
 *
 * Runs from `/api/cron/reap-sync-runs` (hourly), bounded by `budgetMs`. At ~200k rows an hour the
 * backlog clears in under a day, then each run deletes roughly an hour's worth.
 * `SYNC_JOB_RUNS_PRUNE_DISABLED=true` turns it off.
 */

export const SYNC_JOB_RUN_RETENTION: ReadonlyArray<{ status: string; days: number }> = [
  { status: 'success', days: 30 },
  { status: 'skipped', days: 30 },
  { status: 'no_work', days: 30 },
  { status: 'waiting', days: 30 },
  { status: 'failed', days: 90 },
  { status: 'partial', days: 90 },
  { status: 'timed_out', days: 90 },
]

export const PRUNE_BATCH_SIZE = 5_000
export const PRUNE_BUDGET_MS = 15_000
const DAY_MS = 86_400_000

export type SyncJobRunPruneResult = {
  available: boolean
  deleted: number
  batches: number
  /** True when the budget stopped the prune, so eligible rows remain for the next run. */
  capped: boolean
  byStatus: Record<string, number>
  error?: string
}

type PrismaLike = Pick<PrismaClient, '$executeRaw'>

export async function pruneSyncJobRuns(
  prisma: PrismaLike,
  opts: { now?: Date; batchSize?: number; budgetMs?: number; clock?: () => number } = {},
): Promise<SyncJobRunPruneResult> {
  const out: SyncJobRunPruneResult = { available: true, deleted: 0, batches: 0, capped: false, byStatus: {} }
  if (String(process.env.SYNC_JOB_RUNS_PRUNE_DISABLED ?? '').toLowerCase() === 'true') {
    return { ...out, available: false, error: 'disabled' }
  }
  const now = opts.now ?? new Date()
  const batchSize = Math.max(1, Math.floor(opts.batchSize ?? PRUNE_BATCH_SIZE))
  const budgetMs = opts.budgetMs ?? PRUNE_BUDGET_MS
  const clock = opts.clock ?? Date.now
  const started = clock()

  try {
    for (const { status, days } of SYNC_JOB_RUN_RETENTION) {
      const cutoff = new Date(now.getTime() - days * DAY_MS)
      for (;;) {
        if (clock() - started >= budgetMs) {
          out.capped = true
          return out
        }
        const count = await prisma.$executeRaw`
          WITH doomed AS (
            SELECT r.id FROM sync_job_runs r
            WHERE r.status = ${status} AND r.started_at < ${cutoff}
              AND EXISTS (
                SELECT 1 FROM sync_job_runs n
                WHERE n.job_name = r.job_name AND n.started_at > r.started_at)
            ORDER BY r.started_at
            LIMIT ${batchSize})
          DELETE FROM sync_job_runs d USING doomed WHERE d.id = doomed.id`
        out.batches += 1
        out.deleted += count
        if (count > 0) out.byStatus[status] = (out.byStatus[status] ?? 0) + count
        // A short batch means this status has nothing more to give; move to the next one.
        if (count < batchSize) break
      }
    }
  } catch (err) {
    return { ...out, available: false, error: err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200) }
  }
  return out
}
