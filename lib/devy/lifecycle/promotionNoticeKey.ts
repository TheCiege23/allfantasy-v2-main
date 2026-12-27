/** The `sportsDataCache` row that says a promotion notice about one player's rights went out (./promotionNotices.ts). */
export const promotionNoticeKey = (rightsId: string, notice: 'waiting' | 'joined') => `devy-promotion-notice:${rightsId}:${notice}`
