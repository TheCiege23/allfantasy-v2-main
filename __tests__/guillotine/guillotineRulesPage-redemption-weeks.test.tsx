/**
 * The Guilly rules page only offers redemption weeks that can run (2026-12-15).
 *
 * A comeback needs a chop before it, and with multi-week periods the first chop lands at the END of the first
 * period. The page offered every week after the first chop WEEK, so a two-week league was offered week 2: nobody has
 * been chopped by then, the re-entry draft never opened, and Redemption was recorded as missed without a word.
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { GuillotineRulesPage } from '@/components/league-settings/home/GuillotineRulesPage'
import { DEFAULT_ADVANCED } from '@/lib/guillotine/chopSchedule'
import { DEFAULT_REDEMPTION } from '@/lib/guillotine/redemption'

const RULES = {
  teamsPerChop: 1, eliminationEndWeek: 12, endgame: 'last_team_standing',
  tiebreakerOrder: ['bench_points', 'season_points', 'previous_period', 'draft_slot', 'commissioner', 'random'],
  statCorrectionHours: 48, dangerMarginPoints: 10, rosterReleaseTiming: 'next_waiver_run', aiRecapAuto: true,
  faabOnChop: 'keep', faabOnChopPercent: 100, bestBall: false, periodWeeks: 1, chopScoring: 'points', byeDay: false,
  chopListOrder: 'chop_top', freeAgencyFromWeek: null, tradesAllowed: false, tradesCloseAtTeamsLeft: null,
  redemption: DEFAULT_REDEMPTION,
}
const ON = (week: number) => ({ enabled: true, week, lookbackWeeks: 2, returningTeams: 1, pickSeconds: 120 })

/** GET answers the view; every PATCH is accepted as sent and collected. */
function mount(over: { rules?: Record<string, unknown>; startWeek?: number; redemptionLocked?: boolean } = {}) {
  const patches: Array<Record<string, unknown>> = []
  const initial = {
    rules: { ...RULES, ...over.rules }, startWeek: over.startWeek ?? 1, seasonWeeks: 18, endgameLocked: false, bestBallLocked: false,
    periodWeeksAvailable: true, canEditPaid: false, aiRecapAvailable: false, advanced: DEFAULT_ADVANCED, teamCount: 6,
    ...(over.redemptionLocked ? { redemptionLocked: true } : {}),
  }
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if ((init?.method ?? 'GET') === 'GET') return { ok: true, json: async () => initial }
    const body = JSON.parse(String(init!.body)) as Record<string, unknown>
    patches.push(body)
    if ('eliminationStartWeek' in body) return { ok: true, json: async () => ({ ok: true, config: { eliminationStartWeek: body.eliminationStartWeek, eliminationEndWeek: 12 } }) }
    return { ok: true, json: async () => ({ ok: true, ...initial, rules: { ...initial.rules, ...(body.rules as object) } }) }
  }))
  render(<GuillotineRulesPage leagueId="L1" />)
  return patches
}
const ready = () => screen.findByTestId('guillotine-rules')
const weekSelect = () => screen.getByTestId('guillotine-rules-redemption-week') as HTMLSelectElement
const offered = () => [...weekSelect().options].filter((o) => !o.disabled).map((o) => Number(o.value))
const shown = () => [...weekSelect().options].map((o) => Number(o.value))
const set = (testId: string, value: number) => fireEvent.change(screen.getByTestId(testId), { target: { value: String(value) } })
const savedRules = async (patches: Array<Record<string, unknown>>) => {
  fireEvent.click(screen.getByTestId('lsh-save'))
  await vi.waitFor(() => expect(patches.some((p) => 'rules' in p)).toBe(true))
  return patches.find((p) => 'rules' in p)!.rules as Record<string, unknown>
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the weeks offered for Redemption', () => {
  it.each([
    // [period length, first chop week, the first week offered]
    [1, 1, 2],
    [1, 2, 3],
    [2, 1, 3],
    [2, 2, 4],
    [3, 1, 4],
    [4, 1, 5],
    [4, 3, 7],
  ])('🛑 %i-week periods from week %i: week %i is the first one offered, through the last chop week', async (periodWeeks, startWeek, first) => {
    mount({ rules: { periodWeeks }, startWeek })
    await ready()
    fireEvent.click(screen.getByTestId('guillotine-rules-redemption'))
    expect(shown()).toEqual(Array.from({ length: 12 - first + 1 }, (_, i) => first + i))
    expect(offered()).toEqual(shown())
    // The week it starts on is one of them.
    expect(offered()).toContain(Number(weekSelect().value))
    expect(screen.queryByTestId('guillotine-rules-redemption-too-early')).toBeNull()
  })

  it('with no week after the first chop, Redemption cannot be turned on', async () => {
    // Four-week periods from week 9: the first chop is at the end of week 12, the last chop week.
    mount({ rules: { periodWeeks: 4 }, startWeek: 9 })
    await ready()
    expect((screen.getByTestId('guillotine-rules-redemption') as HTMLInputElement).disabled).toBe(true)
  })
})

