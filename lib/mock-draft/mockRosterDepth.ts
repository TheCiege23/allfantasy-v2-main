import 'server-only'

import { playerIdSpaceFor, resolveTradePlayers, rosteredIdsOf } from '@/lib/decision-os/trade/tradePlayers'
import { readImportedPlayerMetadata } from '@/lib/league-import/importedPlayerMetadata'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { prisma } from '@/lib/prisma'

/** Identifies current league rosters and returns positions only. History and current assets stay separate. */
export async function readMockRosterDepth(leagueId: string, sport: string, platform: string) {
  const native = isNativePlatform(platform)
  if (!native && platform !== 'sleeper') return undefined
  const rosters = await prisma.roster.findMany({
    where: { leagueId }, select: { platformUserId: true, playerData: true },
  })
  const teams = rosters.flatMap((roster) => {
    const data = roster.playerData as { source_team_id?: unknown } | null
    const key = native ? roster.platformUserId : data?.source_team_id
    return typeof key === 'string' && key ? [{ key, data: roster.playerData, ids: rosteredIdsOf(roster.playerData) }] : []
  })
  const teamCounts = new Map<string, number>()
  for (const team of teams) teamCounts.set(team.key, 1 + (teamCounts.get(team.key) ?? 0))
  const uniqueTeams = teams.filter(({ key }) => teamCounts.get(key) === 1)
  const known = new Map<string, string>()
  if (!native) {
    for (const { ids, data } of uniqueTeams) {
      for (const id of ids) {
        const position = readImportedPlayerMetadata(data, platform, id)?.position
        if (position) known.set(id, position)
      }
    }
  }
  const missing = [...new Set(uniqueTeams.flatMap(({ ids }) => ids.filter((id) => !known.has(id))))].slice(0, 1500)
  const resolved = await resolveTradePlayers(missing, { sport, space: playerIdSpaceFor({ sport, platform }) })
  return Object.fromEntries(uniqueTeams.flatMap(({ ids, key }) => {
    const positions = ids.flatMap((id) => {
      const player = resolved.get(id)
      const position = known.get(id) ?? (player?.ok ? player.position : null)
      return position ? [position.toUpperCase()] : []
    })
    return positions.length ? [[key, positions] as const] : []
  }))
}
