import 'server-only'

import type { Metadata } from 'next'
import { demoMetadata, demoTitleState } from '@/lib/demo-league/demoTitle'
import { getDemoLeagueView, isDemoUnavailable } from '@/lib/demo-league/service'

/**
 * The tab title for a demo page that shows the league. It asks the same question the page asks
 * (`getDemoLeagueView`, which is cached), so the title and the banner cannot disagree.
 *
 * Used by the pages, not by app/demo/layout.tsx: the layout also wraps the per-format samples, which
 * must render without a database read.
 */
export async function demoPageMetadata(): Promise<Metadata> {
  const view = await getDemoLeagueView().catch(() => null)
  return demoMetadata(demoTitleState(view && !isDemoUnavailable(view) ? view : null))
}
