'use client'

import { Crown } from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { messagesFor } from '@/lib/i18n/messages'
import { kothHomeMessages } from '@/lib/king-of-the-hill/homeMessages'
import type { CrownBonus } from '@/lib/matchup-center/nativeMatchupModel'

/**
 * "King +10" beside the King of the Hill's score. His total is his starters' points plus the crown's bonus,
 * and nothing on the page said so: 44.8 over a lineup that adds up to 34.8 (King of the Hill test, 2026-12-24).
 *
 * Before any points are in the score it names what the crown will pay for the week.
 */
export function CrownBonusNote({ crown, testId = 'crown-bonus' }: { crown: CrownBonus | null | undefined; testId?: string }) {
  const { language } = useOptionalLanguage()
  if (!crown) return null
  const points = crown.points > 0 ? crown.points : crown.perWeek
  if (!(points > 0)) return null
  const m = messagesFor(kothHomeMessages, language)
  return (
    <span className="nls-crown" data-testid={testId}>
      <Crown size={12} aria-hidden />
      {m.kingBonus(Number.isInteger(points) ? String(points) : points.toFixed(1))}
      <span className="nls-sr">{` ${crown.points > 0 ? m.kingBonusScored : m.kingBonusDue}`}</span>
    </span>
  )
}
