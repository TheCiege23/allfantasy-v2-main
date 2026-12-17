import { NextResponse } from 'next/server'
import { requireAgeConfirmedUser } from '@/lib/auth-guard'
import { constantTimeEqual } from '@/lib/http/machineCredential'
import { prisma } from '@/lib/prisma'
import { enqueue, parseBatch, readBatch, workerReady } from '@/lib/league-import/backgroundBatch'

export const dynamic = 'force-dynamic'
const reply = (data: object, status = 200) =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })

export async function GET(req: Request) {
  const auth = await requireAgeConfirmedUser()
  if (!auth.ok) return auth.response
  if (process.env.AF_BACKGROUND_IMPORTS !== '1') return reply({ enabled: false })
  const id = new URL(req.url).searchParams.get('id') ?? ''
  const [job, ready] = await Promise.all([readBatch(auth.userId, id), workerReady()])
  return reply({ enabled: true, ready, job })
}

export async function POST(req: Request) {
  const auth = await requireAgeConfirmedUser()
  if (!auth.ok) return auth.response
  if (process.env.AF_BACKGROUND_IMPORTS !== '1') return reply({ enabled: false }, 503)
  if (!req.headers.get('content-type')?.startsWith('application/json')) return reply({}, 415)
  const body = await req.json().catch(() => null)
  if (typeof body?.dismiss === 'string') {
    await prisma.$executeRaw`UPDATE af_import_batches SET dismissed = true WHERE owner_id = ${auth.userId}
      AND id = ${body.dismiss} AND finished_at IS NOT NULL`
    return reply({ ok: true })
  }
  const batch = parseBatch(body)
  if (!batch) return reply({}, 400)
  if (!await workerReady()) return reply({ ready: false }, 503)
  const job = await enqueue(auth.userId, batch)
  if (!job) return reply({ job: await readBatch(auth.userId) }, 409)
  return reply({ job }, 202)
}

// Read-only machine probe. Never refresh the lease worker's readiness here.
// A separate path keeps probe requests away from the commit handler during rollouts.
export async function PATCH(req: Request) {
  const secret = process.env.IMPORT_WORKER_SECRET?.trim()
  if (!secret || !constantTimeEqual('Bearer ' + secret, req.headers.get('authorization') ?? '')) {
    return reply({}, 403)
  }
  const [probe] = await prisma.$queryRaw<{ checked_at: Date }[]>`
    SELECT now() AS checked_at, EXISTS (SELECT 1 FROM af_import_batches LIMIT 1) AS queue_present,
      EXISTS (SELECT 1 FROM af_import_worker_health LIMIT 1) AS health_present`
  return reply({ mode: 'verify', checkedAt: probe.checked_at.toISOString(),
    enrollmentEnabled: process.env.AF_BACKGROUND_IMPORTS === '1' })
}
