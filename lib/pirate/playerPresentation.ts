import type { LeagueSport, Prisma } from '@prisma/client'
import { resolveStoredHeadshotsBatch } from '@/lib/draft-room/storedPickHeadshot'
import { attachPlayerMediaBatch } from '@/lib/player-media'
import { formatStoredPlayerWeekStats } from '@/lib/player-data/adapters/waiverPlayerAdapter'
import { NATIVE_PLAYER_SCORE_SOURCE } from '@/lib/redraft/nativePlayerWeeklyScores'
import { liveLogoOrNull } from '@/lib/sport-teams/knownDeadLogoGuess'
import { getStoredTeamLogoResolver } from '@/lib/sport-teams/storedTeamLogos'

type PlayerIdentity = { playerId: string; playerName: string; team: string | null; position: string }
export type PiratePlayerPresentation = PlayerIdentity & {
  headshotUrl: string | null
  teamLogoUrl: string | null
  weeks: Record<number, { points: number | null; stats: string[] }>
}

export async function readPiratePlayerPresentation(
  db: Prisma.TransactionClient,
  input: {
    leagueId: string
    seasonId: string
    season: number
    sport: LeagueSport
    week: number
    players: PlayerIdentity[]
    claims: Array<{ week: number; playerId: string | null; offeredPlayerId: string | null; counterPlayerId: string | null; settledReturnPlayerId: string | null }>
  },
): Promise<Record<string, PiratePlayerPresentation>> {
  const playersById = new Map(input.players.map((player) => [player.playerId, player]))
  const missingIds = [...new Set(input.claims.flatMap((claim) =>
    [claim.playerId, claim.offeredPlayerId, claim.counterPlayerId, claim.settledReturnPlayerId],
  ))].filter((id): id is string => Boolean(id && !playersById.has(id)))
  if (missingIds.length) {
    const formerPlayers = await db.redraftRosterPlayer.findMany({
      where: { roster: { seasonId: input.seasonId }, playerId: { in: missingIds } },
      distinct: ['playerId'],
      orderBy: { addedAt: 'desc' },
      select: { playerId: true, playerName: true, position: true, team: true },
    })
    for (const player of formerPlayers) playersById.set(player.playerId, player)
  }
  const players = [...playersById.values()]
  if (players.length === 0) return {}

  const { sport, leagueId, season } = input
  const playerIds = [...playersById.keys()]
  const weeks = [...new Set([input.week - 1, ...input.claims.map((claim) => claim.week)])].filter((week) => week > 0)
  const [nflMedia, storedHeadshots, resolveCrest, leagueScores, statLines] = await Promise.all([
    sport === 'NFL' ? attachPlayerMediaBatch(players.map((player) => ({
      playerId: player.playerId, teamAbbr: player.team, sport,
    }))) : null,
    sport !== 'NFL' ? resolveStoredHeadshotsBatch(sport, players) : null,
    getStoredTeamLogoResolver(sport),
    db.leaguePlayerWeeklyScore.findMany({
      where: { leagueId, seasonYear: season, source: NATIVE_PLAYER_SCORE_SOURCE, isFinalized: true,
        week: { in: weeks }, playerId: { in: playerIds } },
      select: { playerId: true, week: true, points: true },
    }),
    // Bench and IR box scores may never be sealed by the lineup finalizer. The display reads
    // recorded stats for the requested weeks; league fantasy points above still require a final score.
    db.playerWeeklyScore.findMany({
      where: { sport, season, week: { in: weeks }, playerId: { in: playerIds } },
      select: { playerId: true, week: true, stats: true },
    }),
  ])

  const result: Record<string, PiratePlayerPresentation> = Object.fromEntries(players.map((player) => {
    const nfl = nflMedia?.get(player.playerId)
    const sameClub = player.team?.trim().toUpperCase() === nfl?.teamAbbr?.trim().toUpperCase()
    return [player.playerId, {
      playerId: player.playerId, playerName: player.playerName, team: player.team, position: player.position,
      headshotUrl: nfl?.media.headshotUrl ?? storedHeadshots?.get(player.playerId) ?? null,
      teamLogoUrl: liveLogoOrNull(resolveCrest(player.team)) ?? (sameClub ? liveLogoOrNull(nfl?.media.teamLogoUrl) : null),
      weeks: {},
    }]
  }))
  for (const score of leagueScores) {
    result[score.playerId].weeks[score.week] = { points: score.points, stats: [] }
  }
  for (const line of statLines) {
    const stats = formatStoredPlayerWeekStats(sport, line.stats, 2)
    if (!stats.length) continue
    const weekly = result[line.playerId].weeks
    weekly[line.week] = { points: weekly[line.week]?.points ?? null, stats }
  }
  return result
}
