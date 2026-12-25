import { notFound } from 'next/navigation'
import C2CPromotionHarnessClient from './C2CPromotionHarnessClient'
import { C2C_PROMOTION_MOODS, type C2CPromotionMood } from './fixtures'

/**
 * DB-free render of My Team in a native Campus to Canton league with college players ready to promote, for visual
 * review: the real workspace, the real DynastyTeam and the real C2CPromotionPanel, fed by ./fixtures.ts in the browser.
 * Production is refused by app/e2e/layout.tsx (and here). Mode comes from the `af_mode` cookie.
 *
 *   /e2e/c2c-promotion?mood=manager     mood: manager | blocked | commissioner
 */
export default async function C2CPromotionHarnessPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (process.env.NODE_ENV === 'production') notFound()
  const { mood } = await searchParams
  return <C2CPromotionHarnessClient mood={(C2C_PROMOTION_MOODS as readonly string[]).includes(mood ?? '') ? (mood as C2CPromotionMood) : 'manager'} />
}
