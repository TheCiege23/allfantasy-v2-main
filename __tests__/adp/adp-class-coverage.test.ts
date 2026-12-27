/**
 * Does an ADP board know this year's draft class? The nightly import fails its heartbeat when not.
 * The source weights and the file this once measured are gone; see nfl-market-board.test.ts.
 */

import { describe, expect, it } from 'vitest'

import {
  COVERAGE_MIN_PRESENT_PCT,
  latestCompletedDraftYear,
  measureAdpClassCoverage,
  normalizeCoverageName,
} from '@/lib/adp/adpClassCoverage'
import capitalRaw from '@/data/nfl-draft-capital.json'

const CAPITAL = capitalRaw as unknown as Array<{
  name: string
  draftRound: number
  draftYear: number
}>

describe('coverage measurement', () => {
  const now = new Date('2026-08-30T00:00:00Z')
  const expectedClass = latestCompletedDraftYear(now)
  const cohort = CAPITAL.filter((r) => r.draftYear === expectedClass && r.draftRound <= 2)

  it('dates the board from the newest draft class, not from a clock or an mtime', () => {
    // June cutover: a run in May must not demand that year's class yet.
    expect(latestCompletedDraftYear(new Date('2026-05-31T00:00:00Z'))).toBe(2025)
    expect(latestCompletedDraftYear(new Date('2026-06-01T00:00:00Z'))).toBe(2026)
  })

  it('reports a board listing the expected class as covering it', () => {
    const names = cohort.map((r) => r.name)
    const coverage = measureAdpClassCoverage(names, now)
    if (coverage.indeterminate) return // reference itself behind; its own check reports that
    expect(coverage.presentPct).toBeGreaterThanOrEqual(COVERAGE_MIN_PRESENT_PCT)
    expect(coverage.coversExpectedClass).toBe(true)
  })

  it('reports a board missing the expected class as not covering it', () => {
    const coverage = measureAdpClassCoverage(['Some Veteran', 'Another Veteran'], now)
    if (coverage.indeterminate) return
    expect(coverage.coversExpectedClass).toBe(false)
  })

  it('normalizes punctuation the same way on both sides of the comparison', () => {
    expect(normalizeCoverageName("Ja'Marr Chase")).toBe('jamarr chase')
    expect(normalizeCoverageName('T.J. Watt')).toBe('tj watt')
  })
})
