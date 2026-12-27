import 'server-only'

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { rosterIdOf, storedBracketGames } from '@/lib/league-import/sleeper/bracketPlacements'
import { bracketTeamStatus, sleeperBracketStatus, type PlayoffBracketStatus } from './playoffBracketStatus'

export async function getRailPlayoffBrackets(
  userId: string,
  leagueIds: string[],
): Promise<Record<string, PlayoffBracketStatus>> {
  if (!leagueIds.length) return {}
  const [hosted, sleeper] = await Promise.all([
    prisma.redraftSeason.findMany({
      where: { leagueId: { in: leagueIds }, playoffBracket: { isNot: null }, status: { in: ['playoffs', 'complete'] } },
      orderBy: { season: 'desc' },
      distinct: ['leagueId'],
      select: {
        leagueId: true,
        season: true,
        league: { select: { season: true } },
        rosters: {
          where: { OR: [{ ownerId: userId }, { managerUserId: userId }] },
          select: { id: true, isEliminated: true },
          take: 2,
        },
        playoffSeeds: { select: { rosterId: true } },
        playoffMatchups: {
          where: { metadata: { path: ['bracketType'], equals: 'championship' } },
          select: { homeRosterId: true, awayRosterId: true, winnerRosterId: true, nextMatchupId: true, status: true },
        },
      },
    }).catch(() => []),
    prisma.$queryRaw<Array<{ leagueId: string; externalId: string; bracket: unknown }>>(Prisma.sql`
      SELECT l.id AS "leagueId", t."externalId",
        jsonb_build_object('winnersBracket', s.metadata->'playoffStructure'->'winnersBracket') AS bracket
      FROM leagues l
      JOIN league_dynasty_seasons s ON s."leagueId" = l.id AND s."platformLeagueId" = l."platformLeagueId"
        AND s.season = l.season AND lower(s.provider) = 'sleeper'
      JOIN league_teams t ON t."leagueId" = l.id AND t."claimedByUserId" = ${userId}
      WHERE l.id IN (${Prisma.join(leagueIds)}) AND lower(l.platform) = 'sleeper'
        -- A league that has not drafted can hold an empty default bracket, which read as a playoff spot.
        AND lower(coalesce(l.status, '')) NOT IN ('pre_draft', 'drafting')
        AND jsonb_typeof(s.metadata->'playoffStructure'->'winnersBracket') = 'array'
    `).catch(() => []),
  ])

  const statuses: Record<string, PlayoffBracketStatus> = {}
  const sleeperClaims = new Map<string, typeof sleeper>()
  for (const row of sleeper) {
    const claims = sleeperClaims.get(row.leagueId) ?? []
    claims.push(row)
    sleeperClaims.set(row.leagueId, claims)
  }
  for (const [leagueId, claims] of sleeperClaims) {
    if (claims.length !== 1) continue
    const roster = rosterIdOf(claims[0].externalId)
    if (roster == null) continue
    const status = sleeperBracketStatus(roster, storedBracketGames(claims[0].bracket))
    if (status) statuses[leagueId] = status
  }

  for (const row of hosted) {
    if (row.season !== row.league.season || row.rosters.length !== 1) continue
    const roster = row.rosters[0]
    const team = roster.id
    const games = row.playoffMatchups.map(game => ({
      teams: [game.homeRosterId, game.awayRosterId],
      winner: game.status === 'final' ? game.winnerRosterId : null,
      title: game.nextMatchupId == null,
    }))
    // A legacy match without a next-match pointer can otherwise look like a final.
    if (games.filter(game => game.title).length !== 1) continue
    const status = bracketTeamStatus(team, row.playoffSeeds.some(seed => seed.rosterId === team), games)
    if (status) statuses[row.leagueId] = status
    else if (roster.isEliminated && row.playoffSeeds.length) statuses[row.leagueId] = 'eliminated'
  }
  return statuses
}
