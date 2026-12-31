import type { Prisma } from '@prisma/client'
import type { SlotOrderEntry, TradedPickRecord } from '@/lib/live-draft-engine/types'


export class UnplacedPickError extends Error {}

export function assertPickFits(round: number, rounds: number, original: string, owner: string, seats: ReadonlyMap<string, string>) {
  if (!Number.isInteger(round) || round < 1 || round > rounds || !seats.has(original) || !seats.has(owner)) {
    throw new UnplacedPickError(`A traded round ${round} pick cannot be placed. Restore its round or resolve the missing team or owner before opening the draft.`)
  }
}

// Provider rows remain in their own ID space for future syncs. Only the session snapshot uses native seats.
export async function importedDraftRights(tx: Prisma.TransactionClient, leagueId: string, season: number, rounds: number,
  slots: SlotOrderEntry[], rosters: {id: string; platformUserId: string}[]): Promise<TradedPickRecord[]> {
  const rows = await tx.futureDraftPick.findMany({
    where: { leagueId, pickSeason: season, status: 'active' },
    select: { originalRosterId: true, currentOwnerId: true, round: true },
  })
  const traded = rows.filter(row => row.originalRosterId !== row.currentOwnerId)
  if (!traded.length) return []
  const teams = await tx.leagueTeam.findMany({ where: { leagueId },
    select: { id: true, externalId: true, claimedByUserId: true, platformUserId: true } })
  const { buildRosterIdResolver } = await import("@/lib/league/league-settings-draft-sync")
  const resolve = buildRosterIdResolver(rosters, teams)
  const map = new Map(teams.map(team => [team.externalId, resolve(team.id)]))
  const names = new Map(slots.map(slot => [slot.rosterId, slot.displayName]))
  const seen = new Set<string>()
  return traded.map(row => {
    const originalRosterId = map.get(row.originalRosterId) ?? ''
    const newRosterId = map.get(row.currentOwnerId) ?? ''
    const key = row.round + ':' + originalRosterId
    assertPickFits(row.round, rounds, originalRosterId, newRosterId, names)
    if (originalRosterId === newRosterId || seen.has(key)) throw new UnplacedPickError('Conflicting imported pick owners. Refresh the import and verify team assignments.')
    seen.add(key)
    return { round: row.round, originalRosterId, newRosterId, season: String(season),
      previousOwnerName: names.get(originalRosterId)!, newOwnerName: names.get(newRosterId)! }
  })
}
