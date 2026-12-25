import type { ActivityTradeGrade } from '@/lib/activity/types'
import { gradeReasonCopy } from '@/lib/core-app/gradeReasonCopy'
import { tradeCardMessages } from '@/lib/core-app/messages/chatActivity'
import { gradeMoment } from '@/lib/decision-os/trade/gradeMoment'
import { messagesFor } from '@/lib/i18n/messages'

/**
 * How a feed trade's grade reads, in words — shared by /core's Comms activity feed and the league
 * feed page so the two say the same thing. PURE and client-safe.
 *
 * The basis is always stated: a Sleeper trade's letter is its frozen original — priced at the time
 * of the trade, or when AllFantasy first graded it where no market record covers the trade date
 * (`gradeMoment`) — or TODAY's, until it can be graded; a native trade's is the one frozen when it
 * was PROPOSED. Different moments must not read as one.
 */
export function tradeGradeLabel(g: ActivityTradeGrade | null | undefined, language?: string | null):
  | { kind: 'graded'; chips: Array<{ name: string; letter: 'A' | 'B' | 'C' | 'D' | 'F' }>; basis: string }
  | { kind: 'withheld'; line: string }
  | null {
  if (!g) return null
  const m = messagesFor(tradeCardMessages, language)
  if (!g.graded) return { kind: 'withheld', line: m.notGraded(gradeReasonCopy(g.reason, language)) }
  return {
    kind: 'graded',
    chips: g.sides,
    basis:
      g.basis === 'today'
        ? m.feedToday
        : g.basis === 'first-graded'
          ? g.moment?.frozenAt
            ? m.feedMoment(gradeMoment(g.moment, language))
            : m.feedFirst
          : m.basisProposed,
  }
}

/** Letter colours shared with the other trade surfaces. */
export const TRADE_LETTER_COLOR: Record<'A' | 'B' | 'C' | 'D' | 'F', string> = {
  A: '#34d399',
  B: '#5eead4',
  C: '#fbbf24',
  D: '#fb923c',
  F: '#fb5b78',
}
