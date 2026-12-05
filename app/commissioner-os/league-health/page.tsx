import { redirect } from 'next/navigation'
import { resolveActiveLeagueId } from '@/lib/commissioner-ui/resolveActiveLeagueId'

/**
 * RETIRED 2026-12-05 (simplify plan Phase 3, the owner's call): one League Health, not four. This page drew a third
 * score from a different engine (1 person, 3 opens in the 30 days before). League health now lives in ONE card
 * (components/league-settings/hub/LeagueHealthCard): the league page's Settings hub and the /core Commissioner Hub's
 * "League health" fold. Old links and bookmarks go to the league page's Commissioner Hub for the league Commissioner
 * OS had selected — not to /core/commissioner?league=, which forwards every commissioner there anyway (losing any
 * #fragment on the way). The card sits just after "Needs you" on that hub.
 */
export const dynamic = 'force-dynamic'

export default async function LeagueHealthPage(): Promise<never> {
  const leagueId = await resolveActiveLeagueId().catch(() => null)
  redirect(leagueId ? `/league/${encodeURIComponent(leagueId)}?view=commissioner` : '/core/commissioner')
}
