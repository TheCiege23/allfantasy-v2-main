/**
 * The commissioner's rookie draft rules: how many rounds, and which draft type. Read by the next rookie
 * draft (`createNextLeagueDraft`) and by the future-pick inventory (`loadNativeFuturePicks`, which lists
 * one pick per team per round).
 */
import { prisma } from '@/lib/prisma'

export { ROOKIE_DRAFT_ROUNDS_MAX, ROOKIE_DRAFT_TYPES, type RookieDraftType } from './rookieDraftTypes'

/**
 * 🛑 FEWER ROUNDS DELETES PICKS FROM THE INVENTORY. The future-pick list is one pick per team per round,
 * so dropping from 4 rounds to 3 removes every 4th-round pick — including one a manager TRADED FOR. That
 * pick would vanish from their team with no trade undone and no notice. So a reduction is refused while any
 * pick in a removed round sits with a team other than its original one. An untraded pick simply stops
 * existing, which is what fewer rounds means.
 */
export async function rookieRoundsReductionRefusal(leagueId: string, nextRounds: number): Promise<string | null> {
  const traded = await prisma.futureDraftPick.findMany({
    where: { leagueId, status: 'active', round: { gt: nextRounds } },
    select: { pickSeason: true, round: true, originalRosterId: true, currentOwnerId: true },
  })
  const moved = traded.filter((p) => p.currentOwnerId && p.currentOwnerId !== p.originalRosterId)
  if (moved.length === 0) return null
  const rounds = [...new Set(moved.map((p) => p.round))].sort((a, b) => a - b)
  const label = rounds.length === 1 ? `round ${rounds[0]}` : `rounds ${rounds.join(', ')}`
  return `${moved.length} traded pick${moved.length === 1 ? '' : 's'} in ${label} would disappear. Keep at least ${Math.max(...rounds)} rounds, or undo those trades first.`
}
