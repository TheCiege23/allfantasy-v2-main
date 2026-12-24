import { prisma } from '@/lib/prisma'
import { rosterSourceTeamId } from '@/lib/league-import/importedRosterIdentity'
import type { YahooTeamLabel } from './yahooTeamMatch'

/** A stored team with everything `matchYahooTeams` can recognise it by. */
export type StoredYahooTeam = YahooTeamLabel & {
  /** `LeagueTeam.id`. */
  id: string
  claimedByUserId: string | null
  /** The roster rows bound to this team, as stored. */
  rosters: Array<{ id: string; playerData: unknown }>
}

function rosterPlayerIds(playerData: unknown): string[] {
  const players = (playerData as { players?: unknown } | null)?.players
  return Array.isArray(players) ? players.filter((id): id is string => typeof id === 'string') : []
}

/** A league's teams that are still in it. A team that left (archived) is nobody's match. */
export async function loadStoredYahooTeams(leagueId: string): Promise<StoredYahooTeam[]> {
  const [teams, rosters] = await Promise.all([
    prisma.leagueTeam.findMany({
      where: { leagueId, lifecycleState: { not: 'ARCHIVED' } },
      select: { id: true, externalId: true, teamName: true, ownerName: true, claimedByUserId: true },
    }),
    prisma.roster.findMany({ where: { leagueId }, select: { id: true, playerData: true } }),
  ])
  const rostersByTeam = new Map<string, Array<{ id: string; playerData: unknown }>>()
  for (const roster of rosters) {
    const teamId = rosterSourceTeamId(roster.playerData)
    if (teamId) rostersByTeam.set(teamId, [...(rostersByTeam.get(teamId) ?? []), roster])
  }
  return teams.map((team) => {
    const own = rostersByTeam.get(team.externalId) ?? []
    return {
      id: team.id,
      key: team.externalId,
      teamName: team.teamName,
      ownerName: team.ownerName,
      playerIds: own.flatMap((roster) => rosterPlayerIds(roster.playerData)),
      claimedByUserId: team.claimedByUserId,
      rosters: own,
    }
  })
}
