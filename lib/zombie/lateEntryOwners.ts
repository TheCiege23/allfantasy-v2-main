/**
 * Owners who took over a team after Week 9 of a season. The 2025 rules (pp. 17-19) start them in Gamma, the
 * entry level, the next season (see applyLateEntryPlacement in ./universeMovementPlan).
 *
 * The source is the reviewed replacement record seasonOperations writes when the commissioner assigns a
 * replacement: `kind: 'replacement'`, `payload.mustStartGamma` (startWeek > 9) and `payload.newUserId`.
 * Only a CURRENT owner counts: if a late replacement was itself replaced, the departed owner is not returning.
 */
import type { Prisma } from '@prisma/client'

type Db = { zombieOperationsRecord: Pick<Prisma.TransactionClient['zombieOperationsRecord'], 'findMany'> }

export async function loadLateEntryUserIds(
  db: Db, leagueIds: readonly string[], season: number, currentOwnerIds: readonly string[],
): Promise<Set<string>> {
  if (!leagueIds.length) return new Set()
  const rows = await db.zombieOperationsRecord.findMany({
    where: { scope: { in: leagueIds.map((id) => `l:${id}`) }, season, kind: 'replacement' },
    select: { payload: true },
  })
  const owners = new Set(currentOwnerIds)
  const late = new Set<string>()
  for (const row of rows) {
    const p = row.payload as { newUserId?: unknown; mustStartGamma?: unknown } | null
    if (p?.mustStartGamma === true && typeof p.newUserId === 'string' && owners.has(p.newUserId)) late.add(p.newUserId)
  }
  return late
}
