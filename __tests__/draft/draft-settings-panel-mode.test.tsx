/**
 * Best ball audit item E: the Draft tab's "How you draft" control (live / offline / auto). Pins what the panel
 * shows and sends: the loaded mode, the mode sent only when it changed, never an auction on Auto, and no change
 * once the draft has started. The route's half is __tests__/draft/draft-execution-mode-route.test.ts.
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'

vi.mock('@/components/i18n/LanguageProviderClient', async () => {
  const { translations: dict } = await import('@/lib/i18n/translations')
  const t = (k: string) => dict.en[k] ?? k
  return { useLanguage: () => ({ language: 'en', t, setLanguage: () => {} }), useOptionalLanguage: () => ({ language: 'en', t }) }
})

import { DraftSettingsCommissionerPanel } from '@/components/league-settings/DraftSettingsCommissionerPanel'

type Call = { url: string; method: string; body: any }

function stub(draftType: string, executionMode: string | undefined, draftStatus = 'pre_draft') {
  const calls: Call[] = []
  const settings = {
    isCommissioner: true, hasAfCommissionerSub: false, draftStatus,
    config: { draft_type: draftType, rounds: 15, timer_seconds: 90 },
    draftUISettings: executionMode ? { timerMode: 'per_pick', executionMode } : { timerMode: 'per_pick' },
    teams: [],
  }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const u = String(url)
    calls.push({ url: u, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body) : null })
    if (u.includes('rookie-draft-order')) return { ok: false, status: 400, json: async () => ({ error: 'not dynasty' }) }
    if (u.includes('/draft/settings') && init?.method === 'PATCH') return { ok: true, status: 200, json: async () => ({ ok: true }) }
    if (u.includes('/draft/settings')) return { ok: true, status: 200, json: async () => settings }
    return { ok: true, status: 200, json: async () => ({}) }
  }))
  return calls
}

async function mount(...args: Parameters<typeof stub>) {
  const calls = stub(...args)
  const r = render(<DraftSettingsCommissionerPanel leagueId="l1" />)
  const mode = (await r.findByLabelText('How you draft')) as HTMLSelectElement
  await waitFor(() => expect(mode.value).toBe(args[1] ?? 'live'))
  const type = r.getByLabelText('Draft Type') as HTMLSelectElement
  const save = async () => {
    const before = calls.filter((c) => c.method === 'PATCH').length
    fireEvent.click(r.getByText('Save Draft Settings'))
    await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH').length).toBe(before + 1))
    await r.findByText('Draft settings saved.')
    return calls.filter((c) => c.method === 'PATCH').at(-1)!.body
  }
  const option = (select: HTMLSelectElement, value: string) => select.querySelector(`option[value="${value}"]`) as HTMLOptionElement
  return { r, mode, type, save, option }
}

afterEach(() => { vi.unstubAllGlobals(); cleanup() })

describe('Draft tab: how you draft', () => {
  it('shows the mode the league was created with, and a line saying what it means', async () => {
    const { r } = await mount('snake', 'offline')
    expect(r.getByTestId('draft-mode-hint').textContent).toBe('You draft in person, and you enter the picks here.')
  })

  it('a league with no saved mode is Live', async () => {
    const { r } = await mount('snake', undefined)
    expect(r.getByTestId('draft-mode-hint').textContent).toBe('Everyone picks in the draft room.')
  })

  it('switching to Auto is sent once; the next save sends no mode', async () => {
    const { r, mode, save } = await mount('snake', 'live')
    fireEvent.change(mode, { target: { value: 'auto' } })
    expect(r.getByTestId('draft-mode-hint').textContent).toBe('The CPU drafts for every team when the draft starts.')
    expect(await save()).toMatchObject({ executionMode: 'auto' })
    expect(await save()).not.toHaveProperty('executionMode')
  })

  it('an unchanged mode is never sent', async () => {
    const { save } = await mount('linear', 'offline')
    expect(await save()).not.toHaveProperty('executionMode')
  })

  it('🛑 an auction can\'t be set to Auto, and an auto draft can\'t pick Auction', async () => {
    const auction = await mount('auction', 'live')
    expect(auction.option(auction.mode, 'auto').disabled).toBe(true)
    expect(auction.option(auction.mode, 'auto').textContent).toBe('Auto (not for an auction)')
    expect(auction.option(auction.mode, 'offline').disabled).toBe(false)
    cleanup(); vi.unstubAllGlobals()

    const auto = await mount('snake', 'auto')
    expect(auto.option(auto.type, 'auction').disabled).toBe(true)
    expect(auto.option(auto.type, 'auction').textContent).toBe('Auction (not on Auto)')
    // Back to Live, and Auction is open again.
    fireEvent.change(auto.mode, { target: { value: 'live' } })
    expect(auto.option(auto.type, 'auction').disabled).toBe(false)
  })

  it('a league already stuck as an auto auction says so, and Live fixes it', async () => {
    const { r, mode, save } = await mount('auction', 'auto')
    expect(r.getByTestId('draft-mode-auto-auction').textContent).toBe("An auction can't run on Auto: nobody would bid. Choose Live or Offline.")
    fireEvent.change(mode, { target: { value: 'live' } })
    expect(r.queryByTestId('draft-mode-auto-auction')).toBeNull()
    expect(await save()).toMatchObject({ draft_type: 'auction', executionMode: 'live' })
  })

  it('once the draft has started the mode is shown but locked, and never sent', async () => {
    const { r, mode, save } = await mount('snake', 'live', 'paused')
    expect(mode.disabled).toBe(true)
    expect(r.getByTestId('draft-mode-locked').textContent).toBe("The draft has started, so this can't change now.")
    expect(await save()).not.toHaveProperty('executionMode')
  })
})
