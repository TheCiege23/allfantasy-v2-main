import { prisma } from '@/lib/prisma'
import { rosterIdForOwner } from '@/lib/guillotine/finishGuillotineSeason'

export type BigBrotherRosterLink = { rosterId: string; redraftRosterId: string }

/**
 * The house's teams in both places a season keeps them: `Roster` (the id the game uses) and `RedraftRoster` (the id
 * lineups, players and scores use). A stored link first, then the owner, exactly as a Guilly league matches them.
 */
export async function loadBigBrotherRosterLinks(
  leagueId: string,
  redraftSeasonId: string,
): Promise<{ links: BigBrotherRosterLink[]; unlinked: string[] }> {
  const [rosters, seasonRosters] = await Promise.all([
    prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true, redraftRosterId: true } }),
    prisma.redraftRoster.findMany({ where: { leagueId, seasonId: redraftSeasonId }, select: { id: true, ownerId: true } }),
  ])
  const links: BigBrotherRosterLink[] = []
  for (const team of seasonRosters) {
    const rosterId = rosters.find((r) => r.redraftRosterId === team.id)?.id ?? rosterIdForOwner(team.ownerId, rosters)
    if (rosterId) links.push({ rosterId, redraftRosterId: team.id })
  }
  const linked = new Set(links.map((l) => l.rosterId))
  return { links, unlinked: rosters.map((r) => r.id).filter((id) => !linked.has(id)) }
}
