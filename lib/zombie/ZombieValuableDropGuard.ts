/**
 * Big drops, for a commissioner to look at. Review only: nothing here blocks, reverses or returns a drop.
 *
 * "Big" is the commissioner's own line (`ZombieLeagueConfig.dangerousDropThreshold`; blank or 0 = off), in
 * the league's own fantasy points: the player's average over the weeks this league has scored him this
 * season. Every Zombie sport has that number, and it is what he was worth HERE. A player scored fewer than
 * two weeks is left out rather than judged on one game. The value used to be a constant 0, so no drop could
 * ever reach any line.
 */
import { prisma } from '@/lib/prisma'
import { NATIVE_PLAYER_SCORE_SOURCE } from '@/lib/redraft/nativePlayerWeeklyScores'
import { getZombieLeagueConfig } from './ZombieLeagueConfig'

const DAY_MS = 86_400_000
/** How far back a drop stays on the list. */
export const BIG_DROP_WINDOW_DAYS = 14
const MIN_SCORED_WEEKS = 2

export interface DangerousDropFlag {
  leagueId: string
  /** The league roster (`Roster.id`) that dropped him. */
  rosterId: string
  playerId: string
  playerName: string | null
  /** Average points per scored week in this league, one decimal. */
  estimatedValue: number
  threshold: number
  droppedAt: Date
}

type Drop = { rosterId: string; playerId: string; at: Date }

/** Pure: which drops reach the line. The latest drop of a player by a team counts once. */
export function pickBigDrops(
  drops: readonly Drop[],
  weeklyPoints: ReadonlyArray<{ playerId: string; points: number }>,
  threshold: number,
): Array<Drop & { estimatedValue: number }> {
  const points = new Map<string, number[]>()
  for (const row of weeklyPoints) points.set(row.playerId, [...(points.get(row.playerId) ?? []), row.points])
  const latest = new Map<string, Drop>()
  for (const drop of drops) {
    const key = `${drop.rosterId}|${drop.playerId}`
    const seen = latest.get(key)
    if (!seen || drop.at > seen.at) latest.set(key, drop)
  }
  return [...latest.values()]
    .flatMap((drop) => {
      const weeks = points.get(drop.playerId) ?? []
      if (weeks.length < MIN_SCORED_WEEKS) return []
      const average = weeks.reduce((sum, n) => sum + n, 0) / weeks.length
      return average >= threshold ? [{ ...drop, estimatedValue: Math.round(average * 10) / 10 }] : []
    })
    .sort((a, b) => b.estimatedValue - a.estimatedValue || a.playerId.localeCompare(b.playerId))
}

export async function evaluateDangerousDrops(leagueId: string, now = new Date()): Promise<DangerousDropFlag[]> {
  const config = await getZombieLeagueConfig(leagueId)
  const threshold = config?.dangerousDropThreshold
  if (threshold == null || threshold <= 0) return []
  const z = await prisma.zombieLeague.findUnique({ where: { leagueId }, select: { season: true, currentWeek: true } })
  if (!z) return []

  const since = new Date(now.getTime() - BIG_DROP_WINDOW_DAYS * DAY_MS)
  const [wire, claims, rosters] = await Promise.all([
    prisma.waiverTransaction.findMany({
      where: { leagueId, dropPlayerId: { not: null }, processedAt: { gte: since } },
      select: { rosterId: true, dropPlayerId: true, processedAt: true },
    }),
    prisma.redraftWaiverClaim.findMany({
      where: { leagueId, status: 'approved', dropPlayerId: { not: null }, processedAt: { gte: since } },
      select: { rosterId: true, dropPlayerId: true, processedAt: true },
    }),
    prisma.roster.findMany({ where: { leagueId }, select: { id: true, redraftRosterId: true } }),
  ])
  // A season claim names the season roster; everything else in Zombie names the league roster.
  const leagueRoster = new Map(rosters.flatMap((r) => (r.redraftRosterId ? [[r.redraftRosterId, r.id] as const] : [])))
  const drops = [...wire, ...claims].flatMap((row) =>
    row.dropPlayerId && row.processedAt
      ? [{ rosterId: leagueRoster.get(row.rosterId) ?? row.rosterId, playerId: row.dropPlayerId, at: row.processedAt }]
      : [],
  )
  if (!drops.length) return []

  const playerIds = [...new Set(drops.map((d) => d.playerId))]
  const [scores, players] = await Promise.all([
    prisma.leaguePlayerWeeklyScore.findMany({
      // Weeks already played only: the current week is still being scored.
      where: { leagueId, seasonYear: z.season, week: { lt: z.currentWeek }, playerId: { in: playerIds }, source: NATIVE_PLAYER_SCORE_SOURCE },
      select: { playerId: true, points: true },
    }),
    prisma.redraftRosterPlayer.findMany({
      where: { playerId: { in: playerIds }, roster: { season: { leagueId } } },
      select: { playerId: true, playerName: true },
    }),
  ])
  const nameOf = new Map(players.map((p) => [p.playerId, p.playerName]))
  return pickBigDrops(drops, scores, threshold).map((drop) => ({
    leagueId,
    rosterId: drop.rosterId,
    playerId: drop.playerId,
    playerName: nameOf.get(drop.playerId) ?? null,
    estimatedValue: drop.estimatedValue,
    threshold,
    droppedAt: drop.at,
  }))
}
