/**
 * Renewal's "remove these managers": take each one out of their team, the same way every other
 * path that frees a seat does (`releaseLeagueSeat`).
 *
 * 🛑 RENEWAL ONLY RENAMED THE TEAM. The renew route marked the removed manager's `LeagueTeam` as an
 * orphan and wrote "Removed" over its owner name, after the season engine had already copied every
 * owner into next season. Nothing touched the three columns membership is decided by
 * (`Roster.platformUserId`, `LeagueTeam.claimedByUserId`, `RedraftLeagueMember`) or next season's
 * `RedraftRoster.ownerId`. So a removed manager still owned their team next season, still drafted
 * for it and still passed every member check. Every renewal except NBA's own path, in every sport
 * (best ball season-end audit 2026-12-04, finding 9).
 *
 * The team itself stays: its roster, history and draft seat are kept, labelled "Open team", for the
 * next manager to join into. The commissioner's own team is never released here, as before.
 */
import type { Prisma } from '@prisma/client'
import { releaseLeagueSeat } from '@/lib/league/leagueSeats'

type Db = Prisma.TransactionClient

export const OPEN_TEAM_OWNER_NAME = 'Open team'

export async function releaseRemovedManagers(
  tx: Db,
  args: { leagueId: string; teamIds: readonly unknown[] | null | undefined },
): Promise<{ released: number }> {
  const ids = [...new Set((args.teamIds ?? []).filter((id): id is string => typeof id === 'string' && id.length > 0))]
  if (ids.length === 0) return { released: 0 }
  const { leagueId } = args

  const [league, teams, rosters] = await Promise.all([
    tx.league.findUnique({ where: { id: leagueId }, select: { userId: true } }),
    tx.leagueTeam.findMany({
      where: { leagueId, id: { in: ids }, isCommissioner: false },
      select: { id: true, externalId: true, platformUserId: true, claimedByUserId: true },
    }),
    tx.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true } }),
  ])

  let released = 0
  for (const team of teams) {
    // A native team names its roster in `externalId`; an older one is matched by who holds it.
    const roster =
      rosters.find((r) => r.id === team.externalId) ??
      rosters.find((r) => Boolean(r.platformUserId) && (r.platformUserId === team.claimedByUserId || r.platformUserId === team.platformUserId))
    // The league owner keeps their own team even if the flag says otherwise.
    const owner = league?.userId ?? null
    if (owner && (roster?.platformUserId === owner || team.claimedByUserId === owner)) continue

    if (roster) await releaseLeagueSeat(tx, { leagueId, rosterId: roster.id })
    // `releaseLeagueSeat` finds the team by `externalId`; this also covers one matched by holder, and the name.
    await tx.leagueTeam.update({
      where: { id: team.id },
      data: { claimedByUserId: null, isOrphan: true, ownerName: OPEN_TEAM_OWNER_NAME },
    })
    released++
  }
  return { released }
}
