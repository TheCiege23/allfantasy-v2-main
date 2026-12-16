/**
 * A Guilly season has to be able to finish (2026-12-16, audit findings 2.1, 2.2, 2.4 and 5.5).
 *
 * Creation plans a large league's extra chops for its first weeks, by week number. Three things then broke that plan
 * without anybody being told: a first chop week moved past those weeks, a Redemption that put teams back with no
 * chops left for them, and a "reset" to one chop a week that such a league can never finish with.
 *
 * Everything here is the pure calendar the engine, creation and both editors share. No database.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('server-only', () => ({}))

import {
  calendarFitMessage,
  calendarReturning,
  guillotineCalendarFit,
  guillotineSeasonPreview,
  isStandardChopSchedule,
  latestFirstChopWeek,
  scheduleForFirstChopWeek,
  standardChopSchedule,
  type CalendarFitInput,
} from '@/lib/guillotine/calendarFit'
import { DEFAULT_ADVANCED, describeSchedule, type GuillotineAdvanced } from '@/lib/guillotine/chopSchedule'
import { checkFirstChopWeek } from '@/lib/guillotine/guillotineFirstChopWeek'
import { keepDecidedWeeks } from '@/lib/guillotine/guillotineAdvancedSettings'
import { DEFAULT_REDEMPTION } from '@/lib/guillotine/redemption'
import type { LeagueCalendar } from '@/lib/guillotine/leagueCalendar'

const nfl = (over: Partial<CalendarFitInput> = {}): CalendarFitInput & { periodWeeks: number } => ({
  teamCount: 12, startWeek: 1, endWeek: 18, baseChops: 1, advanced: DEFAULT_ADVANCED, threshold: 1, finalPeriods: 0, periodWeeks: 1, ...over,
})
/** A 22-team NFL league, as creation plans it: double chops for the first weeks, then one a week. */
const big = (over: Partial<CalendarFitInput> = {}) => {
  const base = nfl({ teamCount: 22, ...over })
  return { ...base, advanced: over.advanced ?? standardChopSchedule(nfl({ teamCount: 22 }))! }
}

describe('Redemption puts teams back, and each one needs another chop', () => {
  // 18 teams in weeks 1-17 is exactly enough chops for one a week.
  const exact = nfl({ teamCount: 18, endWeek: 17 })
  it('🛑 a season with exactly enough chops no longer fits once two teams come back', () => {
    expect(guillotineCalendarFit(exact).fits).toBe(true)
    const fit = guillotineCalendarFit({ ...exact, returning: { week: 6, teams: 2 } })
    expect(fit).toMatchObject({ fits: false, survivorsAtEnd: 3 })
    expect(calendarFitMessage({ ...exact, returning: { week: 6, teams: 2 } }, fit)).toContain('2 coming back in week 6')
  })

  it('with room to spare it fits, and finishes later by the teams that came back', () => {
    const roomy = nfl({ teamCount: 12 })
    expect(guillotineCalendarFit(roomy).finishWeek).toBe(11)
    expect(guillotineCalendarFit({ ...roomy, returning: { week: 6, teams: 2 } })).toMatchObject({ fits: true, finishWeek: 13 })
  })

  it('never brings back more teams than have been chopped, and nobody after the season is over', () => {
    // Week 2: one team is gone, so only one can return.
    expect(guillotineCalendarFit(nfl({ teamCount: 5, returning: { week: 2, teams: 4 } })).finishWeek).toBe(5)
    expect(guillotineCalendarFit(nfl({ teamCount: 5, returning: { week: 10, teams: 2 } })).finishWeek).toBe(4)
  })

  it('the preview strip says who came back in that week, and agrees with the check', () => {
    const input = nfl({ teamCount: 12, returning: { week: 6, teams: 2 } })
    const { weeks, fit } = guillotineSeasonPreview(input)
    expect(weeks.find((w) => w.week === 6)).toMatchObject({ returned: 2, aliveAfter: 8 })
    expect(weeks.filter((w) => w.returned)).toHaveLength(1)
    expect(fit).toEqual(guillotineCalendarFit(input))
    expect(weeks[weeks.length - 1]).toMatchObject({ week: 13, aliveAfter: 1 })
  })

  it('off, or with no week set, adds nothing', () => {
    expect(calendarReturning({ enabled: false, week: 6, returningTeams: 2 })).toBeNull()
    expect(calendarReturning({ enabled: true, week: null, returningTeams: 2 })).toBeNull()
    expect(calendarReturning({ enabled: true, week: 6, returningTeams: 2 })).toEqual({ week: 6, teams: 2 })
  })
})

describe('the standard schedule', () => {
  it('is one a week when that finishes, and the planned opening double chops when it does not', () => {
    expect(standardChopSchedule(nfl())).toEqual(DEFAULT_ADVANCED)
    const planned = standardChopSchedule(nfl({ teamCount: 22 }))!
    expect(planned.steps[0]).toEqual({ fromWeek: 1, chops: 2 })
    expect(guillotineCalendarFit(nfl({ teamCount: 22, advanced: planned })).fits).toBe(true)
    expect(isStandardChopSchedule(big())).toBe(true)
  })

  it('a schedule the commissioner wrote is not standard', () => {
    expect(isStandardChopSchedule(big({ advanced: { ...DEFAULT_ADVANCED, steps: [{ fromWeek: 1, chops: 3 }, { fromWeek: 9, chops: 1 }] } }))).toBe(false)
  })
})

