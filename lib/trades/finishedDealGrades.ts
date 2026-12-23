/**
 * Both teams' letters on a FINISHED trade, in the one shape every trade screen draws (`DealGrades`).
 *
 * A finished row already carries its grade: read from one team's side (`leagueGrade`), or as the letters saved when an
 * AllFantasy trade was accepted (the decision receipt). Nothing here grades anything. It re-shapes what the row
 * holds, so the league page's Trade history, an open offer and the Trade Center cannot show different letters for
 * one trade. Until 2026-12-23 the league page's history drew no letter at all, and its rows carried no `dealGrades`.
 * Pure.
 */
import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import { suggestionGradeFrom } from '@/lib/league-trade-engine/proposalPackageGrades'
import { gradeReasons } from './gradeReasons'
import { pairGrades, type DealGrades } from './teamGrades'

/** The ids `tradeSides` gives the two teams of a row that names no AllFantasy roster. */
const YOU = 'you'
const THEM = 'them'

/**
 * A two-team trade graded from the side that gave `give`: that team is `you`, the other is `them`.
 * The reasons explain the `you` letter, so they ride only when the reader IS that team.
 */
export function twoTeamDealGrades(grade: TradeGradeView | null | undefined, opts: { detail: boolean; readerIsYou: boolean }): DealGrades | null {
  if (!grade) return null
  return {
    teams: pairGrades(suggestionGradeFrom(grade), YOU, THEM),
    ...(opts.readerIsYou ? { why: gradeReasons(grade, { detail: opts.detail }) } : {}),
  }
}

type FinishedRow = { dealGrades?: DealGrades | null; leagueGrade?: TradeGradeView | null; leagueGradeSide?: 'viewer' | 'proposer' }

/** A finished row that holds a grade the letters can be read from, and has none yet. */
export function lacksLetters(row: FinishedRow): boolean {
  return !row.dealGrades && Boolean(row.leagueGrade) && row.leagueGradeSide !== 'proposer'
}

/**
 * Both letters on every finished row that carries a grade read from its `you` side. A row that already has letters,
 * has no grade, or is graded from the proposer's side (its teams are real rosters, not `you` and `them`) is returned
 * as it came.
 */
export function withFinishedLetters<T extends FinishedRow>(
  rows: readonly T[],
  detail: boolean,
  readerIsYou: (row: T) => boolean = () => true,
): Array<T & { dealGrades?: DealGrades | null }> {
  return rows.map((row) => (lacksLetters(row) ? { ...row, dealGrades: twoTeamDealGrades(row.leagueGrade, { detail, readerIsYou: readerIsYou(row) }) } : row))
}

type SavedDecision = { rosterId: string; grade: string | null; valueGiven: number | null; valueReceived: number | null }
const LETTERS = ['A', 'B', 'C', 'D', 'F'] as const
const letterOf = (decision: SavedDecision | undefined) => LETTERS.find((letter) => letter === decision?.grade?.trim()) ?? null

/**
 * The letters saved when an AllFantasy trade was accepted, one for each team (`tradeDecisionReceipt.ts`).
 *
 * All or nothing: a receipt missing any team's letter shows none, because one team's letter beside a blank reads as
 * a verdict on the other team. A value the receipt did not save is 0, which the price line treats as "not known".
 */
export function savedDealGrades(decisions: readonly SavedDecision[] | null | undefined, rosterIds: readonly string[]): DealGrades | null {
  if (!decisions?.length || rosterIds.length < 2) return null
  const rows = rosterIds.map((rosterId) => decisions.find((decision) => decision.rosterId === rosterId))
  const letters = rows.map(letterOf)
  if (letters.some((letter) => letter == null)) return null
  return {
    teams: rosterIds.map((rosterId, i) => ({
      rosterId,
      grade: {
        graded: true as const,
        letter: letters[i]!,
        // Two teams: the other team's letter. Three or more: no screen reads it, so the team's own.
        partnerLetter: rosterIds.length === 2 ? letters[1 - i]! : letters[i]!,
        label: '',
        giveValue: rows[i]!.valueGiven ?? 0,
        getValue: rows[i]!.valueReceived ?? 0,
      },
    })),
  }
}
