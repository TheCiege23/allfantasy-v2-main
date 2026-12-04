/**
 * "Fine-tune your league" (components/league-settings/fine-tune/FineTuneLeague.tsx): one topic per screen, each
 * saving through the endpoint League Settings already uses, and only what changed. Approved mockup:
 * artifacts/simplify-phase2 screens 6 and 6a (owner, 2026-12-03).
 */
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const beacon = vi.hoisted(() => vi.fn())
vi.mock('@/lib/analytics/client', () => ({ sendProductAnalyticsBeacon: beacon }))
vi.mock('@/components/league-settings/hub/InlineSettingsEditor', () => ({
  InlineSettingsEditor: ({ panel }: { panel: string }) => <div data-testid="inline-editor">{panel}</div>,
}))
vi.mock('@/components/league-settings/home/SettingsSaveScope', () => ({
  SettingsSaveScope: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  confirmDiscardIfDirty: () => true,
  useSaveScopeHandleRef: () => ({ ref: { current: null }, onReady: () => {} }),
}))

const league = vi.hoisted(() => ({
  id: 'L1',
  name: 'Sunday Funday',
  leagueType: 'redraft',
  timezone: 'America/New_York',
  leagueSize: 12,
  waiverType: 'faab',
  waiverBudget: 100,
  playoffTeams: 6,
  teams: [{ claimedByUserId: 'u1' }, { claimedByUserId: 'u2' }, { claimedByUserId: null }],
}))
const reload = vi.hoisted(() => vi.fn())
vi.mock('@/components/league-settings/home/useLeagueSettingsHomeSections', () => {
  const row = (id: string, value: string) => ({ id, label: id, value, target: 'general' })
  return {
    useLeagueSettingsHomeSections: () => ({
      sections: [
        { id: 'g', title: 'g', rows: [row('teams', '12'), row('waivers', 'FAAB'), row('roster', 'QB, 2 RB'), row('scoring', 'Half PPR'), row('draft-shape', 'Snake'), row('playoffs', '6')] },
      ],
      effectiveLeague: league,
      reload,
    }),
  }
})

import { FineTuneLeague } from '@/components/league-settings/fine-tune/FineTuneLeague'

type Call = { url: string; method: string; body: Record<string, unknown> | null }
let calls: Call[]
let refuse: string | null

