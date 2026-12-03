/**
 * What an auction keeper costs, and what that leaves a team to spend. PURE. No prisma.
 *
 *   price    what the player was WON FOR, raised by the league's yearly increase
 *            (`League.keeperAuctionPctIncrease`, default 20%). A player kept before is priced from
 *            what he cost LAST season, so the raise compounds one year at a time. It was a constant
 *            $40 for every player, whatever he sold for.
 *   pickup   a player nobody bid on (waivers / free agency) is priced from the minimum bid, $1.
 *   budget   each team starts the auction with its budget MINUS its locked keepers' prices. Every
 *            team used to start with the full budget, so a keeper cost nothing.
 */

export const AUCTION_KEEPER_MIN_PRICE = 1

export function auctionKeeperCost(input: {
  /** His winning bid in the league's last auction; null when he was never auctioned. */
  wonFor: number | null | undefined
  /** What he cost as a keeper last season; wins over `wonFor`. */
  lastKeeperCost?: number | null
  /** 0.2 = 20% more than last season. */
  pctIncrease?: number | null
}): number {
  const positive = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)
  const base = positive(input.lastKeeperCost) ?? positive(input.wonFor) ?? AUCTION_KEEPER_MIN_PRICE
  const pct = typeof input.pctIncrease === 'number' && Number.isFinite(input.pctIncrease) && input.pctIncrease >= 0 ? input.pctIncrease : 0.2
  return Math.max(AUCTION_KEEPER_MIN_PRICE, Math.round(base * (1 + pct)))
}

export type AuctionKeeper = {
  /** The DRAFT roster (the id the auction's budgets are keyed by). */
  rosterId: string
  playerId: string | null
  playerName: string
  position: string
  team: string | null
  cost: number
}

/** Each team's starting budget less its keepers' prices; never below 0. Teams with no keeper are untouched. */
export function applyKeeperBudgetDeductions<T extends Record<string, number>>(
  budgets: T,
  keepers: readonly Pick<AuctionKeeper, 'rosterId' | 'cost'>[],
): T {
  const out: Record<string, number> = { ...budgets }
  for (const k of keepers) {
    if (!(k.rosterId in out)) continue
    const cost = Number.isFinite(k.cost) && k.cost > 0 ? Math.round(k.cost) : 0
    out[k.rosterId] = Math.max(0, out[k.rosterId] - cost)
  }
  return out as T
}

/** `DraftSession.keeperConfig.auctionKeepers`, validated. */
export function readAuctionKeepers(keeperConfig: unknown): AuctionKeeper[] {
  if (!keeperConfig || typeof keeperConfig !== 'object' || Array.isArray(keeperConfig)) return []
  const raw = (keeperConfig as Record<string, unknown>).auctionKeepers
  if (!Array.isArray(raw)) return []
  return raw.flatMap((row) => {
    if (!row || typeof row !== 'object') return []
    const r = row as Record<string, unknown>
    if (typeof r.rosterId !== 'string' || typeof r.playerName !== 'string') return []
    const cost = Number(r.cost)
    return [{
      rosterId: r.rosterId,
      playerId: typeof r.playerId === 'string' ? r.playerId : null,
      playerName: r.playerName,
      position: typeof r.position === 'string' ? r.position : '',
      team: typeof r.team === 'string' ? r.team : null,
      cost: Number.isFinite(cost) && cost > 0 ? cost : 0,
    }]
  })
}

/**
 * Roster spots each team's auction keepers already fill. An auction keeper holds no pick (it lives on
 * `keeperConfig.auctionKeepers`), so the auction's "rounds minus picks" count used to leave his spot
 * open: the max-bid rule reserved $1 too few, the room showed one spot too many, and a team could
 * buy past its roster. A rookie auction has no keepers (its budgets ignore them too).
 */
export function auctionKeeperSpotsByRoster(session: { keeperConfig?: unknown; draftModeLabel?: string | null }): Record<string, number> {
  if (session.draftModeLabel === 'rookie') return {}
  const out: Record<string, number> = {}
  for (const k of readAuctionKeepers(session.keeperConfig)) out[k.rosterId] = (out[k.rosterId] ?? 0) + 1
  return out
}

/** The positions of each team's auction keepers, for roster-need decisions. Same rule as above. */
export function auctionKeeperPositionsByRoster(session: { keeperConfig?: unknown; draftModeLabel?: string | null }): Record<string, string[]> {
  if (session.draftModeLabel === 'rookie') return {}
  const out: Record<string, string[]> = {}
  for (const k of readAuctionKeepers(session.keeperConfig)) (out[k.rosterId] ??= []).push(k.position)
  return out
}
