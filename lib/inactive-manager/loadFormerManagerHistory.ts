import 'server-only'

import { prisma } from '@/lib/prisma'
import { isSeatPlaceholderUserId } from '@/lib/orphan-ai-manager/orphan-platform-ids'
import { playerIdSpaceFor, resolveTradePlayers } from '@/lib/decision-os/trade/tradePlayers'
import { FORMER_MANAGER_RELEASE_ACTION, type FormerManagerHistory } from './formerManagerProfile'

function record(input: unknown): Record<string, unknown> {
  return input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {}
}

export function summarizeFormerManagerHistory(input: {
  lineups: ReadonlyArray<{ week: number; starterIds: readonly string[] }>
  claims: ReadonlyArray<{ faabBid: number | null }>
  trades: ReadonlyArray<readonly string[]>
}): FormerManagerHistory | null {
  // Rows arrive newest first. Multiple edits to one lineup count once.
  const weeks = new Map<number, readonly string[]>()
  for (const lineup of input.lineups) if (lineup.starterIds.length && !weeks.has(lineup.week)) weeks.set(lineup.week, lineup.starterIds)
  const starters = new Map<string, number>()
  for (const ids of weeks.values()) for (const id of new Set(ids)) starters.set(id, (starters.get(id) ?? 0) + 1)
  const positions = new Map<string, number>()
  for (const trade of input.trades) {
    for (const p of new Set(trade.map(position => position.trim().toUpperCase()).filter(position => /^[A-Z0-9\/-]{1,12}$/.test(position)))) {
      positions.set(p, (positions.get(p) ?? 0) + 1)
    }
  }
  const bids = input.claims.flatMap(({ faabBid }) => faabBid != null && Number.isFinite(faabBid) && faabBid >= 0 ? [faabBid] : []).sort((a, b) => a - b)
  const preferredStarters = [...starters].filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 30).map(([id]) => id)
  const preferredTradePositions = input.trades.length >= 3 ? [...positions].filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([position]) => position) : []
  const middle = Math.floor(bids.length / 2)
  const medianBid = bids.length >= 2 ? (bids[middle]! + bids[Math.floor((bids.length - 1) / 2)]!) / 2 : null
  if (!preferredStarters.length && !preferredTradePositions.length && medianBid == null) return null
  return { lineupWeeks: weeks.size, preferredStarters, waiverClaims: input.claims.length, medianBid,
    completedTrades: input.trades.length, preferredTradePositions }
}

export async function loadFormerManagerHistory(
  league: { id: string; season: number; platform: string; sport: string },
  roster: { id: string; platformUserId: string },
): Promise<FormerManagerHistory | null> {
  if (roster.platformUserId !== 'orphan-' + roster.id) return null
  const [receipt, season] = await Promise.all([
    prisma.leagueAuditLog.findFirst({ where: { leagueId: league.id, entityId: roster.id, actionType: FORMER_MANAGER_RELEASE_ACTION },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { createdAt: true, metadata: true } }),
    prisma.redraftSeason.findUnique({ where: { leagueId_season: { leagueId: league.id, season: league.season } },
      select: { createdAt: true } }),
  ])
  const actor = record(receipt?.metadata).managerUserId
  if (!receipt || typeof actor !== 'string' || !actor || isSeatPlaceholderUserId(actor)) return null
  const createdAt = { lt: receipt.createdAt,
    gte: season?.createdAt ?? new Date(Date.UTC(league.season, 0, 1)) }
  const [lineups, claims, trades] = await Promise.all([
    prisma.afRosterMoveHistory.findMany({ where: { leagueId: league.id, rosterId: roster.id,
      actorUserId: actor, season: league.season, source: 'user_save', createdAt },
      select: { week: true, metadata: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 120 }),
    prisma.waiverClaim.findMany({ where: { leagueId: league.id, rosterId: roster.id, userId: actor,
      status: { notIn: ['cancelled', 'denied'] }, createdAt },
      select: { id: true, faabBid: true, metadata: true }, orderBy: { createdAt: 'desc' }, take: 80 }),
    prisma.afLeagueTrade.findMany({ where: { leagueId: league.id, proposerRosterId: roster.id,
      proposedByUserId: actor, status: 'processed', createdAt },
      select: { metadata: true, items: { where: { toRosterId: roster.id, itemType: 'player' }, select: { itemReference: true } } },
      orderBy: { createdAt: 'desc' }, take: 50 }),
  ])
  const submitted = trades.filter(row => record(row.metadata).source !== 'chimmy_autopilot')
  const ids = submitted.flatMap(row => row.items.flatMap(item => item.itemReference ? [item.itemReference] : []))
  const resolved = ids.length ? await resolveTradePlayers(ids, { sport: league.sport, space: playerIdSpaceFor(league) }).catch(() => new Map()) : new Map()
  return summarizeFormerManagerHistory({
    lineups: lineups.map(row => {
      const raw = record(row.metadata).starterIds
      return { week: row.week, starterIds: Array.isArray(raw) ? raw.filter((id): id is string =>
        typeof id === 'string' && id.length > 0 && id.length <= 128 && id !== '0') : [] }
    }),
    claims: claims.filter(row => record(row.metadata).source !== 'chimmy_autopilot'),
    trades: submitted.map(row => row.items.flatMap(item => {
      const info = item.itemReference ? resolved.get(item.itemReference) : undefined
      return info?.ok && info.position ? [info.position] : []
    })),
  })
}
