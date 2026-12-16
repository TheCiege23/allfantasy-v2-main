import { prisma } from '@/lib/prisma'
import { canAccessLeagueDraft } from '@/lib/live-draft-engine/auth'

/**
 * 2026-12-15: the league a Guilly season belongs to, but only for someone in that league.
 *
 * The older Chimmy endpoints under /api/guillotine/ai took a season id, a roster id or a chop id and checked
 * only the caller's plan, so any paying user could read another league's chops, scores and waiver bids by id.
 * /api/guillotine/ai/survival already had this check; these share it.
 *
 * Returns null for "no such season" AND for "not your league", so an id cannot be probed.
 */
export async function guillotineSeasonLeagueForMember(seasonId: unknown, userId: string): Promise<string | null> {
  if (typeof seasonId !== 'string' || !seasonId.trim()) return null
  const season = await prisma.guillotineSeason.findFirst({ where: { id: seasonId.trim() }, select: { leagueId: true } })
  if (!season) return null
  const allowed = await canAccessLeagueDraft(season.leagueId, userId).catch(() => false)
  return allowed ? season.leagueId : null
}

/** True when the roster id (a league roster or a season roster) is a team in that league. */
export async function rosterIsInLeague(leagueId: string, rosterId: unknown): Promise<boolean> {
  if (typeof rosterId !== 'string' || !rosterId.trim()) return false
  const id = rosterId.trim()
  const leagueRoster = await prisma.roster.findFirst({ where: { id, leagueId }, select: { id: true } })
  if (leagueRoster) return true
  const seasonRoster = await prisma.redraftRoster.findFirst({ where: { id, leagueId }, select: { id: true } })
  return Boolean(seasonRoster)
}

/** True when the chop record belongs to that season. */
export async function eliminationIsInSeason(seasonId: string, eliminationId: unknown): Promise<boolean> {
  if (typeof eliminationId !== 'string' || !eliminationId.trim()) return false
  const row = await prisma.guillotineElimination.findFirst({ where: { id: eliminationId.trim(), seasonId }, select: { id: true } })
  return Boolean(row)
}