describe('a week that stops working is moved, not left to be refused', () => {
  it('🛑 switching to two-week periods moves a week 2 comeback to week 3, and Save sends both', async () => {
    const patches = mount({ rules: { redemption: ON(2) } })
    await ready()
    expect(weekSelect().value).toBe('2')
    set('guillotine-rules-period-weeks', 2)
    expect(weekSelect().value).toBe('3')
    expect(offered()[0]).toBe(3)
    expect(shown()).not.toContain(2)
    expect(await savedRules(patches)).toEqual({ periodWeeks: 2, redemption: ON(3) })
  })

  it('a later first chop week moves it too', async () => {
    const patches = mount({ rules: { redemption: ON(3) } })
    await ready()
    set('lsh-first-chop-input', 4)
    expect(weekSelect().value).toBe('5')
    expect(await savedRules(patches)).toEqual({ redemption: ON(5) })
    // Redemption is saved first (2026-12-16): a first chop week past the saved Redemption week is refused.
    await waitFor(() => expect(patches.map((p) => Object.keys(p as object)[0])).toEqual(['rules', 'eliminationStartWeek']))
  })

  it('a week that still works is left where it is', async () => {
    const patches = mount({ rules: { redemption: ON(8) } })
    await ready()
    set('guillotine-rules-period-weeks', 3)
    expect(weekSelect().value).toBe('8')
    expect(await savedRules(patches)).toEqual({ periodWeeks: 3 })
  })

  it('when no week is left, Redemption is turned off', async () => {
    // From week 9, four-week periods put the first chop at the end of week 12, the last chop week.
    const patches = mount({ rules: { redemption: ON(12) }, startWeek: 9 })
    await ready()
    set('guillotine-rules-period-weeks', 4)
    expect((screen.getByTestId('guillotine-rules-redemption') as HTMLInputElement).checked).toBe(false)
    expect(screen.queryByTestId('guillotine-rules-redemption-week')).toBeNull()
    expect(await savedRules(patches)).toEqual({ periodWeeks: 4, redemption: DEFAULT_REDEMPTION })
  })
})

describe('a stored week that comes before the first chop', () => {
  it('is shown, greyed out, with one plain line saying what to pick', async () => {
    mount({ rules: { periodWeeks: 2, redemption: ON(2) } })
    await ready()
    expect(weekSelect().value).toBe('2')
    expect(shown()).toContain(2)
    expect(offered()).not.toContain(2)
    expect(offered()[0]).toBe(3)
    expect(screen.getByTestId('guillotine-rules-redemption-too-early').textContent).toBe('Week 2 comes before the first chop, so nobody could come back. Pick week 3 or later.')
    // Picking a week that works clears it.
    set('guillotine-rules-redemption-week', 3)
    expect(screen.queryByTestId('guillotine-rules-redemption-too-early')).toBeNull()
  })

  it('says nothing once the re-entry draft has run: the week is history then', async () => {
    mount({ rules: { periodWeeks: 2, redemption: ON(2) }, redemptionLocked: true })
    await ready()
    expect(weekSelect().disabled).toBe(true)
    expect(screen.queryByTestId('guillotine-rules-redemption-too-early')).toBeNull()
  })
})
