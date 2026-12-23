'use client'

import type { SuggestionGrade } from '@/lib/trade-intel/partnerRanking'

/**
 * THE grade on a suggested package in "Propose a Trade" (2026-09-28), in one line: both letters, yours first. A
 * withheld grade says why with no letter. See lib/league-trade-engine/proposalPackageGrades.ts. The deal being
 * composed shows the full block, `DealGrade` (components/trades/TradeParts.tsx).
 */
export function ComposerGradeLine({
  grade,
  partnerName,
  testId = 'composer-grade',
}: {
  grade: SuggestionGrade | null | undefined
  partnerName?: string | null
  testId?: string
}) {
  if (!grade) return null
  if (!grade.graded) {
    return (
      <span data-testid={`${testId}-withheld`} className="mt-1 block text-[12px] leading-snug text-amber-200/80">
        Not graded: {grade.reason}
      </span>
    )
  }
  return (
    <span data-testid={testId} className="mt-1 block text-[12px] font-semibold text-white/85">
      For you: {grade.letter} · For {partnerName?.trim() || 'them'}: {grade.partnerLetter}
    </span>
  )
}
