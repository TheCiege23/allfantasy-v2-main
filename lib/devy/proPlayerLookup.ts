/**
 * NBA and NFL players by the id a native league's rosters use: a Rolling Insights id in the NBA, a Sleeper id in the NFL.
 * Names the player a prospect was matched to, and lets a commissioner find another one by name.
 */
import type { Prisma, PrismaClient } from '@prisma/client'

export type ProSport = 'NBA' | 'NFL'
export type ProPlayer = { id: string; name: string; position: string | null; team: string | null }
type Db = Pick<PrismaClient, 'playerIdentityMap'>

const SELECT = { sleeperId: true, rollingInsightsId: true, canonicalName: true, position: true, currentTeam: true } as const
const MOST_RESULTS = 12

async function find(db: Db, sport: ProSport, where: Prisma.PlayerIdentityMapWhereInput, take?: number): Promise<ProPlayer[]> {
  const rows = await db.playerIdentityMap.findMany({ where: { sport, ...where }, select: SELECT, orderBy: { canonicalName: 'asc' }, take })
  return rows.flatMap((r) => {
    const id = sport === 'NBA' ? r.rollingInsightsId : r.sleeperId
    return id ? [{ id, name: r.canonicalName, position: r.position, team: r.currentTeam }] : []
  })
}

export async function proPlayersById(db: Db, sport: ProSport, ids: ReadonlyArray<string | null>): Promise<Map<string, ProPlayer>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))]
  if (!wanted.length) return new Map()
  const players = await find(db, sport, sport === 'NBA' ? { rollingInsightsId: { in: wanted } } : { sleeperId: { in: wanted } })
  return new Map(players.map((p) => [p.id, p]))
}

/** Players on a team first: a commissioner correcting a match is almost always after a current player. */
export async function searchProPlayers(db: Db, sport: ProSport, query: string): Promise<ProPlayer[]> {
  const q = query.trim()
  if (q.length < 2) return []
  const named = {
    canonicalName: { contains: q, mode: 'insensitive' as const },
    ...(sport === 'NBA' ? { rollingInsightsId: { not: null } } : { sleeperId: { not: null } }),
  }
  const onTeam = await find(db, sport, { ...named, currentTeam: { not: null } }, MOST_RESULTS)
  if (onTeam.length >= MOST_RESULTS) return onTeam
  return [...onTeam, ...(await find(db, sport, { ...named, currentTeam: null }, MOST_RESULTS - onTeam.length))]
}
