import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'

type Selection = Prisma.RedraftRosterPlayerCreateManyInput

/** One lease renewal and one season inventory read per bounded set of unique picks. */
export async function writeDraftSelections(
  seasonId: string,
  job: { sessionId: string; attempt: number },
  selections: Selection[],
) {
  if (new Set(selections.map(s => s.playerId)).size !== selections.length) throw new Error('Duplicate single-copy selection')
  const created = []
  for (let offset = 0; offset < selections.length; offset += 30) {
    const batch = selections.slice(offset, offset + 30)
    const ids = batch.map(row => row.playerId)
    const inserted = await prisma.$transaction(async tx => {
      // Use the same lock keys as single-row replays. Sort the actual lock keys
      // so overlapping workers cannot acquire them in opposite orders.
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(hashtext(${seasonId}), keys.k)
        FROM (
          SELECT DISTINCT hashtext(player) AS k
          FROM unnest(ARRAY[${Prisma.join(ids)}]::text[]) AS players(player)
          ORDER BY k
        ) AS keys`
      await tx.draftFinalization.update({
        where: { sessionId: job.sessionId, attempt: job.attempt, step: 'season', state: 'processing' },
        data: { nextAttempt: new Date(Date.now() + 300_000) },
      })
      const previous = await tx.redraftRosterPlayer.findMany({
        where: { playerId: { in: ids }, roster: { seasonId } },
        select: { playerId: true, rosterId: true, droppedAt: true },
      })
      // Never restore a dropped pick or duplicate a player traded to another team.
      const missing = batch.filter(row => !previous.some(p =>
        p.playerId === row.playerId && (p.rosterId === row.rosterId || !p.droppedAt)
      ))
      if (!missing.length) return []
      return tx.redraftRosterPlayer.createManyAndReturn({
        data: missing,
        select: { id: true, rosterId: true, playerId: true, slotType: true },
      })
    }, { timeout: 15000 })
    // SQL RETURNING order is unspecified. Preserve draft order for taxi placement.
    const byId = new Map(inserted.map(row => [row.playerId, row]))
    for (const id of ids) {
      const row = byId.get(id)
      if (row) created.push(row)
    }
  }
  return created
}
