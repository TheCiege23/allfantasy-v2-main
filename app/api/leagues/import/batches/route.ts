import { NextResponse } from 'next/server'
import { requireAgeConfirmedUser } from '@/lib/auth-guard'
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
