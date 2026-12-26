import type { LeagueDot } from './leagueDot'
import { parseReason } from './myLeaguesGuide'

/**
 * What needs you in a league, for the league list on /core and the one inside a league: one rule, so the
 * same leagues are under "Needs you" in both.
 *
 * `lineup` and `offer` are the My team and Trades tab facts (urgencyBadges.ts); `drafting` and `check` are
 * the rest of what /leagues gives a dot (leagueDot.ts): a draft under way (cyan), and a starter in doubt or
 * a lineup we could not verify (amber).
 */
export type RailAttention = 'lineup' | 'offer' | 'drafting' | 'check'

export function railAttentionFor(input: {
  lineup: boolean
  offer: boolean
  mark?: { dot: LeagueDot; reason: string | null } | null
  /** A verified pending draft has no lineup to fix; a trade offer still counts. */
  pendingDraft?: boolean
}): { attention: RailAttention[]; mark: LeagueDot | null } {
  if (input.pendingDraft) return { attention: input.offer ? ['offer'] : [], mark: null }
  const attention: RailAttention[] = [...(input.lineup ? ['lineup' as const] : []), ...(input.offer ? ['offer' as const] : [])]
  const mark = input.mark ?? null
  if (!mark) return { attention, mark: null }
  const reason = parseReason(mark.reason)?.key
  // A pill only where it can name the thing; "Fix lineup" already says a red lineup's.
  if (mark.dot === 'cyan') attention.push('drafting')
  else if (!input.lineup && (reason === 'startersQuestionable' || reason === 'lineupUnchecked')) attention.push('check')
  return { attention, mark: mark.dot }
}
