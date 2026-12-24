import 'server-only'
import { prisma } from '@/lib/prisma'
import { isCompletedTrade } from '@/lib/league-import/transactionFinality'
import { snapshotImportedPlayerMetadata } from '@/lib/league-import/importedPlayerMetadata'
import { yahooProSport, type YahooProSport } from '@/lib/league-import/yahoo/yahooProSports'
import { resolveYahooProPlayerRefs } from '@/lib/league-import/yahoo/snapshot/yahooSnapshotPlayerIdResolver'

export type YahooTradePlayer = { name: string; position: string | null; team: string | null }

type Row = { rosterId: string | null; playerId: string | null; createdAt: Date; payload: unknown }

export function verifiedYahooTrade(rows: readonly Row[]) {
  if (!rows.length || rows.length > 100) return null
  const given = new Map<string, string>()
  const received = new Map<string, string>()
  const declared = new Set<string>()
  const playerMetadata = new Map<string, YahooTradePlayer>()
  const disputed = new Set<string>()
  for (const row of rows) {
    const data = row.payload as { status?: string; direction?: string; teamKeys?: string[]; immutableLifecycleSnapshot?: boolean; playerMetadata?: unknown } | null
    if (!data || data.immutableLifecycleSnapshot || !isCompletedTrade('yahoo', data.status ?? null)) return null
    if (Array.isArray(data.teamKeys)) for (const key of data.teamKeys) if (typeof key === 'string') declared.add(key)
    if (!row.playerId && !data.direction) continue
    if (!row.rosterId || !row.playerId || !['add', 'drop'].includes(data.direction ?? '')) return null
    const target = data.direction === 'add' ? received : given
    if (target.has(row.playerId) && target.get(row.playerId) !== row.rosterId) return null
    target.set(row.playerId, row.rosterId)
    const player = snapshotImportedPlayerMetadata([row.playerId], { [row.playerId]: data.playerMetadata })[row.playerId]
    if (player) {
      const known = playerMetadata.get(row.playerId)
      if (known && (known.name !== player.name || known.position !== player.position ||
        (known.team && player.team && known.team.toUpperCase() !== player.team.toUpperCase()))) disputed.add(row.playerId)
      else playerMetadata.set(row.playerId, { name: player.name, position: player.position, team: known?.team ?? player.team })
    }
  }
  if (!given.size || given.size !== received.size) return null
  const parties = new Set([...given.values(), ...received.values()])
  if (parties.size !== 2 || (declared.size && (declared.size !== parties.size || [...declared].some((id) => !parties.has(id))))) return null
  const assets = [...given].flatMap(([playerId, fromTeamId]) => {
    const toTeamId = received.get(playerId)
    return toTeamId && fromTeamId !== toTeamId ? [{ fromTeamId, toTeamId, asset: { kind: 'player' as const, playerId } }] : []
  })
  if (assets.length !== given.size || new Set(assets.map((row) => row.fromTeamId)).size !== 2) return null
  for (const playerId of disputed) playerMetadata.delete(playerId)
  return { assets, completedAt: Math.max(...rows.map((row) => row.createdAt.getTime())), playerMetadata }
}

type CompletedYahooTrade = NonNullable<ReturnType<typeof verifiedYahooTrade>>

/**
 * The trade with our own ids for its players, as a basketball, baseball or hockey roster stores them. The ledger keeps
 * Yahoo's keys on purpose (converting them would save old trades twice), and the trade boards for those sports
 * know a player only by the roster's id. Anyone not matched keeps his Yahoo key and his recorded name.
 */
async function withRosterIds(trade: CompletedYahooTrade, sport: YahooProSport): Promise<CompletedYahooTrade> {
  const refs = [...trade.playerMetadata].map(([id, player]) => ({ id, name: player.name, position: player.position ?? '', team: player.team ?? '' }))
  const { ids } = await resolveYahooProPlayerRefs(sport, refs)
  const own = (id: string) => ids.get(id) ?? id
  return {
    ...trade,
    assets: trade.assets.map((row) => ({ ...row, asset: { ...row.asset, playerId: own(row.asset.playerId) } })),
    playerMetadata: new Map([...trade.playerMetadata].map(([id, player]) => [own(id), player])),
  }
}

export async function readCompletedYahooTrade(leagueId: string, tradeId: string, sport?: string | null) {
  const rows = await prisma.transactionFact.findMany({ where: { leagueId, type: 'trade',
    payload: { path: ['yahooTransactionId'], equals: tradeId } },
    select: { rosterId: true, playerId: true, payload: true, createdAt: true }, take: 101 })
  const trade = verifiedYahooTrade(rows)
  const pro = yahooProSport(sport)
  return trade && pro ? withRosterIds(trade, pro).catch(() => trade) : trade
}
