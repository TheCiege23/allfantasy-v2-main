import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

import { requireCronAuth } from '../_auth'
import { claimDispatch } from '@/lib/cron/dispatchClaim'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const DAY_MS = 86_400_000

/**
 * POST { path, slot, owner, catchup, kind? } -> { ok: true, claimed, kind, reason? }
 *
 * Not a job: `scripts/cron-dispatch.mjs` calls it before sending a daily or six-hourly job, so it is not in
 * `cron-schedule.json`. See lib/cron/dispatchClaim.ts.
 */
export async function POST(req: NextRequest) {
  if (!requireCronAuth(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const path = typeof body?.path === 'string' ? body.path : ''
  const owner = typeof body?.owner === 'string' ? body.owner : ''
  const slot = new Date(typeof body?.slot === 'string' ? body.slot : '')
  // A dispatcher from before intraday jobs were recorded sends no kind, and only daily jobs.
  const kind = body?.kind === 'intraday' ? 'intraday' : 'daily'
  const age = Date.now() - slot.getTime()
  if (!path.startsWith('/api/') || path.length > 300 || !owner || owner.length > 64 || !(Math.abs(age) <= 2 * DAY_MS)) {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  }

  try {
    return NextResponse.json({ ok: true, ...(await claimDispatch({ path, slot, owner, catchup: body?.catchup === true, kind })) })
  } catch (err) {
    console.error('[cron/dispatch-claim] could not read or write the record:', err instanceof Error ? err.message.slice(0, 200) : err)
    return NextResponse.json({ ok: false, error: 'record unavailable' }, { status: 503 })
  }
}
