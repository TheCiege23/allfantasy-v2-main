/**
 * Budget, max bid and open spots per auction team. Shared by the auction stage, its Teams tab and the
 * draft board's column headers, so they never disagree. Kept out of the lazily loaded auction panel so
 * the board can use it without pulling the panel in.
 */
import { getAuctionMaxBid } from '@/lib/mock-draft/draft-engine'
import type { AuctionSessionSnapshot, DraftPickSnapshot } from '@/lib/live-draft-engine/types'

export type AuctionTeamLine = {
  rosterId: string
  displayName: string
  left: number
  /** Null when the roster size is unknown, so no max is drawn rather than a wrong one. */
  max: number | null
  spots: number | null
  /** The same spots by side, in a Devy or C2C auction that fills pro spots and college seats. Null in every other auction. */
  sides: { pro: number; college: number } | null
  /** Share of the starting budget still unspent, 0–100. */
  leftPct: number
}

/**
 * Budget, max bid and open spots per team, in nomination order. Max bid is the server's own rule
 * (`getAuctionMaxBid`): keep the minimum bid in reserve for every open spot after this one. A team's
 * auction keepers count as filled spots, as they do on the server.
 */
export function buildAuctionTeamLines(input: {
  auction: Pick<AuctionSessionSnapshot, 'nominationOrder' | 'budgets' | 'budgetPerTeam'> & Partial<Pick<AuctionSessionSnapshot, 'keeperSpots' | 'seatSides'>>
  rosterSize?: number | null
  picks?: Pick<DraftPickSnapshot, 'rosterId' | 'playerName'>[] | null
  minimumBid?: number
}): AuctionTeamLine[] {
  const filled = new Map<string, number>()
  for (const pick of input.picks ?? []) {
    if (!pick.playerName?.trim()) continue
    filled.set(pick.rosterId, (filled.get(pick.rosterId) ?? 0) + 1)
  }
  // An auction keeper holds no pick but fills a roster spot (lib/keeper/auctionKeeperCost.ts).
  for (const [rosterId, kept] of Object.entries(input.auction.keeperSpots ?? {})) {
    if (kept > 0) filled.set(rosterId, (filled.get(rosterId) ?? 0) + kept)
  }
  const total = input.auction.budgetPerTeam > 0 ? input.auction.budgetPerTeam : 1
  return input.auction.nominationOrder.map((entry) => {
    const left = input.auction.budgets[entry.rosterId] ?? input.auction.budgetPerTeam
    const spots = input.rosterSize != null && input.rosterSize > 0 ? Math.max(0, input.rosterSize - (filled.get(entry.rosterId) ?? 0)) : null
    const max = spots == null ? null : getAuctionMaxBid({ budget: left, rosterSlotsRemaining: spots, minimumBid: input.minimumBid ?? 1 })
    return {
      rosterId: entry.rosterId,
      displayName: entry.displayName ?? '—',
      left,
      max,
      spots,
      sides: input.auction.seatSides?.teams[entry.rosterId] ?? null,
      leftPct: Math.max(0, Math.min(100, Math.round((left / total) * 100))),
    }
  })
}
