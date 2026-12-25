import { tradeReasonMessages } from '@/lib/core-app/messages/chimmyScenario'
import { messagesFor } from '@/lib/i18n/messages'

/**
 * The reason beside a trade verdict in the reader's language: the fixed sentences of
 * `tradeDecisionRecommendation`. The league review's own explanation is the engine's and stays as it came.
 */
export function tradeReasonText(english: string, language: string | null | undefined): string {
  if (language !== 'es') return english
  const en = tradeReasonMessages.en
  const m = messagesFor(tradeReasonMessages, language)
  for (const key of ['withheld', 'reviewAccepts', 'projectionsMissing', 'valueNotEnough'] as const) if (en[key] === english) return m[key]
  const playoffs = /^The season scenario lowers your estimated playoff chance by (\d+(?:\.\d+)?) percentage points\. /.exec(english)
  if (playoffs && english === en.lowersPlayoffs(playoffs[1]!)) return m.lowersPlayoffs(playoffs[1]!)
  const lineup = /^This deal lowers your projected starting lineup by (\d+(?:\.\d+)?) points in week (\w+)\. Ask for a usable replacement(?: at ([^.]+?))?, or retain/.exec(english)
  if (lineup && english === en.lowersLineup(lineup[1]!, lineup[2]!, lineup[3] ?? null)) return m.lowersLineup(lineup[1]!, lineup[2]!, lineup[3] ?? null)
  return english.endsWith(` ${en.conditional}`) ? `${english.slice(0, -en.conditional.length)}${m.conditional}` : english
}
