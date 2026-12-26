/**
 * AUCTION: a player is won by bidding, never picked.
 *
 * The board an auction fills still has a team "on the clock" (the one whose turn it is to nominate), so an ordinary
 * pick from that team passed every check a snake draft makes, and the player joined it with no bid and nothing off its
 * budget. The room sent such picks itself: from the queue, the insights panel and an expired clock.
 * `PickSubmissionService` asks this for every pick, whichever route sent it, and the room asks it before showing Draft.
 *
 * The commissioner is the exception. An offline auction is held in person and the commissioner enters who won whom,
 * and a commissioner's entry is also how a board is corrected. The auction itself never comes through here: a sale is
 * written by `AuctionEngine`.
 */
export function refusesPickInAuction(draftType: string | null | undefined, source: string | null | undefined): boolean {
  return draftType === 'auction' && source !== 'commissioner'
}

export const AUCTION_PICK_ERROR = 'This is an auction draft: players are won by bidding. Nominate a player instead.'

/** The commissioner's "force auto-pick" with nobody named: there is no pick to make for a team that has to bid. */
export const AUCTION_FORCE_AUTOPICK_ERROR =
  'An auction has no automatic pick. Use "Resolve auction now" or "Run auction automation" instead.'
