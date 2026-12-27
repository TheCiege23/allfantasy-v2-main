import type { PrismaClient } from '@prisma/client'

type Db = Pick<PrismaClient, 'roster'> & Partial<Pick<PrismaClient, 'redraftRoster'>>

export type FinishedSeasonRoster = {
  /** The finished season's `RedraftRoster.id`. */
  redraftRosterId: string
  /** The team's `Roster.id`: the key its saved lineups and draft picks are stored under. */
  rosterId: string
  league: { platform: string | null; settings: unknown } | null
}

/**
 * The league rosters behind a FINISHED season's teams, once those teams have moved on to a newer season.
 *
 * `Roster.redraftRosterId` names one season roster, the current one (`moveSeasonLinks`), so nothing links back to last
 * season's. Two things still ask for it after the move: the saved lineups of a finished season (its Max PF, a late
 * stat correction), and the rookie draft order, which seats this year's draft from last year's standings.
 *
 * Joined by owner key: the new season's rosters copy it, and a change of manager moves it on every season
 * (`moveSeasonOwnership`). A team that is not linked to a newer season is left out, so an unlinked team in the
 * season being played is still answered the way it always was.
 */
export async function finishedSeasonRosters(db: Db, redraftRosterIds: readonly string[]): Promise<FinishedSeasonRoster[]> {
  if (redraftRosterIds.length === 0 || typeof db.redraftRoster?.findMany !== 'function') return []
  const teams = await db.redraftRoster.findMany({
    where: { id: { in: [...redraftRosterIds] }, season: { status: 'complete' } },
    select: { id: true, leagueId: true, seasonId: true, ownerId: true },
  })
  if (teams.length === 0) return []
  const rosters = await db.roster.findMany({
    where: { leagueId: { in: [...new Set(teams.map((t) => t.leagueId))] }, redraftRosterId: { not: null } },
    select: {
      id: true,
      leagueId: true,
      redraftRoster: { select: { seasonId: true, ownerId: true } },
      league: { select: { platform: true, settings: true } },
    },
  })
  return teams.flatMap((team) => {
    const roster = rosters.find(
      (r) => r.leagueId === team.leagueId && r.redraftRoster?.ownerId === team.ownerId && r.redraftRoster.seasonId !== team.seasonId,
    )
    return roster ? [{ redraftRosterId: team.id, rosterId: roster.id, league: roster.league ?? null }] : []
  })
}
