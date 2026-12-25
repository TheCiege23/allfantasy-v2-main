/**
 * A league's own promotion rules. Devy and Campus to Canton promote the same way; only where the commissioner's settings
 * are stored differs, so everything that promotes reads them here. Null when the league has no college players.
 */
import { getC2CConfig } from '@/lib/merged-devy-c2c/C2CLeagueConfig'
import { getDevyConfig } from '../DevyLeagueConfig'
import type { PromotionTiming } from '../types'

export type PromotionRules = { format: 'devy' | 'c2c'; timing: PromotionTiming; maxPerYear: number | null }

const MANAGER_CHOOSES: PromotionTiming = 'manager_choice_before_rookie_draft'

export async function getPromotionRules(leagueId: string): Promise<PromotionRules | null> {
  const devy = await getDevyConfig(leagueId)
  if (devy) {
    return { format: 'devy', timing: (devy.promotionTiming as PromotionTiming) ?? MANAGER_CHOOSES, maxPerYear: devy.maxYearlyDevyPromotions ?? null }
  }
  const c2c = await getC2CConfig(leagueId)
  if (c2c) {
    return { format: 'c2c', timing: (c2c.promotionTiming as PromotionTiming) ?? MANAGER_CHOOSES, maxPerYear: c2c.maxPromotionsPerYear ?? null }
  }
  return null
}
