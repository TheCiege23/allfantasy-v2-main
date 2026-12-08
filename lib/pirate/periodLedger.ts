import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'

type PeriodRoster = { leagueId: string; seasonId: string; week: number; rosterId: string }

export function piratePeriodRecordId(type: 'roster' | 'ranking', key: PeriodRoster): string {
  const hash = createHash('sha256').update(JSON.stringify([key.seasonId, key.week, key.rosterId])).digest('hex')
  return `pirate-${type}-${hash.slice(0, 40)}`
}

export function pirateRecordedPlayers(value: unknown): string[] {
  if (!value || typeof value !== 'object' || !('playerIds' in value) || !Array.isArray(value.playerIds)) return []
  return value.playerIds.filter((id): id is string => typeof id === 'string')
}

/** Ownership at the deadline, reconstructed from append-only roster membership. */
export async function pirateRosterAtLock(db: Prisma.TransactionClient, key: PeriodRoster, lockAt: Date) {
  const id = piratePeriodRecordId('roster', key)
  const existing = await db.redraftLeagueTransaction.findUnique({ where: { id }, select: { metadata: true } })
  if (existing) return pirateRecordedPlayers(existing.metadata)

  const playerRows = await db.redraftRosterPlayer.findMany({
    where: {
      rosterId: key.rosterId, addedAt: { lte: lockAt },
      OR: [{ droppedAt: null }, { droppedAt: { gt: lockAt } }],
    },
    select: { playerId: true },
  })
  const playerIds = [...new Set(playerRows.map((player) => player.playerId))].sort()
  const { leagueId, seasonId, rosterId, week } = key
  const captured = await db.redraftLeagueTransaction.upsert({
    where: { id },
    create: {
      id, leagueId, seasonId, rosterId, type: 'pirate_roster_at_lock',
      metadata: { week, lockAt: lockAt.toISOString(), playerIds },
    },
    update: {},
    select: { metadata: true },
  })
  return pirateRecordedPlayers(captured.metadata)
}
