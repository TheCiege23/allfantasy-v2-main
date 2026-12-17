import type { PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { NATIVE_PLAYER_SCORE_SOURCE } from '@/lib/redraft/nativePlayerWeeklyScores'
import { isProtectionLocked, protectedIds } from './rules'
import { pirateProtectionLimitForRoster, pirateWeekState } from './service'

const RECENT_WEEKS = 5
const LISTED = 10

/**
 * What Chimmy may say about "who should I protect?": the manager's own players in order of recent
 * league scoring, from finalized scores only. It never ranks on a projection, and a player with no
 * finalized score is listed without a number so nobody reads the gap as a zero.
 *
 * Null when there is no choice left to make (locked week, steals over, no team).
 */
export async function readPirateLockAdvice(leagueId: string, userId: string, now = new Date(), db: PrismaClient = prisma): Promise<string | null> {
  const state = await pirateWeekState(leagueId, db)
  if (!state.enabled || isProtectionLocked(state.lockAt, now)) return null
  const roster = await db.redraftRoster.findFirst({
    where: { seasonId: state.season.id, ownerId: userId },
    select: { id: true, players: { where: { droppedAt: null }, select: { playerId: true, playerName: true, position: true, injuryStatus: true } } },
  })
  if (!roster?.players.length) return null
  const from = Math.max(1, state.week - RECENT_WEEKS)
  const [scores, saved, limit] = await Promise.all([
    db.leaguePlayerWeeklyScore.findMany({
      where: { leagueId, seasonYear: state.season.season, source: NATIVE_PLAYER_SCORE_SOURCE, isFinalized: true,
        week: { gte: from, lt: state.week }, playerId: { in: roster.players.map((player) => player.playerId) } },
      select: { playerId: true, points: true },
    }),
    db.pirateProtectionSet.findUnique({
      where: { leagueId_seasonId_week_rosterId: { leagueId, seasonId: state.season.id, week: state.week, rosterId: roster.id } },
      select: { status: true, playerIds: true },
    }),
    pirateProtectionLimitForRoster(db, state, roster.id),
  ])
  const totals = new Map<string, { points: number; games: number }>()
  for (const score of scores) {
    const row = totals.get(score.playerId) ?? { points: 0, games: 0 }
    totals.set(score.playerId, { points: row.points + score.points, games: row.games + 1 })
  }
  const ranked = roster.players.map((player) => {
    const row = totals.get(player.playerId)
    return { ...player, games: row?.games ?? 0, average: row ? row.points / row.games : null }
  }).sort((a, b) => (b.average ?? -Infinity) - (a.average ?? -Infinity) || a.playerName.localeCompare(b.playerName))
  const locked = new Set(protectedIds(saved))
  const names = ranked.filter((player) => locked.has(player.playerId)).map((player) => player.playerName)
  const scored = ranked.filter((player) => player.average !== null).slice(0, LISTED)
  return [
    `The viewer may lock ${limit} ${limit === 1 ? 'player' : 'players'} for week ${state.week}. Locked now: ${names.length ? names.join(', ') : 'nobody'}.`,
    scored.length
      ? `Their players by average points in this league's finished weeks ${from} to ${state.week - 1}: ${scored.map((player) =>
          `${player.playerName} (${player.position}${player.injuryStatus ? `, ${player.injuryStatus}` : ''}) ${player.average!.toFixed(1)} in ${player.games}`).join('; ')}. Use these numbers only. Bench weeks may be missing.`
      : 'No finished scores are stored for their players yet, so there is no number to rank them on.',
    'If asked whom to protect, start with the highest scorers the team could not replace, and name who would be left exposed.',
  ].join('\n')
}
