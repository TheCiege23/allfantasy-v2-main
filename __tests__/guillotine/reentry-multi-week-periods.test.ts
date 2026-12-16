/**
 * Redemption with MULTI-WEEK chop periods (2026-12-15).
 *
 * `GuillotineSeason.currentScoringPeriod` only ever holds a period's LAST week. The re-entry draft opened at
 * "redemption week − 1", which a multi-week league never reaches: with periods ending on weeks 2, 4 and 6 and
 * Redemption in week 6, the tick waited at 4 and then recorded the comeback as missed at 6. Every week the rules page
 * offered could fail that way.
 *
 * Now: the draft opens once the last period that ends BEFORE the redemption week's own period has been recorded, and
 * is missed only once that week's own period has been. A week inside the first chop period has nobody to bring back,
 * so the validator refuses it. A one-week league decides exactly as it always did.
 */
import { describe, expect, it } from 'vitest'
import { reentryDraftDecision, reentryOpensAfterWeek } from '@/lib/guillotine/reentryDraft'
import { firstRedemptionWeek, normalizeRedemption, type GuillotineRedemption } from '@/lib/guillotine/redemption'
import { normalizeGuillotineRulesPatch } from '@/lib/guillotine/guillotineRules'
import { periodEndWeek } from '@/lib/guillotine/eliminationPeriods'

const on = (week: number): GuillotineRedemption => ({ enabled: true, week, lookbackWeeks: 2, returningTeams: 1, pickSeconds: 120 })
const decide = (week: number, currentScoringPeriod: number, periodWeeks: number, startWeek: number) =>
  reentryDraftDecision({ redemption: on(week), run: null, currentScoringPeriod, seasonComplete: false, periodWeeks, startWeek })

/** The decision as it was before 2026-12-15, kept here as the control for one-week leagues. */
const legacy = (week: number, currentScoringPeriod: number) => (currentScoringPeriod >= week ? 'missed' : currentScoringPeriod >= week - 1 ? 'open' : 'wait')

describe('the audited case: two-week periods ending on weeks 2, 4, 6, Redemption in week 6', () => {
  it('🛑 opens once the week 4 chop is recorded, and not before', () => {
    expect(decide(6, 0, 2, 1)).toBe('wait')
    expect(decide(6, 2, 2, 1)).toBe('wait')
    expect(decide(6, 4, 2, 1)).toBe('open')
  })
  it('missed only once week 6, its own period, has been recorded', () => {
    expect(decide(6, 6, 2, 1)).toBe('missed')
    expect(decide(6, 8, 2, 1)).toBe('missed')
  })
  it('week 5 is in the same period as week 6, so it opens at the same moment', () => {
    expect(decide(5, 2, 2, 1)).toBe('wait')
    expect(decide(5, 4, 2, 1)).toBe('open')
    expect(decide(5, 6, 2, 1)).toBe('missed')
  })
})

