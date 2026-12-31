import { prisma } from '@/lib/prisma'

type NamedTeam = {
  legacyRosterId?: string | null
  externalId?: string | null
  platformUserId?: string | null
  claimedByUserId?: string | null
  teamName?: string | null
  ownerName?: string | null
}

/**
 * The team a roster belongs to: an explicit link first, then the one team with the same manager. Never matched by name
 * or by row order, and a manager with two teams is left unmatched rather than guessed.
 */
export function teamForRoster<T extends NamedTeam>(roster: { id: string; platformUserId: string | null }, teams: ReadonlyArray<T>): T | undefined {
  const linked = teams.find((t) => t.legacyRosterId === roster.id) ?? teams.find((t) => t.externalId === roster.id)
  if (linked) return linked
  if (!roster.platformUserId) return undefined
  const matches = teams.filter((t) => t.platformUserId === roster.platformUserId || t.claimedByUserId === roster.platformUserId)
  return matches.length === 1 ? matches[0] : undefined
}

/**
 * What every Big Brother screen and message calls a team: its team name, else its manager's name.
 *
 * 🛑 THE HOUSE NAMED TEAMS BY ACCOUNT, AND FELL BACK TO THE EMAIL ADDRESS. A manager with no display name had their
 * email shown to the whole league, on the house screens and in Chimmy's answers. Chat messages had no names at all
 * ("Roster 1a2b3c4d won Head of Household"). An email address is never used here.
 */
export async function loadBigBrotherTeamNames(leagueId: string, rosterIds?: readonly string[]): Promise<Record<string, string>> {
  const rosters = await prisma.roster.findMany({
    where: { leagueId, ...(rosterIds?.length ? { id: { in: [...rosterIds] } } : {}) },
    select: { id: true, platformUserId: true },
  })
  if (rosters.length === 0) return {}
  const userIds = [...new Set(rosters.map((r) => r.platformUserId).filter((id): id is string => Boolean(id)))]
  const [teams, users] = await Promise.all([
    prisma.leagueTeam.findMany({
      where: { leagueId },
      select: { legacyRosterId: true, externalId: true, platformUserId: true, claimedByUserId: true, teamName: true, ownerName: true },
    }),
    prisma.appUser.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true, username: true } }),
  ])
  const users_ = new Map(users.map((u) => [u.id, u.displayName?.trim() || u.username?.trim() || '']))
  const out: Record<string, string> = {}
  for (const r of rosters) {
    const team = teamForRoster(r, teams)
    out[r.id] = team?.teamName?.trim() || team?.ownerName?.trim() || (r.platformUserId ? users_.get(r.platformUserId) : '') || `Houseguest ${r.id.slice(0, 8)}`
  }
  return out
}
