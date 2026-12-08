import 'server-only'
import type { Prisma } from '@prisma/client'

type Seat = { id: string; platformUserId: string | null }
type Row = {
  transactionId: string
  tradeDate: Date | null
  week: number
  playersGiven: Prisma.JsonValue
  playersReceived: Prisma.JsonValue
  picksReceived: Prisma.JsonValue
  budgetGiven: number | null
  budgetReceived: number | null
  history: { sleeperUsername: string }
}

function players(value: Prisma.JsonValue): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0))].sort()
}

export function reconcileFantraxTradeRows(rows: readonly Row[], seats: readonly Seat[]) {
  const byOwner = new Map<string, string[]>()
  for (const seat of seats) {
    if (!seat.platformUserId) continue
    const ids = byOwner.get(seat.platformUserId) ?? []
    ids.push(seat.id)
    byOwner.set(seat.platformUserId, ids)
  }
  const byTrade = new Map<string, Row[]>()
  for (const row of rows) {
    if (!row.transactionId.startsWith('fantrax-csv:')) continue
    const parts = byTrade.get(row.transactionId) ?? []
    parts.push(row)
    byTrade.set(row.transactionId, parts)
  }
  return [...byTrade.values()].flatMap((parts) => {
    if (parts.length !== 2) return []
    const [a, b] = parts
    const first = byOwner.get(a.history.sleeperUsername)
    const second = byOwner.get(b.history.sleeperUsername)
    if (first?.length !== 1 || second?.length !== 1 || first[0] === second[0] || !a.tradeDate ||
      a.tradeDate.getTime() !== b.tradeDate?.getTime()) return []
    const aToB = players(a.playersGiven)
    const bToA = players(b.playersGiven)
    if (JSON.stringify(aToB) !== JSON.stringify(players(b.playersReceived)) ||
      JSON.stringify(bToA) !== JSON.stringify(players(a.playersReceived))) return []
    return [{
      id: a.transactionId,
      at: a.tradeDate.getTime(),
      week: a.week === b.week && a.week > 0 ? a.week : null,
      sides: [
        { from: first[0], to: second[0], players: aToB, picks: b.picksReceived, budget: a.budgetGiven === b.budgetReceived ? a.budgetGiven : null },
        { from: second[0], to: first[0], players: bToA, picks: a.picksReceived, budget: b.budgetGiven === a.budgetReceived ? b.budgetGiven : null },
      ],
    }]
  })
}

export async function readVerifiedFantraxTrades(
  db: Prisma.TransactionClient,
  bindingId: string,
  season: number,
  seats: readonly Seat[],
  range?: { gte: Date; lte: Date },
) {
  const rows = await db.leagueTrade.findMany({
    where: { platform: 'fantrax', season, history: { sleeperLeagueId: bindingId },
      transactionId: { startsWith: 'fantrax-csv:' }, tradeDate: range ?? { not: null } },
    orderBy: [{ tradeDate: 'desc' }, { id: 'asc' }],
    take: 4001,
    select: { transactionId: true, tradeDate: true, week: true, playersGiven: true, playersReceived: true,
      picksReceived: true, budgetGiven: true, budgetReceived: true, history: { select: { sleeperUsername: true } } },
  })
  // A partial export can split the two sides of a trade. Do not calculate counts from it.
  return rows.length > 4000 ? null : reconcileFantraxTradeRows(rows, seats)
}
