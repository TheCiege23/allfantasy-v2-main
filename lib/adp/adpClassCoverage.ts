/**
 * Does an ADP board know this year's draft class?
 *
 * An ADP board for season Y lists the players who entered the league in Y, so the newest class in
 * `data/nfl-draft-capital.json` dates it, whatever timestamp the row carries. That is how the old
 * committed export was caught in 2026: written every morning, and holding none of that year's rookies.
 *
 * Measured, rounds 1-2 defenders present by class: a present class lands at 80-93%, a missing one at
 * 0%. The 40% threshold sits far below the observed floor and far above zero, so ordinary variation (a
 * deep pick with no ADP, a name spelled differently) cannot trip it.
 */

import capitalRaw from '@/data/nfl-draft-capital.json'

interface CapitalRow {
  name: string
  draftRound: number
  draftYear: number
}

const CAPITAL = capitalRaw as unknown as CapitalRow[]

/**
 * Letters and spaces only, so
 * `T.J. Watt` and `Ja'Marr Chase` reduce the same way on both sides of the comparison.
 */
export function normalizeCoverageName(s: string): string {
  return String(s)
    .toLowerCase()
    .replace(/[^a-z ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * The NFL draft runs in late April. Treating a class as "expected" only from 1 June leaves a
 * month of slack, so a run on 1 May does not penalise a file while the release is still being
 * published. Same rule as the freshness script's `latestCompletedDraft`.
 */
export function latestCompletedDraftYear(now: Date): number {
  const y = now.getUTCFullYear()
  return now.getUTCMonth() >= 5 ? y : y - 1
}

/** Below this percentage the file is judged not to list the class at all. */
export const COVERAGE_MIN_PRESENT_PCT = 40

export interface AdpClassCoverage {
  /** The class the board is being asked to cover. */
  expectedClass: number
  cohortSize: number
  present: number
  presentPct: number
  coversExpectedClass: boolean
  /** Set when the reference table is itself behind and cannot date anything. */
  indeterminate: boolean
}

/**
 * Pure measurement. `names` is every player name the board lists.
 *
 * ⚠ AN INDETERMINATE RESULT IS NOT A FAILING ONE. If `nfl-draft-capital.json` is itself stale it
 * cannot date the board, and guessing "stale" there would blame the board for a fault in a
 * different artifact. `coversExpectedClass` stays true and `indeterminate` says why — the freshness script reports the reference's own staleness.
 */
export function measureAdpClassCoverage(
  names: readonly string[],
  now: Date = new Date(),
): AdpClassCoverage {
  const expectedClass = latestCompletedDraftYear(now)
  const newestClass = CAPITAL.reduce(
    (max, r) => (Number.isFinite(r.draftYear) && r.draftYear > max ? r.draftYear : max),
    0,
  )

  if (newestClass < expectedClass) {
    return {
      expectedClass,
      cohortSize: 0,
      present: 0,
      presentPct: 0,
      coversExpectedClass: true,
      indeterminate: true,
    }
  }

  const cohort = CAPITAL.filter((r) => r.draftYear === newestClass && r.draftRound <= 2)
  if (cohort.length === 0) {
    return {
      expectedClass,
      cohortSize: 0,
      present: 0,
      presentPct: 0,
      coversExpectedClass: true,
      indeterminate: true,
    }
  }

  const haystack = new Set(names.map(normalizeCoverageName))
  const present = cohort.filter((r) => haystack.has(normalizeCoverageName(r.name))).length
  const presentPct = (present / cohort.length) * 100

  return {
    expectedClass,
    cohortSize: cohort.length,
    present,
    presentPct: Number(presentPct.toFixed(1)),
    coversExpectedClass: presentPct >= COVERAGE_MIN_PRESENT_PCT,
    indeterminate: false,
  }
}
