/**
 * GET/POST /api/cron/sports-identity-health — runs the sports identity & image audit and stores it
 * for /admin to read.
 *
 * Schedule: every 6 hours (cron-schedule.json), an expression the slow-tier workflow already fires.
 * Crons are sent to the WORKER service, which is the point: the audit pages hundreds of thousands
 * of rows and the memory it leaves behind SIGKILLed the web server (see SportsIdentityHealthService).
 */
import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { requireCronAuth } from '@/app/api/cron/_auth'
import { withSyncJobRun } from '@/lib/production-health/syncJobRunTelemetry'
import { computeAndPersistSportsIdentityHealthSnapshot } from '@/lib/sports-reporting/SportsIdentityHealthService'

export const dynamic = 'force-dynamic'

/** Heartbeat identity. Must match PROBES in scripts/cron-freshness-check.mjs. */
const JOB = 'cron-sports-identity-health'

async function handle() {
  const startedAt = Date.now()
  try {
    const snapshot = await withSyncJobRun(
      { jobName: JOB, trigger: 'cron' },
      () => computeAndPersistSportsIdentityHealthSnapshot(),
      (s) => ({ rowsWritten: 1, rowsSkipped: 0, status: s.rows.length > 0 ? ('success' as const) : ('partial' as const) }),
    )
    return NextResponse.json({
      ok: true,
      generatedAt: snapshot.generatedAt,
      summary: snapshot.summary,
      durationMs: Date.now() - startedAt,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[cron/sports-identity-health] failed:', message)
    return NextResponse.json({ ok: false, error: message.slice(0, 240), durationMs: Date.now() - startedAt }, { status: 500 })
  }
}

export async function GET(req: NextRequest) {
  if (!requireCronAuth(req, 'CRON_SECRET')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return handle()
}

export async function POST(req: NextRequest) {
  if (!requireCronAuth(req, 'CRON_SECRET')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return handle()
}
