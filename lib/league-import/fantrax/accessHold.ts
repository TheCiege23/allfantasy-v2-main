/**
 * Fantrax can refuse the whole integration ("this api requires an api key"). The scheduled syncs would then ask the same
 * endpoint again for every league, every few minutes: about 2,000 refused requests a day, measured 2026-12-17. So one
 * refusal holds that endpoint for an hour, on every server, and the next request after that is the recovery check.
 *
 * Held per endpoint, because a refusal says nothing about the others. The shared half is an `automation_locks` row. If the
 * database cannot be read the request goes ahead: a hold may save calls, never stop a working import.
 */
const HOLD_MS = 60 * 60_000
/** How long one server trusts "not held" before it looks again. */
const RECHECK_MS = 60_000
const known = new Map<string, { until: number; checkedAt: number }>()

const endpointOf = (path: string) => path.replace(/^\//, '').split('?')[0]
const lockKeyOf = (endpoint: string) => `fantrax-denied:${endpoint}`
// Loaded on use: the module that calls this is also imported for its pure parsers.
const locks = async () => (await import('@/lib/prisma')).prisma.automationLock

export async function isFantraxHeld(path: string, now = Date.now()): Promise<boolean> {
  const endpoint = endpointOf(path)
  const last = known.get(endpoint)
  if (last && (last.until > now || now - last.checkedAt < RECHECK_MS)) return last.until > now
  let until = 0
  try {
    const row = await (await locks()).findUnique({ where: { lockKey: lockKeyOf(endpoint) }, select: { expiresAt: true } })
    until = row?.expiresAt.getTime() ?? 0
  } catch {
    /* fail open */
  }
  known.set(endpoint, { until, checkedAt: now })
  return until > now
}

export async function holdFantrax(path: string, now = Date.now()): Promise<void> {
  const endpoint = endpointOf(path)
  const until = now + HOLD_MS
  known.set(endpoint, { until, checkedAt: now })
  const [lockKey, expiresAt] = [lockKeyOf(endpoint), new Date(until)]
  try {
    await (await locks()).upsert({ where: { lockKey }, create: { lockKey, owner: 'fantrax-access', expiresAt }, update: { expiresAt } })
  } catch {
    /* this server still holds it */
  }
}

/** The syncs ask again soon after a hold ends. Until one has, the last answer we had still stands. */
const RETRY_GRACE_MS = 20 * 60_000

/**
 * Is Fantrax refusing to share leagues right now? For the import page, so it can say so before anyone types a league ID.
 *
 * It only reads the last refusal and never asks Fantrax. Nothing turns it off by hand: once Fantrax answers again the
 * hold stops being renewed and this goes false within the grace. A database that cannot be read says nothing is wrong.
 */
export async function isFantraxRefusingLeagues(now = Date.now()): Promise<boolean> {
  try {
    const row = await (await locks()).findUnique({ where: { lockKey: lockKeyOf('getLeagueInfo') }, select: { expiresAt: true } })
    return row != null && row.expiresAt.getTime() + RETRY_GRACE_MS > now
  } catch {
    return false
  }
}

export function resetFantraxHoldsForTests() {
  known.clear()
}
