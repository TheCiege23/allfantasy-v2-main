import { getAllPlayers } from '@/lib/sleeper-client'
import type { SleeperImportPayload } from './types'

type Labels = NonNullable<SleeperImportPayload['playerMap']>

/** NFL and NBA reuse the same numbers. Only the football path may consult
 * getAllPlayers, whose cached map has no sport key. */
export async function sleeperImportLabels(rawSport: string, ids: Set<string>): Promise<Labels> {
  const sport = rawSport?.trim().toUpperCase()
  const labels: Labels = {}
  if (!ids.size) return labels
  if (sport === 'NFL') {
    const players = await getAllPlayers()
    for (const id of ids) {
      const player = players[id]
      if (player) labels[id] = {
        name: player.full_name || [player.first_name, player.last_name].filter(Boolean).join(' '),
        position: player.position ?? '', team: player.team ?? '',
      }
    }
  } else if (sport === 'NBA') {
    const { prisma } = await import('@/lib/prisma')
    const rows = await prisma.sportsPlayer.findMany({
      where: { sport, source: 'sleeper', sleeperId: { in: [...ids] }, expiresAt: { gt: new Date() } },
      select: { sleeperId: true, name: true, position: true, team: true },
    })
    const seen = new Set<string>()
    for (const row of rows) {
      const id = row.sleeperId
      if (!id || !ids.has(id)) continue
      if (seen.has(id)) {
        delete labels[id]
        continue
      }
      seen.add(id)
      labels[id] = { name: row.name, position: row.position ?? '', team: row.team ?? '' }
    }
  }
  return labels
}
