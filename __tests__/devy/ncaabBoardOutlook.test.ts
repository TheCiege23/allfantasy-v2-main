// @vitest-environment node
/**
 * The figure a devy board orders a college basketball prospect by (lib/devy/ncaabProspectProfile.ts
 * `ncaabBoardOutlook`). Synthetic table, no network, no database.
 *
 * 🛑 WHY THERE IS A FLOOR. "Order by measured draft outlook" alone lists the best recruits LAST: a top-25 recruit
 * still in college is rare, so his cell never reaches the minimum n and he has no outlook at all. Production,
 * 2026-12-22: 38 top-25 recruits with none, 552 lower-ranked prospects with one.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import type { BasketballDraftRateCell } from '@/lib/devy/basketballDraftRates'
import { ncaabBoardOutlook } from '@/lib/devy/ncaabProspectProfile'

const cell = (position: 'G' | 'F' | 'C', rankMin: number, rankMax: number, recruits: number, byDraftOffset: number[], overall = 31): BasketballDraftRateCell => {
  const drafted = byDraftOffset.reduce((a, n) => a + n, 0)
  return { position, rankMin, rankMax, recruits, drafted, rate: drafted / recruits, slots: [{ overall, count: drafted }], byDraftOffset }
}

/** Rank 1-10 is thin at every position, as in production. Guards 51-100 are thick; forwards and centres only pooled. */
const TABLE: BasketballDraftRateCell[] = [
  cell('G', 51, 101, 120, [2, 8, 5, 2, 1]),
  cell('F', 51, 101, 40, [1, 2, 2, 1, 0]),
  cell('C', 51, 101, 20, [0, 2, 0, 0, 0]),
  cell('G', 1, 11, 20, [11, 0, 1, 0, 0], 1),
  cell('F', 1, 11, 20, [16, 2, 0, 0, 0], 1),
  cell('C', 1, 11, 10, [7, 0, 1, 0, 0], 1),
]

const at = (position: string | null, recruitingRanking: number | null, collegeYear: number | null, draftProjectionScore: number | null = null, table = TABLE) =>
  ncaabBoardOutlook({ position, recruitingRanking, collegeYear, draftProjectionScore, table })

describe('ncaabBoardOutlook', () => {
  it('a stored outlook is the figure, and is not a floor', () => {
    expect(at('G', 60, 2, 13.6)).toEqual({ pct: 13.6, floor: false })
    // Whatever his rank: the stored figure was measured from his real class.
    expect(at('G', 5, 2, 44)).toEqual({ pct: 44, floor: false })
  })

  it('a top recruit with no outlook takes a lower band at the same point of the window, as a floor', () => {
    // A sophomore guard ranked 5. His own band is too thin; guards 51-100 after one draft: 16 of 118.
    expect(at('G', 5, 2)).toEqual({ pct: 13.6, floor: true })
  })

  it('the lower band is read the way an outlook is: his position, else the band over every position', () => {
    // A sophomore centre ranked 5: centres 51-100 are thin alone (20), so the band over every position, 23 of 177.
    expect(at('C', 5, 2)).toEqual({ pct: 13, floor: true })
  })

  it('takes the best measured lower band, not merely the nearest', () => {
    const table = [...TABLE, cell('G', 26, 51, 100, [0, 5, 5, 0, 0])]
    // Guards 26-50 after one draft: 10 of 100. Guards 51-100: 16 of 118. He is at least as likely as either.
    expect(at('G', 15, 2, null, table)).toEqual({ pct: 13.6, floor: true })
  })

  it('extrapolates nothing: no measured band below him, no figure', () => {
    // A senior: three drafts gone, and what is left of every lower band is under the minimum n.
    expect(at('G', 5, 4)).toBeNull()
    // Already in the lowest band the table holds, with no stored outlook.
    expect(at('G', 60, 2)).toBeNull()
  })

  it('needs a rank and a class year to place him', () => {
    expect(at('G', null, 2)).toBeNull()
    expect(at('G', 5, null)).toBeNull()
    expect(at('G', 5, 0)).toBeNull()
    expect(at('G', 400, 2)).toBeNull()
  })

  it('a zero or junk stored outlook is no outlook', () => {
    expect(at('G', 5, 2, 0)).toEqual({ pct: 13.6, floor: true })
    expect(at('G', 5, 2, Number.NaN)).toEqual({ pct: 13.6, floor: true })
  })
})
