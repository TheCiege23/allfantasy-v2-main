import { tradeUiCopy } from '@/lib/core-app/tradeUiCopy'
import { tradeVisualCopy } from '@/lib/core-app/tradeVisualCopy'

/**
 * Why a trade has its grade, or has none, in the reader's language. The sentences are written once in
 * English beside the grade and translated in two places: the summary lines here in `tradeUiCopy`, the
 * reasons on the Trade Center's own list. A sentence neither knows is shown as it came.
 */
export function gradeReasonCopy(english: string, language: string | null | undefined): string {
  if (language !== 'es') return english
  const summary = tradeUiCopy(english, language)
  return summary === english ? tradeVisualCopy(english, language) : summary
}