describe('the decision table, period lengths 1 to 4', () => {
  // [period length, first chop week, redemption week, the recorded week that opens it, its own period's last week]
  const table: Array<[number, number, number, number, number]> = [
    [1, 1, 2, 1, 2],
    [1, 1, 8, 7, 8],
    [1, 3, 4, 3, 4],
    [1, 3, 10, 9, 10],
    [2, 1, 3, 2, 4],
    [2, 1, 4, 2, 4],
    [2, 1, 5, 4, 6],
    [2, 1, 6, 4, 6],
    [2, 2, 4, 3, 5],
    [2, 2, 7, 5, 7],
    [3, 1, 4, 3, 6],
    [3, 1, 6, 3, 6],
    [3, 1, 7, 6, 9],
    [3, 2, 5, 4, 7],
    [3, 2, 9, 7, 10],
    [4, 1, 5, 4, 8],
    [4, 1, 8, 4, 8],
    [4, 1, 9, 8, 12],
    [4, 3, 7, 6, 10],
    [4, 3, 12, 10, 14],
  ]
  it.each(table)('%i-week periods from week %i, Redemption in week %i: opens after week %i, missed at week %i', (n, start, week, opensAfter, ownEnd) => {
    expect(reentryOpensAfterWeek(week, start, n)).toBe(opensAfter)
    expect(periodEndWeek(week, start, n)).toBe(ownEnd)
    // `currentScoringPeriod` only takes period-end values (0 before the first chop): walk them all.
    const recorded = [0]
    for (let end = start + n - 1; end <= ownEnd + 2 * n; end += n) recorded.push(end)
    for (const cur of recorded) {
      const want = cur >= ownEnd ? 'missed' : cur >= opensAfter ? 'open' : 'wait'
      expect(decide(week, cur, n, start), `recorded through week ${cur}`).toBe(want)
    }
    // It opens exactly once on the way: at the period before its own, never skipped.
    expect(recorded.filter((cur) => decide(week, cur, n, start) === 'open')).toEqual([opensAfter])
  })

  it('🛑 every week the validator accepts gets its draft, for every period length and first chop week', () => {
    for (const n of [1, 2, 3, 4]) {
      for (const start of [1, 2, 3, 5]) {
        for (let week = firstRedemptionWeek(start, n); week <= 20; week++) {
          expect(normalizeRedemption({ enabled: true, week, lookbackWeeks: 2 }, { startWeek: start, endWeek: 20, periodWeeks: n }).ok, `n=${n} start=${start} week=${week}`).toBe(true)
          const opened: number[] = []
          for (let cur = start + n - 1; cur <= 24; cur += n) {
            const d = decide(week, cur, n, start)
            if (d === 'open') opened.push(cur)
            // Once it could open it is never "wait" again: the tick that reads 'open' runs it.
            if (d === 'missed') break
          }
          expect(opened.length, `n=${n} start=${start} week=${week} never opened`).toBe(1)
        }
      }
    }
  })
})

describe('a one-week league is unchanged', () => {
  it('🛑 decides exactly as before for every week and every recorded period, with or without the new arguments', () => {
    for (let week = 1; week <= 18; week++) {
      for (let cur = 0; cur <= 20; cur++) {
        const want = legacy(week, cur)
        // As the tick calls it for a one-week league: the period length, and no first chop week (it does not read one).
        expect(reentryDraftDecision({ redemption: on(week), run: null, currentScoringPeriod: cur, seasonComplete: false, periodWeeks: 1 }), `week ${week}, recorded ${cur}`).toBe(want)
        // As it was always called.
        expect(reentryDraftDecision({ redemption: on(week), run: null, currentScoringPeriod: cur, seasonComplete: false }), `week ${week}, recorded ${cur}`).toBe(want)
      }
    }
  })
  it('the validator accepts and refuses the same weeks, with the same message', () => {
    const bounds = { startWeek: 2, endWeek: 18 }
    for (const b of [bounds, { ...bounds, periodWeeks: 1 }]) {
      expect(normalizeRedemption({ enabled: true, week: 2, lookbackWeeks: 2 }, b)).toEqual({ ok: false, message: 'The redemption week must be between week 3 and week 18, so at least one chop comes before it.' })
      expect(normalizeRedemption({ enabled: true, week: 3, lookbackWeeks: 2 }, b).ok).toBe(true)
      expect(normalizeRedemption({ enabled: true, week: 18, lookbackWeeks: 2 }, b).ok).toBe(true)
      expect(normalizeRedemption({ enabled: true, week: 19, lookbackWeeks: 2 }, b).ok).toBe(false)
    }
    expect(firstRedemptionWeek(2)).toBe(3)
    expect(firstRedemptionWeek(2, 1)).toBe(3)
  })
})

