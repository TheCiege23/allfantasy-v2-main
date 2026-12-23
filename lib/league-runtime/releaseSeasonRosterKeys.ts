import type { Prisma } from '@prisma/client'
import { rosterSourceTeamId } from '@/lib/league-import/importedRosterIdentity'

/**
 * An account that gives a team up gives up its season roster too.
 *
 * `RedraftRoster.ownerId` can be the account itself: the first lineup or trade that needs it moves the key
 * from the platform's id to whoever claimed the team (`maybeRepairRedraftRosterOwner`). Clearing only the
 * claim left that key behind, and many readers find "my team" by it, so a person who had just been moved to
 * their real team would still have been shown the one they let go.
 *
 * The row goes back to its team's own row id. Nothing else can hold that key, and it is the first one the
 * season-roster lookup asks for. Returns how many moved.
 */
export async function releaseSeasonRosterKeys(
  db: Pick<Prisma.TransactionClient, 'redraftRoster' | 'roster' | 'leagueTeam'>,
  args: { leagueId: string; userId: string; teamExternalIds: readonly string[] },
): Promise<number> {
  const { leagueId, userId } = args
  if (args.teamExternalIds.length === 0) return 0
  const keyed = await db.redraftRoster.findMany({ where: { leagueId, ownerId: userId }, select: { id: true } })
  if (keyed.length === 0) return 0

  const [rosters, teams] = await Promise.all([
    db.roster.findMany({
      where: { leagueId, redraftRosterId: { in: keyed.map((row) => row.id) } },
      select: { redraftRosterId: true, playerData: true },
    }),
    db.leagueTeam.findMany({
      where: { leagueId, externalId: { in: [...args.teamExternalIds] } },
      select: { id: true, externalId: true },
    }),
  ])
  const teamIdByExternalId = new Map(teams.map((team) => [team.externalId, team.id]))
  let moved = 0
  for (const roster of rosters) {
    const teamId = teamIdByExternalId.get(rosterSourceTeamId(roster.playerData) ?? '')
    if (!teamId || !roster.redraftRosterId) continue
    await db.redraftRoster.update({ where: { id: roster.redraftRosterId }, data: { ownerId: teamId } })
    moved += 1
  }
  return moved
}
