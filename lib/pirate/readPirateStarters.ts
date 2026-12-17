import 'server-only'
import { prisma } from '@/lib/prisma'
import { resolveSleeperPlayers } from '@/lib/core-app/sleeperPlayerRefs'
import type { MirrorPlayer } from './sleeperMirror'

/** Only the selected week of the authorized league. Never price an old
 * lineup from today's roster, or from another league's scoring rules. */
export async function readPirateStarters(leagueId: string, seasonYear: number, week: number) {
  const rows = await prisma.leaguePlayerWeeklyScore.findMany({
    where: { leagueId, seasonYear, week, source: 'sleeper', isStarter: true, rosterId: { not: null } },
    select: { playerId: true, rosterId: true, points: true },
    orderBy: [{ points: 'desc' }, { playerId: 'asc' }],
  })
  const names = await resolveSleeperPlayers(rows.map(r => r.playerId), 'NFL')
  const starters = new Map<string, MirrorPlayer[]>()
  for (const row of rows) {
    const id = String(row.rosterId)
    const player = names.get(row.playerId)
    const team = starters.get(id) ?? []
    team.push({
      name: player?.name || (/^[A-Z]{2,4}$/.test(row.playerId) ? row.playerId + ' defense' : 'Player ' + row.playerId),
      position: player?.position ?? null, points: row.points,
    })
    starters.set(id, team)
  }
  return starters
}
