import { isImportBatchId } from '@/lib/league-import/importBatchId'
import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'

type Item = { sourceId: string; name: string; previouslyDeleted?: boolean }
type Provider = 'sleeper' | 'fantrax'
type Outcome = 'done' | 'exists' | 'needs-attestation' | 'not-found' | 'provider-unavailable' | 'failed' | 'unconfirmed'
type Batch = {
  id: string; owner_id: string; provider: Provider; items: Item[]; outcomes: Outcome[]
  lease_token: string | null; attempts: number; finished_at: Date | null
}
export function parseBatch(body: unknown) {
  if (!body || typeof body !== 'object') return null
  const { id, provider, items } = body as Record<string, unknown>
  if (provider !== 'sleeper' && provider !== 'fantrax') return null
  if (!isImportBatchId(id)) return null
  if (!Array.isArray(items) || !items.length || items.length > 250) return null
  const seen = new Set<string>()
  const safe: Item[] = []
  for (const item of items) {
    const key = item?.sourceId
    if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(key) ||
      ['__proto__','constructor','prototype'].includes(key) || seen.has(key)) return null
    if (typeof item.name !== 'string') return null
    seen.add(key)
    safe.push({ sourceId: key, name: item.name.slice(0, 180), previouslyDeleted: item.previouslyDeleted === true })
  }
  return { id, provider, items: safe }
}

export async function workerReady() {
  const rows = await prisma.$queryRaw<{ ok: boolean }[]>`
    SELECT seen_at > now() - interval '3 minutes' AS ok FROM af_import_worker_health`
  return rows[0]?.ok === true
}

export async function readBatch(owner: string, id = '') {
  const [job] = await prisma.$queryRaw<Batch[]>`
    SELECT * FROM af_import_batches WHERE owner_id = ${owner}
      AND ((${id} = '' AND NOT dismissed) OR id = ${id})
    ORDER BY (finished_at IS NULL) DESC, created_at DESC LIMIT 1`
  if (!job) return null
  const { provider, items, outcomes, finished_at, lease_token, attempts } = job
  return { id: job.id, provider, items, outcomes, finished: !!finished_at, active: !!lease_token, backingOff: !lease_token && attempts > 0 }
}

export async function enqueue(owner: string, input: NonNullable<ReturnType<typeof parseBatch>>) {
  await prisma.$executeRaw`INSERT INTO af_import_batches (id,owner_id,provider,items)
    VALUES (${input.id},${owner},${input.provider},${JSON.stringify(input.items)}::jsonb) ON CONFLICT DO NOTHING`
  return readBatch(owner, input.id)
}

export function classify(status: number, data: { code?: string; requiresAttestation?: boolean; existed?: boolean; skipped?: boolean; leagueId?: string; league?: { id?: string } }): Outcome {
  if (status >= 200 && status < 300) {
    if (data.existed || data.skipped) return 'exists'
    return data.leagueId || data.league?.id ? 'done' : 'unconfirmed'
  }
  if (data.requiresAttestation) return 'needs-attestation'
  if (status === 404) return 'not-found'
  if (status === 429 || status === 503) return 'provider-unavailable'
  if (status === 409 && data.code === 'LEAGUE_ALREADY_IMPORTED') return 'exists'
  if (status === 409 || status >= 500) return 'unconfirmed'
  return 'failed'
}

export const HEARTBEAT_INTERVAL_MS = 60_000

/**
 * Marks the worker alive, but only while this tick still owns a live lease. A lease that
 * expired, was taken over, or finished stops the heartbeat, so a hung provider call can keep
 * the worker looking healthy for at most the 10-minute lease, never indefinitely. The lease
 * itself is never extended here.
 */
export async function refreshLeaseHeartbeat(jobId: string, token: string) {
  const changed = await prisma.$executeRaw`UPDATE af_import_worker_health SET seen_at = now()
    WHERE EXISTS (SELECT 1 FROM af_import_batches WHERE id = ${jobId} AND lease_token = ${token}
      AND finished_at IS NULL AND due_at > now())`
  return changed > 0
}

/** Starts a periodic heartbeat; returns a stop function that is safe to call more than once. */
export function startLeaseHeartbeat(jobId: string, token: string, intervalMs = HEARTBEAT_INTERVAL_MS) {
  let stopped = false
  let inFlight = false
  const stop = () => {
    stopped = true
    clearInterval(timer)
  }
  const timer = setInterval(async () => {
    if (stopped || inFlight) return // never overlap a slow refresh with the next one
    inFlight = true
    try {
      if (!(await refreshLeaseHeartbeat(jobId, token))) stop()
    } catch {
      // One failed refresh is not a lost lease. Keep trying; the import itself is untouched.
    } finally {
      inFlight = false
    }
  }, intervalMs)
  ;(timer as { unref?: () => void }).unref?.()
  return stop
}

