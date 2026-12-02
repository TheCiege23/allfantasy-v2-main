/**
 * Canonical league trade engine — types (in-season, `Roster`-based).
 */

export const TRADE_ITEM_TYPES = [
  'player',
  'rookie_pick',
  'devy_pick',
  'faab',
  'future_pick',
  'specialty_asset',
] as const

export type TradeItemType = (typeof TRADE_ITEM_TYPES)[number]

const TRADE_REVIEW_TYPES = ['none', 'instant', 'commissioner', 'league_vote'] as const
export type TradeReviewType = (typeof TRADE_REVIEW_TYPES)[number]

export type TradeAssetInput = {
  itemType: TradeItemType
  /** Player id, pick id, or composite key for picks */
  itemReference?: string | null
  fromRosterId: string
  toRosterId: string
  faabAmount?: number | null
  metadata?: Record<string, unknown>
}

export type CreateLeagueTradeInput = {
  leagueId: string
  proposedByUserId: string
  proposerRosterId: string
  receiverRosterId: string
  assets: TradeAssetInput[]
  parentTradeId?: string | null
  /** Expiry hours from now (default 48) */
  expiresInHours?: number
  metadata?: Record<string, unknown>
  /**
   * SERVER-ONLY: the offer is made by Chimmy for this team, which it runs (./chimmyActor.ts). Must be the
   * proposing roster, and `proposedByUserId` must be the commissioner who handed it to Chimmy. Trade
   * routes never set it.
   */
  chimmyForRosterId?: string | null
  /**
   * Players the PROPOSER drops as part of this trade, when it would put the proposer over the roster limit
   * (./tradeDrops.ts). Dropped when the trade executes, never before.
   */
  proposerDrops?: string[]
}
