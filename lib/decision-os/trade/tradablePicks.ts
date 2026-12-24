import 'server-only'

import { prisma } from '@/lib/prisma'

/** Statuses under which a league's own season draft is still ahead. Anything else, or none, reads as drafted. */
const BEFORE_DRAFT = new Set(['pre_draft', 'drafting', 'setup'])

/**
 * The first season whose draft picks can still be traded.
 *
 * 🛑 `status: 'active'` ON A SAVED PICK DOES NOT MEAN UNUSED. Measured 2026-12-23: 676 Sleeper NFL leagues still hold
 * their 2026 picks as active, months after that draft. A suggestion must never offer one, so once the league has
 * drafted, only later seasons count.
 */
export function firstTradablePickSeason(league: { season: number; status: string | null }): number {
  return BEFORE_DRAFT.has(String(league.status ?? '').toLowerCase()) ? league.season : league.season + 1
}

export type TradablePick = { id: string; ownerId: string; originalRosterId: string; season: number; round: number }

/** Picks these teams own for drafts still ahead, soonest and highest first. An unreadable inventory is no picks. */
export async function loadTradablePicks(args: {
  leagueId: string; season: number; status: string | null; ownerIds: string[]; take?: number
}): Promise<TradablePick[]> {
  if (!args.ownerIds.length) return []
  const rows = await prisma.futureDraftPick.findMany({
    where: { leagueId: args.leagueId, currentOwnerId: { in: args.ownerIds }, status: 'active', pickSeason: { gte: firstTradablePickSeason(args) } },
    select: { id: true, currentOwnerId: true, originalRosterId: true, pickSeason: true, round: true },
    orderBy: [{ pickSeason: 'asc' }, { round: 'asc' }], take: args.take ?? 48,
  }).catch(() => [])
  return rows.map((row) => ({ id: row.id, ownerId: row.currentOwnerId, originalRosterId: row.originalRosterId, season: row.pickSeason, round: row.round }))
}