// One lease covers one provider call. Never keep a transaction open across the network.
type Canary = { batchId: string; owner: string; leagueId: string }

// Only server configuration selects the job. No request can supply a target.
export function importCanary(): Canary | null {
  if (process.env.AF_BACKGROUND_IMPORTS !== 'canary') return null
  const batchId = process.env.AF_IMPORT_CANARY_BATCH
  const owner = process.env.AF_IMPORT_CANARY_OWNER?.trim()
  const leagueId = process.env.AF_IMPORT_CANARY_LEAGUE
  if (!isImportBatchId(batchId) || !owner || !leagueId || !/^[0-9]{1,24}$/.test(leagueId)) return null
  return { batchId, owner, leagueId }
}

export async function tick(
  commit: (owner: string, provider: Provider, item: Item) => Promise<Response>,
  scope?: Canary | null,
) {
  if (!scope) {
    await prisma.$executeRaw`INSERT INTO af_import_worker_health (seen_at) VALUES (now())
      ON CONFLICT (singleton) DO UPDATE SET seen_at = now()`
    await prisma.$executeRaw`DELETE FROM af_import_batches WHERE finished_at < now() - interval '7 days'`
  }
  const token = randomUUID()
  const [job] = await prisma.$queryRaw<(Batch & { interrupted: boolean })[]>`
    WITH candidate AS (
      SELECT id, lease_token IS NOT NULL AS interrupted FROM af_import_batches
      WHERE finished_at IS NULL AND due_at <= now()
        AND (${!scope} OR (
          id = ${scope?.batchId ?? ''} AND owner_id = ${scope?.owner ?? ''}
          AND provider = 'sleeper' AND jsonb_array_length(items) = 1
          AND items->0->>'sourceId' = ${scope?.leagueId ?? ''}
          AND COALESCE(items->0->>'previouslyDeleted', 'false') = 'false'
          AND outcomes = '[]'::jsonb
        ))
      ORDER BY due_at FOR UPDATE SKIP LOCKED LIMIT 1
    )
    UPDATE af_import_batches b SET lease_token = ${token}, due_at = now() + interval '10 minutes'
    FROM candidate c WHERE b.id = c.id RETURNING b.*, c.interrupted`
  if (!job) return false
  if (scope && (job.id !== scope.batchId || job.owner_id !== scope.owner || job.provider !== 'sleeper' ||
      job.items.length !== 1 || job.items[0]?.sourceId !== scope.leagueId ||
      job.items[0]?.previouslyDeleted || job.outcomes.length !== 0)) return false
  const item = job.items[job.outcomes.length]
  // A crashed process may already have persisted the league. Continue with the next one,
  // leaving the ambiguous result for review instead of replaying the write.
  let result: Outcome = 'unconfirmed'
  if (!job.interrupted) {
    // A real import takes 3–5 minutes, longer than workerReady's 3-minute window. Without
    // this the worker reads as offline mid-import and new submissions get a 503.
    const stopHeartbeat = scope ? null : startLeaseHeartbeat(job.id, token)
    try {
      const response = await commit(job.owner_id, job.provider, item)
      result = classify(response.status, await response.json())
    } catch {
      result = 'unconfirmed'
    } finally {
      stopHeartbeat?.()
    }
  }
  if (result === 'provider-unavailable' && job.attempts < 2) {
    const seconds = job.attempts ? 60 : 10
    await prisma.$executeRaw`UPDATE af_import_batches SET lease_token = NULL,
      attempts = attempts + 1, due_at = now() + ${seconds} * interval '1 second'
      WHERE id = ${job.id} AND lease_token = ${token}`
    return true
  }
  const outcomes = [...job.outcomes, result]
  const done = outcomes.length === job.items.length
  await prisma.$transaction(async tx => {
    const changed = await tx.$executeRaw`UPDATE af_import_batches SET outcomes = ${JSON.stringify(outcomes)}::jsonb,
      lease_token = NULL, attempts = 0, due_at = now() + interval '350 milliseconds',
      finished_at = CASE WHEN ${done} THEN now() ELSE NULL END
      WHERE id = ${job.id} AND lease_token = ${token}`
    if (!changed || !done) return
    const ready = outcomes.filter(s => s === 'done' || s === 'exists').length
    const issues = outcomes.length - ready
    const sourceKey = 'league-import-batch-' + job.id
    await tx.platformNotification.upsert({
      where: { sourceKey }, update: {},
      create: {
        sourceKey, userId: job.owner_id, productType: 'app', type: 'import_complete', severity: 'info',
        title: issues ? 'League import needs attention' : 'League import complete',
        body: `${ready} of ${outcomes.length} leagues in AllFantasy.${issues ? ' Review ' + issues + ' in Import leagues.' : ''}`,
        meta: { batchId: job.id, href: '/import?batch=' + job.id, ready, issues },
      },
    })
  })
  return true
}
