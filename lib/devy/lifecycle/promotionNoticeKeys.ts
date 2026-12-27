/** The `sportsDataCache` rows that say a promotion notice went out (./promotionNotices.ts). */

/** "He can be promoted", or why not yet: one of these per player's rights, until he is traded. */
export const waitingNoticeKey = (rightsId: string) => `devy-promotion-notice:${rightsId}:waiting`

/** "He joined your roster", from a league that promotes by itself. */
export const joinedNoticeKey = (rightsId: string) => `devy-promotion-notice:${rightsId}:joined`
