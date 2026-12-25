import 'server-only'

/**
 * Position limits (lib/league/positionLimits.ts) on a trade, for both trade systems: the league trade engine,
 * whose teams are `Roster` rows, and native redraft trades, whose teams are `RedraftRoster` rows.
 *
 * Read against the rosters as they are now at every step it is asked, like the roster limit beside it: a waiver
 * add on Wednesday can make Sunday's offer too much. A failed read refuses nothing.
 */
import { prisma } from '@/lib/prisma'
import { hasPositionLimits, leaguePositionLimits, positionLimitBreach, positionLimitMessage } from '@/lib/league/positionLimits'
import { countedPlayerIds, positionLimitBreaches, type PositionLimitLeague } from '@/lib/league/positionLimitsServer'
import { isReserveRosterSlot } from '@/lib/redraft/rosterConfigResolver'
import { buildRosterLabelMap } from '@/lib/scoring-engine/resolveTeamLabels'

type TradePlayerItem = { itemType: string; itemReference?: string | null; fromRosterId: string; toRosterId: string }

/**
 * Why this trade cannot go ahead, or null. `actingRosterId` is the team making the move ("You would have…"); any
 * other team is named. Teams in `skip` are not judged yet: they name their own drops when they accept.
 */
export async function tradePositionLimitRefusal(input: {
  leagueId: string
  league: PositionLimitLeague
  rosters: ReadonlyArray<{ id: string; playerData: unknown }>
  items: ReadonlyArray<TradePlayerItem>
  drops?: Readonly<Record<string, readonly string[]>>
  actingRosterId?: string
  skip?: ReadonlySet<string>
}): Promise<string | null> {
  if (!hasPositionLimits(leaguePositionLimits(input.league))) return null
  try {
    const players = input.items.filter((item) => item.itemType === 'player' && item.itemReference)
    const moves = input.rosters
      .filter((roster) => !input.skip?.has(roster.id))
      .map((roster) => {
        const before = countedPlayerIds(roster.playerData)
        const leaving = new Set([
          ...players.filter((item) => item.fromRosterId === roster.id).map((item) => String(item.itemReference)),
          ...(input.drops?.[roster.id] ?? []),
        ])
        const arriving = players.filter((item) => item.toRosterId === roster.id).map((item) => String(item.itemReference))
        return { key: roster.id, before, after: [...before.filter((id) => !leaving.has(id)), ...arriving] }
      })
    const breaches = await positionLimitBreaches(input.league, moves, input.rosters.map((roster) => roster.playerData))
    if (breaches.size === 0) return null
    const own = input.actingRosterId ? breaches.get(input.actingRosterId) : undefined
    if (own) return positionLimitMessage(own)
    const [rosterId, breach] = [...breaches][0]!
    const names = await buildRosterLabelMap(input.leagueId).catch(() => new Map<string, string>())
    return positionLimitMessage(breach, names.get(rosterId) ?? 'The other team')
  } catch (error) {
    console.warn('[position-limits] trade check failed, allowing the trade', error instanceof Error ? error.message : error)
    return null
  }
}

/**
 * The same for a native redraft trade. Its season rows carry each player's position, so nothing is looked up.
 * Asked when the offer is made and when it is accepted; an agreed trade is not refused again after its review.
 */
export async function redraftTradePositionLimitRefusal(input: {
  leagueId: string
  rosterIds: readonly string[]
  assets: ReadonlyArray<{ assetType?: string | null; playerId?: string | null; fromRosterId: string; toRosterId: string }>
}): Promise<string | null> {
  try {
    const league = await prisma.league.findUnique({ where: { id: input.leagueId }, select: { sport: true, platform: true, settings: true } })
    const limits = leaguePositionLimits(league)
    if (!hasPositionLimits(limits)) return null
    const rosterIds = [...new Set(input.rosterIds)]
    const [rows, rosters] = await Promise.all([
      prisma.redraftRosterPlayer.findMany({
        where: { rosterId: { in: rosterIds }, droppedAt: null },
        select: { rosterId: true, playerId: true, position: true, slotType: true },
      }),
      prisma.redraftRoster.findMany({ where: { id: { in: rosterIds } }, select: { id: true, teamName: true, ownerName: true } }),
    ])
    const positionOf = new Map(rows.map((row) => [row.playerId, row.position]))
    const players = input.assets.filter((asset) => (asset.assetType ?? 'player') === 'player' && asset.playerId)
    for (const rosterId of rosterIds) {
      const held = rows.filter((row) => row.rosterId === rosterId && !isReserveRosterSlot(row.slotType))
      const leaving = new Set(players.filter((asset) => asset.fromRosterId === rosterId).map((asset) => asset.playerId))
      const breach = positionLimitBreach({
        sport: league?.sport,
        limits,
        before: held.map((row) => row.position),
        after: [
          ...held.filter((row) => !leaving.has(row.playerId)).map((row) => row.position),
          ...players.filter((asset) => asset.toRosterId === rosterId).map((asset) => positionOf.get(String(asset.playerId))),
        ],
      })
      if (!breach) continue
      const team = rosters.find((roster) => roster.id === rosterId)
      return positionLimitMessage(breach, team?.teamName?.trim() || team?.ownerName?.trim() || 'One team')
    }
    return null
  } catch (error) {
    console.warn('[position-limits] redraft trade check failed, allowing the trade', error instanceof Error ? error.message : error)
    return null
  }
}