describe('moving the first chop week', () => {
  it('🛑 a large league’s opening double chops move with it: left behind, the season cannot finish', () => {
    const planned = big().advanced
    const doubles = planned.steps[1]!.fromWeek - 1
    const at3 = big({ startWeek: 3, advanced: planned })
    expect(guillotineCalendarFit(at3).fits).toBe(false)
    const moved = scheduleForFirstChopWeek(at3, 1)
    expect(moved.steps).toEqual([{ fromWeek: 3, chops: 2 }, { fromWeek: 3 + doubles, chops: 1 }])
  })

  it('a schedule that still fits, or one written by week on purpose, is left alone', () => {
    const plain = nfl({ startWeek: 4 })
    expect(scheduleForFirstChopWeek(plain, 1)).toBe(plain.advanced)
    const own: GuillotineAdvanced = { ...DEFAULT_ADVANCED, steps: [{ fromWeek: 5, chops: 2 }, { fromWeek: 8, chops: 1 }] }
    const at10 = nfl({ teamCount: 17, startWeek: 10, advanced: own })
    expect(guillotineCalendarFit(at10).fits).toBe(false)
    expect(scheduleForFirstChopWeek(at10, 1)).toBe(own)
  })

  it('names the latest first chop week that still finishes', () => {
    expect(latestFirstChopWeek(nfl({ teamCount: 12 }), 1)).toBe(8)
    expect(latestFirstChopWeek(nfl({ teamCount: 18 }), 1)).toBe(2)
  })
})

describe('checkFirstChopWeek: what the commissioner is told', () => {
  const league = (calendar: ReturnType<typeof nfl>, over: Partial<LeagueCalendar> = {}): LeagueCalendar => ({ calendar, redemption: DEFAULT_REDEMPTION, wipeout: false, ...over })

  it('🛑 refuses a start the season cannot finish from, and names the one that works', () => {
    const r = checkFirstChopWeek(league(nfl({ teamCount: 17 })), 10)
    expect(r).toEqual({ ok: false, error: 'Starting in week 10 would leave 8 teams alive after week 18. The latest first chop week that finishes the season is week 3.' })
    expect(checkFirstChopWeek(league(nfl({ teamCount: 17 })), 3)).toEqual({ ok: true, schedule: null })
  })

  it('a start that works once the opening chops move returns the schedule to save beside it', () => {
    const c = big()
    const week = latestFirstChopWeek(c, 1)!
    const r = checkFirstChopWeek(league(c), week)
    expect(r.ok && (week === 1 ? r.schedule === null : r.schedule?.steps[0]?.fromWeek === week)).toBe(true)
    // [control] one week later is refused.
    expect(checkFirstChopWeek(league(c), week + 1).ok).toBe(false)
  })

  it('an earlier start only adds chops and is never refused', () => {
    expect(checkFirstChopWeek(league(nfl({ teamCount: 30, startWeek: 6 })), 2)).toEqual({ ok: true, schedule: null })
  })

  it('🛑 refuses a start that would leave Redemption before anybody has been chopped', () => {
    const redemption = { ...DEFAULT_REDEMPTION, enabled: true, week: 4, returningTeams: 2 }
    const r = checkFirstChopWeek(league(nfl({ teamCount: 8, returning: { week: 4, teams: 2 } }), { redemption }), 5)
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error).toMatch(/Redemption is set for week 4/)
    expect(checkFirstChopWeek(league(nfl({ teamCount: 8, returning: { week: 4, teams: 2 } }), { redemption }), 2).ok).toBe(true)
  })

  it('refuses a start that leaves a special week where a two-week period no longer ends', () => {
    const mlb = nfl({ teamCount: 6, endWeek: 26, periodWeeks: 2, advanced: { ...DEFAULT_ADVANCED, overrides: { 6: 0 } } })
    expect(checkFirstChopWeek(league(mlb), 2)).toMatchObject({ ok: false, error: expect.stringContaining('Week 6 has its own chop count') })
    expect(checkFirstChopWeek(league(mlb), 3).ok).toBe(true)
  })

  it('Wipeout eliminates nobody, so any start week finishes', () => {
    expect(checkFirstChopWeek(league(nfl({ teamCount: 17 }), { wipeout: true }), 15)).toEqual({ ok: true, schedule: null })
  })
})

describe('a week already decided keeps its own chop count', () => {
  const saved: GuillotineAdvanced = { ...DEFAULT_ADVANCED, overrides: { 3: 0, 9: 2 } }
  it('🛑 past weeks cannot be switched to or from "no chop"; later ones can', () => {
    expect(keepDecidedWeeks({ ...saved, overrides: { 4: 0, 9: 0, 11: 2 } }, saved, 4).overrides).toEqual({ 3: 0, 9: 0, 11: 2 })
  })
  it('before any week is decided, everything can change', () => {
    expect(keepDecidedWeeks({ ...saved, overrides: {} }, saved, 0).overrides).toEqual({})
  })
})

describe('the schedule in words', () => {
  it('🛑 opens with the count of the opening weeks, not the base it goes back to later', () => {
    const lines = describeSchedule({ ...DEFAULT_ADVANCED, steps: [{ fromWeek: 1, chops: 2 }, { fromWeek: 5, chops: 1 }] }, 1, 1)
    expect(lines).toEqual(['From week 1: 2 teams a week.', 'From week 5: 1 team a week.'])
  })
  it('a change that starts later leaves the opening line alone', () => {
    expect(describeSchedule({ ...DEFAULT_ADVANCED, steps: [{ fromWeek: 10, chops: 2 }] }, 1, 1)[0]).toBe('From week 1: 1 team a week.')
  })
})
