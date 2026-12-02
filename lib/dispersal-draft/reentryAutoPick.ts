/**
 * The clock's pick in a RE-ENTRY draft (lib/guillotine/reentryDraftRun.ts): a returning Guilly team drafts a
 * WHOLE roster, so "the best player left" fills it with one position. The clock takes the best player at the
 * position the team needs most, using the draft room's own need model (`computeNeeds`,
 * lib/draft-helper/RecommendationEngine.ts), so the clock and the room's recommendation agree.
 *
 * Only the board's top `window` players are weighed: a need never reaches down the board for a player nobody
 * would take, and among equal needs the board's order (best first) decides.
 */
import { computeNeeds } from '@/lib/draft-helper/RecommendationEngine'
import type { DispersalAsset } from './types'

export const REENTRY_AUTOPICK_WINDOW = 25

/** Pure: the available players in the order the clock tries them. Every player is kept; only the order moves. */
export function orderByRosterNeed(
  available: readonly DispersalAsset[],
  rosterPositions: readonly string[],
  sport: string,
  window = REENTRY_AUTOPICK_WINDOW,
): DispersalAsset[] {
  if (available.length <= 1) return [...available]
  const needs = computeNeeds(
    rosterPositions.map((position) => ({ position })),
    [],
    false,
    available.map((a) => ({ name: a.playerName ?? '', position: a.playerPosition ?? '', team: a.playerTeam ?? null })),
    sport,
  )
  const head = available.slice(0, window)
  const tail = available.slice(window)
  const need = (a: DispersalAsset) => needs[String(a.playerPosition ?? '').toUpperCase()] ?? 0
  const ranked = head.map((a, i) => ({ a, i })).sort((x, y) => need(y.a) - need(x.a) || x.i - y.i).map((x) => x.a)
  return [...ranked, ...tail]
}

/** The claiming team's current positions, read from its season roster; on any failure the board's order. */
export async function orderReentryAutoPicks(leagueId: string, claimerRosterId: string, available: DispersalAsset[]): Promise<DispersalAsset[]> {
  try {
    const { prisma } = await import('@/lib/prisma')
    const { seasonTeamsByRoster } = await import('./nativeDispersal')
    const team = (await seasonTeamsByRoster(prisma as never, leagueId)).get(claimerRosterId)
    const [rows, league] = await Promise.all([
      team ? prisma.redraftRosterPlayer.findMany({ where: { rosterId: team, droppedAt: null }, select: { position: true } }) : [],
      prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true } }),
    ])
    return orderByRosterNeed(available, rows.map((r) => r.position ?? ''), String(league?.sport ?? 'NFL'))
  } catch {
    return available
  }
}
