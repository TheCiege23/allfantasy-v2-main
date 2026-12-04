import { parseReason, type GuideTier } from '@/lib/core-app/myLeaguesGuide'

/**
 * The one coloured dot on a league's crest on /leagues (owner, 2026-12-03 — "the same rows and dots"
 * as the approved home and switcher mockup). One meaning per colour:
 *
 *   red    do something now — a starter is out, a starting slot is empty (the 34a ranker's "urgent")
 *   cyan   a draft is under way
 *   amber  check — a questionable starter, a lineup we could not verify, anything else in "Needs you"
 *
 * Only a league in the "Needs you" group gets a dot. A hurt bench player or a draft that has not
 * started is a note on the row, never a dot: the dot is the answer to "does this league need me?".
 *
 * PURE, so the colour rule is testable apart from the screen.
 */

export type LeagueDot = 'red' | 'amber' | 'cyan'

export type LeagueDotInput = {
  tier: GuideTier
  priority?: 'urgent' | 'draft' | null
  reason?: string | null
  chips?: ReadonlyArray<{ label: string; tone?: string | null }> | null
}

export function leagueDot(l: LeagueDotInput): LeagueDot | null {
  if (l.tier !== 'needs') return null
  if (l.priority === 'urgent') return 'red'
  if ((l.chips ?? []).some((c) => c.tone === 'bad')) return 'red'
  if (parseReason(l.reason)?.key === 'startersOut') return 'red'
  if (l.priority === 'draft' || parseReason(l.reason)?.key === 'drafting') return 'cyan'
  return 'amber'
}
