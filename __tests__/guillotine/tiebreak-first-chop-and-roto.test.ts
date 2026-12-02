/**
 * Guillotine audit (2026-12-02), two tiebreak defects:
 *   1. The draft-slot step applied only in week 1, so a league whose first chop moved past the draft skipped the
 *      commissioner's step silently — at the one chop where nothing else separates a tie.
 *   2. A roto chop broke ties with bench FANTASY points, and with season totals summed across fields of
 *      different sizes (12 teams rank 1-12, 8 teams 1-8), rewarding survival of big weeks over play.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { draftSlotTiebreakLastWeek } from '@/lib/guillotine/eliminationPeriods'
import { resolveTiebreak } from '@/lib/guillotine/GuillotineTiebreakResolver'
import { withRotoSeasonTiebreak } from '@/lib/guillotine/nativeGuillotineWeek'

describe('the draft-slot tiebreak applies at the league\'s first chop, whatever week that is', () => {
  const tied = [
    { rosterId: 'early', periodPoints: 90, seasonPointsCumul: 90 },
    { rosterId: 'late', periodPoints: 90, seasonPointsCumul: 90 },
    { rosterId: 'safe', periodPoints: 150, seasonPointsCumul: 150 },
  ]
  const draftSlotByRoster = new Map([['early', 1], ['late', 9], ['safe', 4]])

  it('🛑 first chop in week 6 (drafted late): a tie goes to the later draft slot, by the commissioner\'s order', () => {
    const r = resolveTiebreak({
      candidates: tied, tiebreakerOrder: ['draft_slot', 'random'], teamsPerChop: 1, weekOrPeriod: 6,
      draftSlotByRoster, draftSlotLastWeek: draftSlotTiebreakLastWeek(6, 1), tiebreakSeed: 's',
    } as never)
    expect(r.choppedRosterIds).toEqual(['late'])
    expect(r.stepUsed).toBe('draft_slot')
  })

  it('a later chop still skips it, as before', () => {
    const r = resolveTiebreak({
      candidates: tied, tiebreakerOrder: ['draft_slot', 'random'], teamsPerChop: 1, weekOrPeriod: 7,
      draftSlotByRoster, draftSlotLastWeek: draftSlotTiebreakLastWeek(6, 1), tiebreakSeed: 's',
    } as never)
    expect(r.stepUsed).toBe('random')
  })
})

describe('a roto chop breaks ties in roto units', () => {
  it('🛑 season totals are put on one scale: each period over its own field size', () => {
    // Week 1: 12 teams; "big" was mid-pack (60 of a possible 120). Week 2: 8 teams; "small" topped it (40 of 40).
    const previous = [
      { rosterId: 'big', periodPoints: 60, weekOrPeriod: 1 },
      { rosterId: 'small', periodPoints: 30, weekOrPeriod: 1 },
      ...Array.from({ length: 10 }, (_, i) => ({ rosterId: `w1-${i}`, periodPoints: 50, weekOrPeriod: 1 })),
    ]
    const now = [
      { rosterId: 'big', periodPoints: 20, seasonPointsCumul: 80 },
      { rosterId: 'small', periodPoints: 20, seasonPointsCumul: 50 },
      ...Array.from({ length: 6 }, (_, i) => ({ rosterId: `w2-${i}`, periodPoints: 25, seasonPointsCumul: 25 })),
    ]
    const out = withRotoSeasonTiebreak(now, previous, 2)
    const v = Object.fromEntries(out.map((s) => [s.rosterId, s.seasonPointsCumul]))
    // 60/12 + 20/8 = 7.5 against 30/12 + 20/8 = 5: the order follows the play, on one scale.
    expect(v.big).toBe(7.5)
    expect(v.small).toBe(5)
    // The roto period totals themselves are untouched.
    expect(out.map((s) => s.periodPoints)).toEqual(now.map((s) => s.periodPoints))
  })

  it('a week at or after the one being chopped is not counted twice', () => {
    const out = withRotoSeasonTiebreak([{ rosterId: 'a', periodPoints: 8, seasonPointsCumul: 8 }, { rosterId: 'b', periodPoints: 8, seasonPointsCumul: 8 }], [{ rosterId: 'a', periodPoints: 99, weekOrPeriod: 3 }], 3)
    expect(out.map((s) => s.seasonPointsCumul)).toEqual([4, 4])
  })
})
