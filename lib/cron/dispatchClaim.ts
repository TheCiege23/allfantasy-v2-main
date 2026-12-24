import { prisma } from '@/lib/prisma'

/**
 * The record of which daily cron jobs have been sent, kept for `scripts/cron-dispatch.mjs`.
 *
 * WHY THE WORKER KEEPS IT. `allfantasy-cron` redeploys on most cron changes and forgets everything it
 * knew: jobs still waiting on a schedule were never sent, and a daily one lost the day. A restarted
 * scheduler can only tell "not sent" from "sent" if the record outlives it, and it has no database
 * and no disk of its own. The worker it already calls has Postgres, so the dispatcher claims a job
 * here immediately before sending it.
 *
 * ONE ROW PER JOB PER FIRING in `SportsDataCache`, whose primary key makes the insert the claim: of
 * two schedulers alive during a deploy, exactly one gets it. The same table already holds the app's
 * other "sent once" records, and its expired rows are purged by `reap-sync-runs`.
 */
const PREFIX = 'cron-dispatch:v1:'
/** When claims started being kept. `createdAt` is the fact; the row is refreshed so it never expires. */
const SINCE_KEY = `${PREFIX}since`
const DAY_MS = 86_400_000
const CLAIM_TTL_MS = 3 * DAY_MS
const SINCE_TTL_MS = 90 * DAY_MS

export type DispatchClaimInput = {
  /** The cron path as registered, query string included. */
  path: string
  /** The minute the job was due. */
  slot: Date
  /** The dispatcher process asking. Its own repeat (a lost response) is answered "claimed" again. */
  owner: string
  /** A restarted scheduler asking about a firing it did not see. */
  catchup: boolean
}

export type DispatchClaimResult = { claimed: boolean; reason?: 'already-sent' | 'no-record' }

/** Throws when the database cannot answer: the dispatcher must never read "cannot tell" as either answer. */
export async function claimDispatch(input: DispatchClaimInput, now = new Date()): Promise<DispatchClaimResult> {
  if (input.catchup) {
    // A firing from before claims were kept is unclaimed whether or not it was sent. Leave it alone.
    const since = await prisma.sportsDataCache.findUnique({ where: { cacheKey: SINCE_KEY }, select: { createdAt: true } })
    if (!since || since.createdAt > input.slot) return { claimed: false, reason: 'no-record' }
  } else {
    const expiresAt = new Date(now.getTime() + SINCE_TTL_MS)
    await prisma.sportsDataCache.upsert({
      where: { cacheKey: SINCE_KEY },
      create: { cacheKey: SINCE_KEY, data: {}, expiresAt },
      update: { expiresAt },
    })
  }

  const cacheKey = `${PREFIX}${input.slot.toISOString()}:${input.path}`
  const { count } = await prisma.sportsDataCache.createMany({
    data: [{ cacheKey, data: { owner: input.owner, catchup: input.catchup }, expiresAt: new Date(now.getTime() + CLAIM_TTL_MS) }],
    skipDuplicates: true,
  })
  if (count === 1) return { claimed: true }

  const held = await prisma.sportsDataCache.findUnique({ where: { cacheKey }, select: { data: true } })
  const owner = (held?.data as { owner?: unknown } | null | undefined)?.owner
  return owner === input.owner ? { claimed: true } : { claimed: false, reason: 'already-sent' }
}
