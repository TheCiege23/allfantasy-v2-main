import 'server-only'

import { prisma } from '@/lib/prisma'
import { FeatureGateService } from '@/lib/subscription/FeatureGateService'

/**
 * Does this league have AF Commissioner (`commissioner_automation`) for its paid Guilly options? The LEAGUE
 * OWNER's plan decides (owner, 2026-12-02: "D. yes"), so a paying owner's co-commissioners can use them, and a
 * co-commissioner's own plan does not unlock them in a league whose owner has none. Survivor Guilly has always
 * checked the owner (lib/survivor-guillotine/commissionerService.ts); this checked whoever was making the change.
 */
export async function leagueHasPaidGuillotineRules(leagueId: string): Promise<boolean> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { userId: true } }).catch(() => null)
  if (!league?.userId) return false
  const access = await new FeatureGateService().evaluateUserFeatureAccess(league.userId, 'commissioner_automation').catch(() => null)
  return Boolean(access?.allowed)
}
