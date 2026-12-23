/**
 * One letter per team, in one shape, whatever the size of the trade. A two-team grade already holds both letters;
 * a 3 to 5 team deal is graded team by team (`lib/decision-os/trade/multiTeamTradeGrade.ts`). The screens draw this
 * and never work out a letter themselves. Pure and client-safe.
 */
import { projectedLetterFor, signedGapPct } from '@/lib/trade-intel/gradeScale'
import type { SuggestionGrade } from '@/lib/trade-intel/partnerRanking'
import type { GradeReason } from './gradeReasons'

export type TeamGrade = { rosterId: string; grade: SuggestionGrade }

/** What an open trade carries for its letters: every team's grade, and whether the deal is even across them. */
export type DealGrades = {
  teams: TeamGrade[]
  /** 3 or more teams only: "Even for all 3 teams". Two teams read the gap between their totals instead. */
  fairness?: { kind: string; label: string } | null
  /** Up to three reasons for the reader's own letter (`gradeReasons.ts`). Absent when the reader is not in the deal. */
  why?: GradeReason[]
}

/** The same grade read by the other team: its own letter first, its own note first, and what it sends for what it gets. */
export function otherSideOf(grade: SuggestionGrade): SuggestionGrade {
  if (!grade.graded) return grade
  const { standingNotes, leagueValueLetter: _mine, partnerForTheirTeam: _basis, ...rest } = grade
  return {
    ...rest,
    letter: grade.partnerLetter,
    partnerLetter: grade.letter,
    giveValue: grade.getValue,
    getValue: grade.giveValue,
    ...(standingNotes?.partner ? { standingNotes: { you: standingNotes.partner } } : {}),
  }
}

/** Both teams of a two-team deal, from the one grade taken on `giveRosterId`'s side. */
export function pairGrades(grade: SuggestionGrade, giveRosterId: string, getRosterId: string): TeamGrade[] {
  return [{ rosterId: giveRosterId, grade }, { rosterId: getRosterId, grade: otherSideOf(grade) }]
}

/**
 * How far apart the two sides are on league value, and what that means on the letter scale: `fair` is a C for both,
 * `close` a B and a D, `far` an A and an F. Null when a side has no value.
 */
export function leaguePriceGap(giveValue: number, getValue: number): { pct: number; verdict: 'fair' | 'close' | 'far' } | null {
  if (!(giveValue > 0) || !(getValue > 0)) return null
  const percentDiff = signedGapPct(giveValue, getValue)
  const letter = projectedLetterFor({ percentDiff, hasSignal: true })
  if (!letter) return null
  return { pct: Math.abs(percentDiff), verdict: letter === 'C' ? 'fair' : letter === 'B' || letter === 'D' ? 'close' : 'far' }
}
