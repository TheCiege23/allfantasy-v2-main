/**
 * Who sees the "Play in other leagues?" card (work order 2026-12-12 §4): someone who has imported no
 * league of their own. Inside a league, also only a member who does not own it — the commissioner
 * who created or imported a league has already met the import screen.
 *
 * Says nothing about a league the user is not in: that answers `false`, never "not a member".
 */
import { prisma } from '@/lib/prisma'
import { resolveLeagueMembership } from '@/lib/league-access'

export async function hasImportedOwnLeague(userId: string): Promise<boolean> {
  const row = await prisma.league.findFirst({ where: { userId, importedAt: { not: null } }, select: { id: true } })
  return row != null
}

export async function isImportNudgeEligible(userId: string, leagueId: string | null): Promise<boolean> {
  if (leagueId) {
    const membership = await resolveLeagueMembership(leagueId, userId)
    if (!membership.ok) return false
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { userId: true } })
    if (!league || league.userId === userId) return false
  }
  return !(await hasImportedOwnLeague(userId))
}
