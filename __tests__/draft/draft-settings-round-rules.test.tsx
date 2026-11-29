/**
 * Step 4b part 4 (owner, 2026-11-29): the commissioner sets the reversal round (3RR, 7RR…), clock changes by round,
 * and the draft room's music from the Settings draft panel. Pins what the panel shows and what it sends.
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'

vi.mock('@/components/i18n/LanguageProviderClient', async () => {
  const { translations: dict } = await import('@/lib/i18n/translations')
  const t = (k: string) => dict.en[k] ?? k
  return { useLanguage: () => ({ language: 'en', t, setLanguage: () => {} }), useOptionalLanguage: () => ({ language: 'en', t }) }
})

import { DraftSettingsCommissionerPanel } from '@/components/league-settings/DraftSettingsCommissionerPanel'

type Call = { url: string; method: string; body: any }

function stub(settings: Record<string, unknown>, playlist: Record<string, unknown> = { playlist: null, canSet: true, planRequired: false }) {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const u = String(url)
    calls.push({ url: u, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body) : null })
    if (u.includes('rookie-draft-order')) return { ok: false, status: 400, json: async () => ({ error: 'not dynasty' }) }
    if (u.includes('/draft/playlist') && init?.method === 'PUT') {
      const id = JSON.parse(init.body ?? '{}').stationId
      return { ok: true, status: 200, json: async () => ({ playlist: id ? { stationId: id, label: 'Station', channel: 'c' } : null }) }
    }
    if (u.includes('/draft/playlist')) return { ok: true, status: 200, json: async () => playlist }
    if (u.includes('/draft/settings') && init?.method === 'PATCH') return { ok: true, status: 200, json: async () => ({ ok: true, config: { rounds: 15 } }) }
    if (u.includes('/draft/settings')) return { ok: true, status: 200, json: async () => settings }
    return { ok: true, status: 200, json: async () => ({}) }
  }))
  return calls
}

const BASE = {
  isCommissioner: true,
  hasAfCommissionerSub: true,
  draftStatus: 'pre_draft',
  config: { draft_type: 'snake', rounds: 15, timer_seconds: 1800 },
  teams: [],
  computedRounds: null,
}

const patchBody = (calls: Call[]) => calls.filter((c) => c.method === 'PATCH').at(-1)!.body

afterEach(() => { vi.unstubAllGlobals(); cleanup() })

describe('the reversal round', () => {
  it('snake: Off, or any round from 2 — choosing 7 sends reversal_round 7', async () => {
    const calls = stub(BASE)
    const r = render(<DraftSettingsCommissionerPanel leagueId="l1" />)
    const box = await r.findByTestId('draft-reversal-round')
    const select = within(box).getByRole('combobox') as HTMLSelectElement
    expect(select.value).toBe('')
    expect([...select.options].map((o) => o.textContent).slice(0, 3)).toEqual(['Off — plain snake', 'Round 2 (2RR)', 'Round 3 (3RR)'])
    expect(select.options).toHaveLength(15) // Off + rounds 2..15
    fireEvent.change(select, { target: { value: '7' } })
    fireEvent.click(r.getByText('Save Draft Settings'))
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    expect(patchBody(calls).reversal_round).toBe(7)
  })

  it('a saved 3RR flag reads as round 3, and an unchanged round is not re-sent', async () => {
    const calls = stub({ ...BASE, config: { ...BASE.config, third_round_reversal: true } })
    const r = render(<DraftSettingsCommissionerPanel leagueId="l1" />)
    const box = await r.findByTestId('draft-reversal-round')
    expect((within(box).getByRole('combobox') as HTMLSelectElement).value).toBe('3')
    fireEvent.click(r.getByText('Save Draft Settings'))
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    expect('reversal_round' in patchBody(calls)).toBe(false)
  })

  it('once the draft has started it is locked and never sent, so other saves still work', async () => {
    const calls = stub({ ...BASE, draftStatus: 'in_progress', config: { ...BASE.config, reversal_round: 7 } })
    const r = render(<DraftSettingsCommissionerPanel leagueId="l1" />)
    const box = await r.findByTestId('draft-reversal-round')
    expect((within(box).getByRole('combobox') as HTMLSelectElement).disabled).toBe(true)
    expect(box.textContent).toMatch(/set before the draft starts/)
    fireEvent.click(r.getByText('Save Draft Settings'))
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    expect('reversal_round' in patchBody(calls)).toBe(false)
  })

  it('a linear draft has no reversal round', async () => {
    stub({ ...BASE, config: { ...BASE.config, draft_type: 'linear' } })
    const r = render(<DraftSettingsCommissionerPanel leagueId="l1" />)
    await r.findByTestId('draft-timer-rules')
    expect(r.queryByTestId('draft-reversal-round')).toBeNull()
  })
})

describe('clock changes by round', () => {
  it('"30 minutes, then 10 minutes from round 5": add, set, see the summary, send timer_rules', async () => {
    const calls = stub(BASE)
    const r = render(<DraftSettingsCommissionerPanel leagueId="l1" />)
    fireEvent.click(await r.findByTestId('draft-timer-rule-add'))
    const row = r.getByTestId('draft-timer-rule')
    const [from, clock] = within(row).getAllByRole('combobox') as HTMLSelectElement[]
    expect(from!.value).toBe('5') // a first change suggests round 5
    fireEvent.change(clock!, { target: { value: '600' } })
    expect(r.getByTestId('draft-timer-rules-summary').textContent).toBe('Rounds 1–4: 30 Minutes · Round 5 on: 10 Minutes')
    fireEvent.click(r.getByText('Save Draft Settings'))
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    expect(patchBody(calls).timer_rules).toEqual([{ fromRound: 5, seconds: 600 }])
  })

  it('saved rules load, and removing one sends what is left', async () => {
    const calls = stub({ ...BASE, config: { ...BASE.config, timer_rules: [{ fromRound: 5, seconds: 600 }, { fromRound: 10, seconds: 120 }] } })
    const r = render(<DraftSettingsCommissionerPanel leagueId="l1" />)
    await waitFor(() => expect(r.getAllByTestId('draft-timer-rule')).toHaveLength(2))
    expect(r.getByTestId('draft-timer-rules-summary').textContent).toBe('Rounds 1–4: 30 Minutes · Rounds 5–9: 10 Minutes · Round 10 on: 2 Minutes')
    fireEvent.click(within(r.getAllByTestId('draft-timer-rule')[0]!).getByRole('button', { name: 'Remove this clock change' }))
    fireEvent.click(r.getByText('Save Draft Settings'))
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    expect(patchBody(calls).timer_rules).toEqual([{ fromRound: 10, seconds: 120 }])
  })

  it('an auction has none, and sends none', async () => {
    const calls = stub({ ...BASE, config: { ...BASE.config, draft_type: 'auction', timer_rules: [{ fromRound: 5, seconds: 600 }] } })
    const r = render(<DraftSettingsCommissionerPanel leagueId="l1" />)
    await r.findByText('Save Draft Settings')
    expect(r.queryByTestId('draft-timer-rules')).toBeNull()
    fireEvent.click(r.getByText('Save Draft Settings'))
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    expect(patchBody(calls).timer_rules).toEqual([])
  })
})

describe('the commissioner\'s draft music', () => {
  it('with the plan: choosing a station saves it to the draft playlist route', async () => {
    const calls = stub(BASE)
    const r = render(<DraftSettingsCommissionerPanel leagueId="l1" />)
    const box = await r.findByTestId('draft-commish-music')
    const select = within(box).getByRole('combobox') as HTMLSelectElement
    const station = select.options[1]!.value
    fireEvent.change(select, { target: { value: station } })
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true))
    expect(calls.find((c) => c.method === 'PUT')).toMatchObject({ url: expect.stringContaining('/draft/playlist'), body: { stationId: station } })
    await within(box).findByText('Draft room music saved.')
  })

  it('without the plan: says which plans set it, and offers no picker', async () => {
    stub(BASE, { playlist: null, canSet: false, planRequired: true })
    const r = render(<DraftSettingsCommissionerPanel leagueId="l1" />)
    const box = await r.findByTestId('draft-commish-music')
    expect(within(box).queryByRole('combobox')).toBeNull()
    expect(box.textContent).toMatch(/AF Commissioner or AF Supreme/)
  })
})
