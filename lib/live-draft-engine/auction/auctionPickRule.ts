/**
 * AUCTION: a player is won by bidding, never picked.
 *
 * The board an auction fills still has a team "on the clock" (the one whose turn it is to nominate), so an ordinary
 * pick from that team passed every check a snake draft makes, and the player joined it with no bid and nothing off its
 * budget. The room sent such picks itself: from the queue, the insights panel and an expired clock.
 * `PickSubmissionService` asks this for every pick, whichever route sent it, and the room asks it before showing Draft.
 *
 * The commissioner is the exception in an auction held online, where an entry is how a board is corrected.
 *
 * Not in an OFFLINE auction (2026-12-27). It is held in person and the commissioner enters who won whom, but an ordinary
 * pick carries neither the winner nor the price: the player went to the team whose turn it was and cost nothing. There
 * the commissioner enters a sale (`enterAuctionSale`, ./AuctionEngine.ts), which the auction writes like any other.
 */
export function refusesPickInAuction(draftType: string | null | undefined, source: string | null | undefined, offline = false): boolean {
  return draftType === 'auction' && (offline || source !== 'commissioner')
}

export const AUCTION_PICK_ERROR = 'This is an auction draft: players are won by bidding. Nominate a player instead.'

/** Anything a manager, a clock or Chimmy would do in an auction that is held in person. */
export const OFFLINE_AUCTION_ERROR = 'This auction is held in person. The commissioner enters each sale: the player, the winning team and the price.'

/** The commissioner's "force auto-pick" with nobody named: there is no pick to make for a team that has to bid. */
export const AUCTION_FORCE_AUTOPICK_ERROR =
  'An auction has no automatic pick. Use "Resolve auction now" or "Run auction automation" instead.'
