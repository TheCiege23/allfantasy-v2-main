/**
 * Which manager made a trade, when the team has changed hands since (2026-12-24).
 *
 * A trade carries roster ids, and the writer credited each side to that roster's owner TODAY. Once a
 * team changed hands, the next sync credited its old trades to the new manager as well and left the
 * first record in place, so one side of a trade belonged to two managers. A team nobody took over read
 * as "trade lacks a verified manager" for the same reason.
 *
 * "Keep whoever was recorded first" is not enough. In one production league a team changed hands and
 * back, and the import happened while the temporary manager held it. So every sighting of a manager
 * running the roster counts, and the one closest to the trade wins.
 */
import { prisma } from '@/lib/prisma'
import type { NormalizedTradeFact } from './types'

/** Someone was seen running a roster: a claim or trade they made, or a sync that recorded them as its owner. */
export type RosterSighting = { rosterId: string; managerId: string; at: number }

/** One stored `LeagueTrade` row, with the manager its history belongs to. */
export type StoredTradeSide = {
  id: string
  managerId: string
  recordedAt: number
  transactionId: string
  partnerRosterId: number | null
  playersGiven: unknown
  playersReceived: unknown
  picksGiven: unknown
  picksReceived: unknown
}

const listKey = (value: unknown) => (Array.isArray(value) ? value.map(String).sort().join(',') : '')
const count = (value: unknown) => (Array.isArray(value) ? value.length : 0)

function sideKey(partner: number | null, given: unknown, received: unknown, picksGiven: number, picksReceived: number): string {
  return [partner ?? '', listKey(given), listKey(received), picksGiven, picksReceived].join('|')
}

/**
 * The roster each stored row is about. A row does not name its own roster, so it is matched on what that
 * side gave and received. A side that looks like another side of the same trade (a commissioner's
 * ten-team trade where most teams move nothing) matches nothing and is left alone.
 */
export function rostersOfStoredSides(trade: NormalizedTradeFact, stored: readonly StoredTradeSide[]): Map<string, StoredTradeSide[]> {
  const rosterIds = [...new Set(trade.rosterIds)].filter(Boolean)
  const rosterOf = new Map<string, string | null>()
  for (const rosterId of rosterIds) {
    const partner = Number(rosterIds.find((r) => r !== rosterId) ?? NaN)
    const key = sideKey(
      Number.isInteger(partner) ? partner : null,
      Object.entries(trade.drops ?? {}).filter(([, r]) => r === rosterId).map(([player]) => player),
      Object.entries(trade.adds ?? {}).filter(([, r]) => r === rosterId).map(([player]) => player),
      (trade.draftPicks ?? []).filter((p) => p.previousOwnerId === rosterId).length,
      (trade.draftPicks ?? []).filter((p) => p.ownerId === rosterId).length,
    )
    rosterOf.set(key, rosterOf.has(key) ? null : rosterId)
  }
  const sides = new Map<string, StoredTradeSide[]>()
  for (const row of stored) {
    if (row.transactionId !== trade.transactionId) continue
    const rosterId = rosterOf.get(sideKey(row.partnerRosterId, row.playersGiven, row.playersReceived, count(row.picksGiven), count(row.picksReceived)))
    if (rosterId) sides.set(rosterId, [...(sides.get(rosterId) ?? []), row])
  }
  return sides
}

/**
 * The manager who ran the roster when the trade was made: of the managers on record for this side and the
 * owner today, the one seen running it closest to the trade. With nothing on record there is only today's
 * owner to go by.
 */
export function managerAtTrade(args: {
  rosterId: string
  tradedAt: number
  recorded: readonly StoredTradeSide[]
  owner: string | undefined
  now: number
  sightings?: readonly RosterSighting[]
}): string | undefined {
  const candidates = new Set(args.recorded.map((r) => r.managerId))
  if (args.owner) candidates.add(args.owner)
  if (candidates.size <= 1) return [...candidates][0]
  const seen = [
    ...(args.sightings ?? []).filter((s) => s.rosterId === args.rosterId && candidates.has(s.managerId)),
    ...args.recorded.map((r) => ({ managerId: r.managerId, at: r.recordedAt })),
    ...(args.owner ? [{ managerId: args.owner, at: args.now }] : []),
  ]
  let best = seen[0]!
  for (const s of seen) if (Math.abs(s.at - args.tradedAt) < Math.abs(best.at - args.tradedAt)) best = s
  return best.managerId
}

export type TradeManagers = {
  /** The manager credited with this side, or undefined when nobody is known. */
  of: (transactionId: string, rosterId: string) => string | undefined
  /** Stored rows crediting the side to someone else. Filled only when sightings were read: without them, nothing is removed. */
  supersededRowIds: string[]
}

/** Read what is on record for these trades and settle each side's manager. */
export async function resolveTradeManagers(args: {
  platformLeagueId: string
  trades: readonly NormalizedTradeFact[]
  owners: ReadonlyMap<string, string>
  sightings?: readonly RosterSighting[]
  now?: number
}): Promise<TradeManagers> {
  const rows = args.trades.length === 0 ? [] : await prisma.leagueTrade.findMany({
    where: {
      platform: 'sleeper',
      transactionId: { in: args.trades.map((t) => t.transactionId) },
      history: { sleeperLeagueId: args.platformLeagueId },
    },
    select: {
      id: true, transactionId: true, partnerRosterId: true, createdAt: true,
      playersGiven: true, playersReceived: true, picksGiven: true, picksReceived: true,
      history: { select: { sleeperUsername: true } },
    },
  })
  const stored = new Map<string, StoredTradeSide[]>()
  for (const { history, createdAt, ...row } of rows) {
    const side = { ...row, managerId: history.sleeperUsername, recordedAt: createdAt.getTime() }
    stored.set(row.transactionId, [...(stored.get(row.transactionId) ?? []), side])
  }
  const now = args.now ?? Date.now()
  const managers = new Map<string, string>()
  const supersededRowIds: string[] = []
  for (const trade of args.trades) {
    const sides = rostersOfStoredSides(trade, stored.get(trade.transactionId) ?? [])
    for (const rosterId of new Set(trade.rosterIds)) {
      const recorded = sides.get(rosterId) ?? []
      const manager = managerAtTrade({
        rosterId, tradedAt: trade.created, recorded, owner: args.owners.get(rosterId), now, sightings: args.sightings,
      })
      if (!manager) continue
      managers.set(trade.transactionId + ':' + rosterId, manager)
      if (args.sightings) supersededRowIds.push(...recorded.filter((r) => r.managerId !== manager).map((r) => r.id))
    }
  }
  return { of: (transactionId, rosterId) => managers.get(transactionId + ':' + rosterId), supersededRowIds }
}
