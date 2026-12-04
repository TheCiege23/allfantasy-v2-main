/**
 * The Guilly rules page's presets row, the NFL bye-week suggestion, the college chaos week and the Final-N /
 * immunity promotion (components/league-settings/home/GuillotineRulesPage.tsx). Presets show what they change
 * before filling the form, respect the paid split, and save through the page's one Save.
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { GuillotineRulesPage } from '@/components/league-settings/home/GuillotineRulesPage'
import { DEFAULT_ADVANCED } from '@/lib/guillotine/chopSchedule'
import type { GuillotineRules } from '@/lib/guillotine/guillotineRules'

const RULES: GuillotineRules = {
  teamsPerChop: 1,
  eliminationEndWeek: 18,
  endgame: 'last_team_standing',
  tiebreakerOrder: ['bench_points', 'season_points', 'previous_period', 'draft_slot', 'commissioner', 'random'],
  statCorrectionHours: 48,
  dangerMarginPoints: 10,
  rosterReleaseTiming: 'next_waiver_run',
  aiRecapAuto: true,
  faabOnChop: 'keep',
  faabOnChopPercent: 100,
  bestBall: false,
  periodWeeks: 1,
  chopScoring: 'points',
  byeDay: false,
  chopListOrder: 'chop_top',
  freeAgencyFromWeek: null,
  tradesAllowed: false,
  tradesCloseAtTeamsLeft: null,
}

const view = (over: Record<string, unknown> = {}) => ({
  rules: RULES,
  startWeek: 1,
  seasonWeeks: 18,
  endgameLocked: false,
  bestBallLocked: false,
  periodWeeksAvailable: false,
  canEditPaid: true,
  aiRecapAvailable: true,
  advanced: DEFAULT_ADVANCED,
  teamCount: 18,
  sport: 'NFL',
  ...over,
})

function mount(initial: ReturnType<typeof view>) {
  const patches: Array<Record<string, unknown>> = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    const method = (init?.method ?? 'GET').toUpperCase()
    if (method === 'GET') return { ok: true, json: async () => initial }
    const body = JSON.parse(String(init!.body)) as Record<string, unknown>
    patches.push(body)
    if ('rules' in body) return { ok: true, json: async () => ({ ok: true, ...initial, rules: { ...initial.rules, ...(body.rules as object) } }) }
    return { ok: true, json: async () => ({ ok: true, advanced: body.advanced, scheduleLines: [] }) }
  }))
  render(<GuillotineRulesPage leagueId="L1" />)
  return { patches }
}
const ready = () => screen.findByTestId('guillotine-rules')
const save = () => screen.getByTestId('lsh-save') as HTMLButtonElement
const edits = () => screen.getAllByTestId('guillotine-preset-edit').map((li) => ({ text: li.textContent, status: li.getAttribute('data-status') }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('presets', () => {
  it('shows the four presets, and a preset lists what it changes before anything changes', async () => {
    mount(view())
    await ready()
    expect(within(screen.getByTestId('guillotine-presets')).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Classic', 'Small league', 'Fast & furious', 'Bench tiebreak',
    ])
    fireEvent.click(screen.getByTestId('guillotine-preset-small_league'))
    expect(edits().map((e) => e.status)).toEqual(['apply', 'apply'])
    expect(edits()[1]!.text).toContain('Endgame: Final three')
    // Only shown: the form has not changed and there is nothing to save.
    expect((screen.getByTestId('guillotine-rules-endgame') as HTMLSelectElement).value).toBe('last_team_standing')
    expect(save().disabled).toBe(true)
  })

  it('🛑 applying fills the existing fields, and Save sends them to their usual writers', async () => {
    const { patches } = mount(view())
    await ready()
    fireEvent.click(screen.getByTestId('guillotine-preset-small_league'))
    fireEvent.click(screen.getByTestId('guillotine-preset-apply'))
    expect((screen.getByTestId('guillotine-rules-endgame') as HTMLSelectElement).value).toBe('final_three')
    expect((screen.getByTestId('guillotine-rules-faab-on-chop') as HTMLSelectElement).value).toBe('split')
    fireEvent.click(save())
    await screen.findByTestId('guillotine-rules-saved')
    expect(patches).toEqual([{ rules: { endgame: 'final_three', faabOnChop: 'split' } }])
  })

  it('Fast & furious writes double chops on the NFL bye weeks as special weeks', async () => {
    const { patches } = mount(view())
    await ready()
    fireEvent.click(screen.getByTestId('guillotine-preset-fast_furious'))
    fireEvent.click(screen.getByTestId('guillotine-preset-apply'))
    fireEvent.click(save())
    await screen.findByTestId('guillotine-rules-saved')
    expect(patches).toEqual([{ advanced: { ...DEFAULT_ADVANCED, overrides: { 7: 2, 9: 2, 11: 2 } } }])
  })

  it('🛑 a FREE commissioner sees the paid part locked with the upsell, and only the free part applies', async () => {
    const { patches } = mount(view({ canEditPaid: false }))
    await ready()
    fireEvent.click(screen.getByTestId('guillotine-preset-small_league'))
    const paid = screen.getAllByTestId('guillotine-preset-edit').find((li) => li.getAttribute('data-status') === 'paid')!
    expect(paid.textContent).toMatch(/FAAB.*AF Commissioner/)
    expect(within(paid).getByRole('link', { name: 'Upgrade' }).getAttribute('href')).toBe('/upgrade?plan=commissioner')
    fireEvent.click(screen.getByTestId('guillotine-preset-apply'))
    fireEvent.click(save())
    await screen.findByTestId('guillotine-rules-saved')
    expect(patches).toEqual([{ rules: { endgame: 'final_three' } }])
  })

  it('a preset made entirely of paid edits cannot be applied by a free commissioner', async () => {
    mount(view({ canEditPaid: false }))
    await ready()
    fireEvent.click(screen.getByTestId('guillotine-preset-fast_furious'))
    expect(edits().map((e) => e.status)).toEqual(['paid'])
    expect((screen.getByTestId('guillotine-preset-apply') as HTMLButtonElement).disabled).toBe(true)
  })

  it('a preset the league already matches says so', async () => {
    mount(view())
    await ready()
    fireEvent.click(screen.getByTestId('guillotine-preset-classic'))
    expect(screen.getByTestId('guillotine-preset-nothing')).toBeTruthy()
  })
})

describe('sport extras', () => {
  it('NFL: suggests bye-week double chops and applies them only on a press', async () => {
    const { patches } = mount(view())
    await ready()
    expect(screen.getByTestId('guillotine-bye-suggestion').textContent).toMatch(/weeks 7, 9 and 11/)
    expect(save().disabled).toBe(true)
    fireEvent.click(screen.getByTestId('guillotine-bye-suggestion-apply'))
    expect(screen.getByTestId('guillotine-bye-suggestion').textContent).toMatch(/set in bye weeks 7, 9, 11/)
    fireEvent.click(save())
    await screen.findByTestId('guillotine-rules-saved')
    expect(patches).toEqual([{ advanced: { ...DEFAULT_ADVANCED, overrides: { 7: 2, 9: 2, 11: 2 } } }])
  })

  it('[control] no bye-week suggestion or chaos week outside its sport', async () => {
    mount(view({ sport: 'NBA', seasonWeeks: 24 }))
    await ready()
    expect(screen.queryByTestId('guillotine-bye-suggestion')).toBeNull()
    expect(screen.queryByTestId('guillotine-chaos-week')).toBeNull()
  })

  it('college: the chaos week pauses the chosen week as a special week', async () => {
    const { patches } = mount(view({ sport: 'NCAAF', seasonWeeks: 14, rules: { ...RULES, eliminationEndWeek: 14 }, teamCount: 10 }))
    await ready()
    fireEvent.change(screen.getByTestId('guillotine-chaos-week-week'), { target: { value: '12' } })
    fireEvent.click(screen.getByTestId('guillotine-chaos-week-apply'))
    expect(screen.getByTestId('guillotine-special-12')).toBeTruthy()
    fireEvent.change(screen.getByTestId('guillotine-chaos-week-mode'), { target: { value: 'double' } })
    fireEvent.change(screen.getByTestId('guillotine-chaos-week-week'), { target: { value: '5' } })
    fireEvent.click(screen.getByTestId('guillotine-chaos-week-apply'))
    fireEvent.click(save())
    await screen.findByTestId('guillotine-rules-saved')
    expect(patches).toEqual([{ advanced: { ...DEFAULT_ADVANCED, overrides: { 5: 2, 12: 0 } } }])
  })

  it('college chaos week is AF Commissioner, like every special week', async () => {
    mount(view({ sport: 'NCAAB', canEditPaid: false }))
    await ready()
    expect((screen.getByTestId('guillotine-chaos-week-apply') as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('Final N and immunity are easy to find', () => {
  it('a last-team-standing league is told about the Final 3 / Final 4, and immunity says what it buys', async () => {
    mount(view())
    await ready()
    expect(within(screen.getByTestId('guillotine-group-ending')).getByTestId('guillotine-endgame-promo').textContent).toMatch(/Final 3.*Final 4/)
    expect(screen.getByTestId('guillotine-group-fairness').textContent).toMatch(/a big week buys a safe one/)
  })

  it('[control] no promo once a Final N is chosen, or once the endgame is fixed', async () => {
    mount(view({ rules: { ...RULES, endgame: 'final_four' } }))
    await ready()
    expect(screen.queryByTestId('guillotine-endgame-promo')).toBeNull()
    cleanup()
    mount(view({ endgameLocked: true }))
    await ready()
    expect(screen.queryByTestId('guillotine-endgame-promo')).toBeNull()
  })
})