describe('a week with no chop before it is refused', () => {
  it('🛑 a week inside the first chop period: nobody has been chopped, so its draft could never open', () => {
    // Two-week periods from week 1: the first chop is at the end of week 2.
    expect(reentryOpensAfterWeek(1, 1, 2)).toBeNull()
    expect(reentryOpensAfterWeek(2, 1, 2)).toBeNull()
    expect(reentryOpensAfterWeek(3, 1, 2)).toBe(2)
    // Left as it is, such a week never opens: it waits, then is missed with the first chop.
    expect(decide(2, 0, 2, 1)).toBe('wait')
    expect(decide(2, 2, 2, 1)).toBe('missed')

    const bounds = { startWeek: 1, endWeek: 18, periodWeeks: 2 }
    const refused = normalizeRedemption({ enabled: true, week: 2, lookbackWeeks: 2 }, bounds)
    expect(refused).toEqual({ ok: false, message: 'The redemption week must be between week 3 and week 18, so at least one chop comes before it. The first chop is at the end of week 2.' })
    expect(normalizeRedemption({ enabled: true, week: 3, lookbackWeeks: 2 }, bounds).ok).toBe(true)
    // Four-week periods from week 3: weeks 3 to 6 are the first period.
    for (const week of [4, 5, 6]) expect(normalizeRedemption({ enabled: true, week, lookbackWeeks: 2 }, { startWeek: 3, endWeek: 18, periodWeeks: 4 }).ok, `week ${week}`).toBe(false)
    expect(normalizeRedemption({ enabled: true, week: 7, lookbackWeeks: 2 }, { startWeek: 3, endWeek: 18, periodWeeks: 4 }).ok).toBe(true)
    // Off always goes through.
    expect(normalizeRedemption({ enabled: false }, bounds).ok).toBe(true)
  })

  it('says so plainly when no week is left at all', () => {
    const none = normalizeRedemption({ enabled: true, week: 6, lookbackWeeks: 2 }, { startWeek: 3, endWeek: 6, periodWeeks: 4 })
    expect(none).toEqual({ ok: false, message: 'There is no week for Redemption: the first chop is at the end of week 6, and the last chop week is week 6.' })
  })

  it('the rules patch checks the week against the period length the save ends up with', () => {
    const red = { enabled: true, week: 3, lookbackWeeks: 2 }
    // Saved as one-week periods: week 3 is fine from week 2.
    expect(normalizeGuillotineRulesPatch({ redemption: red }, { startWeek: 2, seasonWeeks: 18 }).ok).toBe(true)
    expect(normalizeGuillotineRulesPatch({ redemption: red }, { startWeek: 2, seasonWeeks: 18, periodWeeks: 1 }).ok).toBe(true)
    // Saved as two-week periods: weeks 2 and 3 are the first period.
    const saved = normalizeGuillotineRulesPatch({ redemption: red }, { startWeek: 2, seasonWeeks: 18, periodWeeks: 2 })
    expect(saved.ok).toBe(false)
    if (!saved.ok) expect(saved.error.field).toBe('redemption')
    // The period length sent in the SAME save wins over the saved one, both ways.
    expect(normalizeGuillotineRulesPatch({ periodWeeks: 2, redemption: red }, { startWeek: 2, seasonWeeks: 18, periodWeeks: 1 }).ok).toBe(false)
    expect(normalizeGuillotineRulesPatch({ periodWeeks: 1, redemption: red }, { startWeek: 2, seasonWeeks: 18, periodWeeks: 2 }).ok).toBe(true)
    expect(normalizeGuillotineRulesPatch({ periodWeeks: 2, redemption: { ...red, week: 4 } }, { startWeek: 2, seasonWeeks: 18, periodWeeks: 1 }).ok).toBe(true)
  })
})

describe('a multi-week league whose first chop week is not known', () => {
  it('decides nothing rather than guess where the periods fall', () => {
    expect(reentryDraftDecision({ redemption: on(6), run: null, currentScoringPeriod: 4, seasonComplete: false, periodWeeks: 2 })).toBe('wait')
  })
})