beforeEach(() => {
  calls = []
  refuse = null
  beacon.mockClear()
  reload.mockClear()
  // jsdom has no scrollIntoView.
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
      if (method === 'GET') {
        return new Response(JSON.stringify({ config: { draft_type: 'snake', timer_seconds: 90 }, draftDate: null }), { status: 200 })
      }
      if (refuse) return new Response(JSON.stringify({ error: refuse }), { status: 409 })
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const ctx = { league, isCommissioner: true } as never
const click = (id: string) => fireEvent.click(screen.getByTestId(id))
const saves = () => calls.filter((c) => c.method === 'PATCH')

async function open() {
  const onClose = vi.fn()
  render(<FineTuneLeague ctx={ctx} onClose={onClose} />)
  await waitFor(() => expect(screen.getByTestId('fine-tune-value-draft')).toHaveTextContent('Snake · date not set'))
  return onClose
}

describe('FineTuneLeague', () => {
  it('lists every topic with its current answer, and Done closes', async () => {
    const onClose = await open()
    expect(screen.getByRole('heading', { name: 'Fine-tune your league' })).toBeTruthy()
    expect(screen.getAllByTestId(/^fine-tune-topic-/).map((el) => el.dataset.testid)).toEqual([
      'fine-tune-topic-draft',
      'fine-tune-topic-teams',
      'fine-tune-topic-scoring',
      'fine-tune-topic-roster',
      'fine-tune-topic-waivers',
      'fine-tune-topic-playoffs',
    ])
    expect(screen.getByTestId('fine-tune-value-waivers')).toHaveTextContent('$100 free-agent budget')
    click('fine-tune-done')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('Teams saves only the team count, through the general settings save', async () => {
    await open()
    click('fine-tune-change-teams')
    // Two managers have joined: nothing below them is offered.
    expect(screen.queryByTestId('fine-tune-teams-2')).toBeNull()
    // …but 4 is the smallest size anyway, so two managers are not what limits it.
    expect(screen.getByTestId('fine-tune-teams-hint')).toHaveTextContent('2 managers have joined so far.')
    click('fine-tune-teams-10')
    click('fine-tune-save')
    await waitFor(() => expect(screen.getByTestId('fine-tune-topics')).toBeTruthy())
    expect(saves()).toEqual([{ url: '/api/leagues/L1/settings', method: 'PATCH', body: { section: 'general', updates: { leagueSize: 10 } } }])
    expect(beacon).toHaveBeenCalledWith('product.league_fine_tune.saved', { leagueId: 'L1', topic: 'teams' })
  })

  it('names the joined managers as the limit only when they are the limit', async () => {
    const before = league.teams
    league.teams = Array.from({ length: 7 }, (_, i) => ({ claimedByUserId: `u${i}` }))
    try {
      await open()
      click('fine-tune-change-teams')
      expect(screen.getByTestId('fine-tune-teams-hint')).toHaveTextContent('7 managers have joined, so the league cannot go smaller than that.')
      expect(screen.queryByTestId('fine-tune-teams-6')).toBeNull()
      expect(screen.getByTestId('fine-tune-teams-8')).toBeTruthy()
    } finally {
      league.teams = before
    }
  })

  it("shows the server's refusal and stays on the screen", async () => {
    await open()
    click('fine-tune-change-teams')
    click('fine-tune-teams-8')
    refuse = 'Move managers out of those seats first.'
    click('fine-tune-save')
    await waitFor(() => expect(screen.getByTestId('fine-tune-error')).toHaveTextContent('Move managers out of those seats first.'))
    expect(screen.queryByTestId('fine-tune-topics')).toBeNull()
  })

  it('Draft sends only what changed: the order and the pick clock, not the date', async () => {
    await open()
    click('fine-tune-change-draft')
    click('fine-tune-draft-linear')
    expect(screen.getByTestId('fine-tune-draft-hint')).toHaveTextContent('the same order every round')
    // The slider's stops are the standard list; index 8 is 1 hour.
    fireEvent.change(screen.getByTestId('fine-tune-draft-clock'), { target: { value: '8' } })
    expect(screen.getByTestId('fine-tune-draft-clock-value')).toHaveTextContent('1 hour')
    click('fine-tune-save')
    await waitFor(() => expect(saves()).toHaveLength(1))
    expect(saves()[0]).toEqual({
      url: '/api/leagues/L1/draft/settings',
      method: 'PATCH',
      body: { draft_type: 'linear', snake_or_linear: 'linear', pick_order_rules: 'linear', timer_seconds: 3600 },
    })
  })

  it('Draft refuses a time that has already passed, before saving', async () => {
    await open()
    click('fine-tune-change-draft')
    fireEvent.change(screen.getByTestId('fine-tune-draft-date'), { target: { value: '2020-01-01' } })
    fireEvent.change(screen.getByTestId('fine-tune-draft-time'), { target: { value: '19:30' } })
    click('fine-tune-save')
    // Beside the date it is about, and tied to it, not under Save.
    expect(screen.getByTestId('fine-tune-draft-date-error')).toHaveTextContent('Pick a time that has not happened yet.')
    expect(screen.getByTestId('fine-tune-draft-date').getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByTestId('fine-tune-draft-date').getAttribute('aria-describedby')).toBe('fine-tune-draft-date-error')
    expect(screen.queryByTestId('fine-tune-error')).toBeNull()
    expect(saves()).toEqual([])
  })

  it('Waivers checks the budget and saves type and budget together', async () => {
    await open()
    click('fine-tune-change-waivers')
    fireEvent.change(screen.getByTestId('fine-tune-waivers-budget'), { target: { value: '0' } })
    click('fine-tune-save')
    expect(screen.getByTestId('fine-tune-waivers-budget-error')).toHaveTextContent('$1 to $10,000')
    expect(screen.getByTestId('fine-tune-waivers-budget').getAttribute('aria-invalid')).toBe('true')
    fireEvent.change(screen.getByTestId('fine-tune-waivers-budget'), { target: { value: '250' } })
    // Typing a fix clears it.
    expect(screen.queryByTestId('fine-tune-waivers-budget-error')).toBeNull()
    click('fine-tune-save')
    await waitFor(() => expect(saves()).toHaveLength(1))
    expect(saves()[0]!.body).toEqual({ section: 'waivers', updates: { waiverBudget: 250 } })
  })

  it('Saving nothing changed goes back without a request', async () => {
    await open()
    click('fine-tune-change-playoffs')
    click('fine-tune-save')
    await waitFor(() => expect(screen.getByTestId('fine-tune-topics')).toBeTruthy())
    expect(saves()).toEqual([])
  })

  it('Scoring opens its existing editor alone on a screen; "More" opens the full editor for a short form', async () => {
    await open()
    click('fine-tune-change-scoring')
    expect(screen.getByTestId('fine-tune-editor').dataset.panel).toBe('scoring')
    click('fine-tune-editor-done')
    click('fine-tune-change-playoffs')
    click('fine-tune-more')
    expect(screen.getByTestId('inline-editor')).toHaveTextContent('playoffs')
    click('fine-tune-back')
    expect(screen.getByRole('heading', { name: 'Playoffs' })).toBeTruthy()
  })
})
