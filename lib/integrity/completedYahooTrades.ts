import 'server-only'
import { prisma } from '@/lib/prisma'
import { isCompletedTrade } from '@/lib/league-import/transactionFinality'

type Row = { rosterId: string | null; playerId: string | null; createdAt: Date; payload: unknown }

export function verifiedYahooTrade(rows: readonly Row[]) {
  if (!rows.length || rows.length > 100) return null
  const given = new Map<string, string>()
  const received = new Map<string, string>()
  const declared = new Set<string>()
  for (const row of rows) {
    const data = row.payload as { status?: string; direction?: string; teamKeys?: string[]; immutableLifecycleSnapshot?: boolean } | null
    if (!data || data.immutableLifecycleSnapshot || !isCompletedTrade('yahoo', data.status ?? null)) return null
    if (Array.isArray(data.teamKeys)) for (const key of data.teamKeys) if (typeof key === 'string') declared.add(key)
    if (!row.playerId && !data.direction) continue
    if (!row.rosterId || !row.playerId || !['add', 'drop'].includes(data.direction ?? '')) return null
    const target = data.direction === 'add' ? received : given
    if (target.has(row.playerId) && target.get(row.playerId) !== row.rosterId) return null
    target.set(row.playerId, row.rosterId)
  }
  if (!given.size || given.size !== received.size) return null
  const parties = new Set([...given.values(), ...received.values()])
  if (parties.size !== 2 || (declared.size && (declared.size !== parties.size || [...declared].some((id) => !parties.has(id))))) return null
  const assets = [...given].flatMap(([playerId, fromTeamId]) => {
    const toTeamId = received.get(playerId)
    return toTeamId && fromTeamId !== toTeamId ? [{ fromTeamId, toTeamId, asset: { kind: 'player' as const, playerId } }] : []
  })
  if (assets.length !== given.size || new Set(assets.map((row) => row.fromTeamId)).size !== 2) return null
  return { assets, completedAt: Math.max(...rows.map((row) => row.createdAt.getTime())) }
}

export async function readCompletedYahooTrade(leagueId: string, tradeId: string) {
  const rows = await prisma.transactionFact.findMany({ where: { leagueId, type: 'trade',
    payload: { path: ['yahooTransactionId'], equals: tradeId } },
    select: { rosterId: true, playerId: true, payload: true, createdAt: true }, take: 101 })
  return verifiedYahooTrade(rows)
}
