'use client'

import { FantasyCalcCredit } from '@/components/attribution/FantasyCalcCredit'
import { mayShowFantasyCalc } from '@/lib/fantasycalc-credit'
import { DraftSlotValueTable, readSlotPair } from './DraftSlotValueTable'
import type { DraftPickTradeGrade } from '@/lib/live-draft-engine/draftPickTradeGrade'

/**
 * THE grade on the live-draft pick-trade builder (2026-09-28) — see
 * lib/live-draft-engine/draftPickTradeGrade.ts. Graded: both letters, the label and the league values.
 * Not graded: why, with no letter.
 */
export function readDraftPickTradeGrade(raw: unknown): DraftPickTradeGrade | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const g = raw as Record<string, unknown>
  if (g.graded === true && typeof g.letter === 'string' && typeof g.partnerLetter === 'string') {
    const slots = readSlotPair(g.slots)
    if (slots && ![g.giveValue, g.getValue].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0)) return null
    return {
      graded: true,
      ...(slots ? { slots } : {}),
      letter: g.letter,
      partnerLetter: g.partnerLetter,
      label: typeof g.label === 'string' ? g.label : '',
      giveValue: typeof g.giveValue === 'number' ? g.giveValue : 0,
      getValue: typeof g.getValue === 'number' ? g.getValue : 0,
      recommendation: typeof g.recommendation === 'string' ? g.recommendation : '',
    }
  }
  if (g.graded === false && typeof g.reason === 'string' && g.reason.trim()) return { graded: false, reason: g.reason.trim() }
  return null
}

export function DraftPickTradeGradeLine({
  grade,
  partnerName,
  sport,
}: {
  grade: DraftPickTradeGrade | null | undefined
  partnerName?: string | null
  /** The league's sport: only an NFL grade is made from FantasyCalc values, so only it is credited. */
  sport?: string | null
}) {
  if (!grade) return null
  if (!grade.graded) {
    return (
      <p data-testid="draft-trade-grade-withheld" className="af-core d3-slots d3-note">
        Not graded: {grade.reason}
      </p>
    )
  }
  const credit = sport && mayShowFantasyCalc(sport) ? <FantasyCalcCredit /> : null
  if (grade.slots) return <><DraftSlotValueTable grade={grade} slots={grade.slots} partnerName={partnerName} />{credit}</>
  return (
    <div data-testid="draft-trade-grade" className="af-core d3-slots">
      <p className="font-bold">
        League grade: You {grade.letter} · {partnerName?.trim() || 'Them'} {grade.partnerLetter}
        {grade.label ? <span className="font-semibold"> — {grade.label}</span> : null}
      </p>
      <p>
        You get {Math.round(grade.getValue).toLocaleString()} for {Math.round(grade.giveValue).toLocaleString()} in league value
      </p>
      {credit}
    </div>
  )
}
