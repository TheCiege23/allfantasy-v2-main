/**
 * Campus to Canton promotes exactly as Devy does (lib/devy/promotion/DevyPromotionService.ts): his college row leaves the
 * roster as his pro self arrives, the season roster hears of him, and all of it happens in one transaction or not at all.
 *
 * Until 2026-12-24 this file had its own copy. It changed the rights, then the roster, then the log, one after another;
 * it left the college player on the roster beside his pro self; and it never told the season roster, so he could be
 * started and would have scored nothing. `getPromotionRules` reads the C2C settings, so the shared service enforces them.
 */
export {
  checkPromotionEligibility as checkC2CPromotionEligibility,
  executePromotion as executeC2CPromotion,
  forcePromote as c2CForcePromote,
  revokePromotion as c2CRevokePromotion,
  type PromotionEligibilityResult as C2CPromotionEligibilityResult,
} from '@/lib/devy/promotion/DevyPromotionService'
