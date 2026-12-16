import type { Prisma } from '@prisma/client'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import { isPirateLeague } from './rules'

/** A steal can exceed the cap temporarily; ordinary acquisitions cannot extend that overflow. */
export async function assertPirateAcquisitionCapacity(tx: Prisma.TransactionClient, leagueId: string, rosterId: string,
  batch?: { adds: string[]; drops: string[] },
) {
  const league = await tx.league.findUnique({ where: { id: leagueId },
    select: { leagueType: true, leagueVariant: true, sport: true, rosterSize: true, settings: true } })
  if (!league || !isPirateLeague(league)) return
  const limit = league.rosterSize && league.rosterSize > 0 ? league.rosterSize
    : resolveRedraftRosterConfig(String(league.sport), league.settings).maxRosterSize
  if (batch) {
    // The generic planner hasn't executed any writes yet. Count only real
    // outgoing memberships, and never spend one empty slot on multiple adds.
    const rows = await tx.redraftRosterPlayer.findMany({ where: { rosterId, droppedAt: null }, select: { playerId: true } })
    const live = new Set(rows.map(row => row.playerId))
    const adds = batch.adds.filter(id => !live.has(id))
    if (!adds.length) return
    if (new Set(adds).size !== adds.length) throw new Error('Duplicate Pirate acquisition in the same move.')
    const drops = new Set(batch.drops.filter(id => live.has(id)))
    if (rows.length - drops.size + adds.length <= limit) return
  } else {
    // Native transactions have already applied any verified matching drop.
    const count = await tx.redraftRosterPlayer.count({ where: { rosterId, droppedAt: null } })
    if (count < limit) return
  }
  throw new Error(`Pirate roster limit is ${limit}. Drop a player before acquiring another. No player is dropped automatically.`)
}
