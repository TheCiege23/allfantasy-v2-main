/**
 * The three high-severity gaps from the create-league UX audit (2026-12-03):
 *  1. A second tap on Create made a second league, because "Creating…" ended before the new page loaded.
 *  2. The quick-create screens had no way out: /create-league hides the app's header and tabs.
 *  3. Fine-tune → Draft saved a 90s pick clock nobody chose onto a league with no clock, and a failed
 *     read showed made-up defaults as the league's settings.
 */
import React, { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const beacon = vi.hoisted(() => vi.fn())
const push = vi.hoisted(() => vi.fn())
const submit = vi.hoisted(() => vi.fn())
vi.mock('@/lib/analytics/client', () => ({ sendProductAnalyticsBeacon: beacon }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useLanguage: () => ({ t: (k: string) => k, language: 'en' }) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/hooks/useEntitlements', () => ({ useEntitlements: () => ({ hasCommissioner: false, loading: false }) }))
// eslint-disable-next-line @next/next/no-img-element
vi.mock('next/image', () => ({ default: (props: { alt: string }) => <img alt={props.alt} /> }))
vi.mock('@/components/create-league-v2/CreateLeagueVideoTile', () => ({
  CreateLeagueVideoTile: ({ title, onSelect, testId }: { title: string; onSelect: () => void; testId: string }) => (
    <button type="button" onClick={onSelect} data-testid={testId}>{title}</button>
  ),
}))
vi.mock('@/lib/create-league-v2/submit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/create-league-v2/submit')>()),
  submitCreateLeagueV2: submit,
}))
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
  teams: [{ claimedByUserId: 'u1' }],
}))
vi.mock('@/components/league-settings/home/useLeagueSettingsHomeSections', () => {
  const row = (id: string, value: string) => ({ id, label: id, value, target: 'general' })
  return {
    useLeagueSettingsHomeSections: () => ({
      sections: [{ id: 'g', title: 'g', rows: [row('teams', '12'), row('draft-shape', 'Snake'), row('waivers', 'FAAB')] }],
      effectiveLeague: league,
      reload: vi.fn(),
    }),
  }
})

import { CreateLeagueV2Client } from '@/app/create-league/v2/CreateLeagueV2Client'
import { QuickCreate } from '@/components/create-league-v2/QuickCreate'
import { freshCreateLeagueState } from '@/components/create-league-v2/CreateLeagueWizard'
import { DEFAULT_V2_STATE, clearPersistedV2State, type CreateLeagueV2State } from '@/lib/create-league-v2/state'
import { analyzeCreateLeagueCompletion } from '@/lib/create-league-v2/form-completion'
import { FineTuneLeague } from '@/components/league-settings/fine-tune/FineTuneLeague'

const click = (id: string) => fireEvent.click(screen.getByTestId(id))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

// ── 1. One league per Create ─────────────────────────────────────────────────────────────────────────
describe('Create makes one league however many times it is tapped', () => {
  beforeEach(() => {
    clearPersistedV2State()
    push.mockClear()
    submit.mockReset()
    beacon.mockClear()
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) }) as Response))
  })

  async function toNameScreen() {
    render(<CreateLeagueV2Client userId="u1" />)
    await waitFor(() => expect(screen.getByTestId('quick-create-new')).toBeTruthy())
    click('quick-create-new')
    click('quick-create-sport-NFL')
    click('quick-create-format-redraft')
    fireEvent.change(screen.getByTestId('quick-create-name'), { target: { value: 'Two Taps' } })
  }

  it('a second tap while the first is still sending does nothing', async () => {
    let resolve!: (v: unknown) => void
    submit.mockReturnValue(new Promise((r) => { resolve = r }))
    await toNameScreen()
    click('quick-create-submit')
    click('quick-create-submit')
    expect(submit).toHaveBeenCalledTimes(1)
    await act(async () => resolve({ ok: true, redirectTo: '/league/new-1' }))
    expect(push).toHaveBeenCalledWith('/league/new-1')
  })

  it('stays locked after success, while the new page loads', async () => {
    submit.mockResolvedValue({ ok: true, redirectTo: '/league/new-1' })
    await toNameScreen()
    click('quick-create-submit')
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1))
    // The page has not moved yet (router.push is not awaited): Create must still be dead.
    click('quick-create-submit')
    await act(async () => {})
    expect(submit).toHaveBeenCalledTimes(1)
    expect((screen.getByTestId('quick-create-submit') as HTMLButtonElement).disabled).toBe(true)
  })

  it('control: a refused create lets them fix it and try again', async () => {
    submit.mockResolvedValueOnce({ ok: false, error: 'That name is taken.' }).mockResolvedValueOnce({ ok: true, redirectTo: '/league/new-2' })
    await toNameScreen()
    click('quick-create-submit')
    await waitFor(() => expect(screen.getByText('That name is taken.')).toBeTruthy())
    click('quick-create-submit')
    await waitFor(() => expect(push).toHaveBeenCalledWith('/league/new-2'))
    expect(submit).toHaveBeenCalledTimes(2)
  })

  it('control: a thrown error also lets them try again', async () => {
    submit.mockRejectedValueOnce(new Error('Network down')).mockResolvedValueOnce({ ok: true, redirectTo: '/league/new-3' })
    await toNameScreen()
    click('quick-create-submit')
    await waitFor(() => expect(screen.getByText('Network down')).toBeTruthy())
    click('quick-create-submit')
    await waitFor(() => expect(push).toHaveBeenCalledWith('/league/new-3'))
  })
})

// ── 2. A way out of every quick-create screen ────────────────────────────────────────────────────────
function Harness() {
  const [state, setState] = useState<CreateLeagueV2State>({ ...freshCreateLeagueState(DEFAULT_V2_STATE), timezone: 'America/New_York' })
  return (
    <QuickCreate
      state={state}
      onChange={(patch) => setState((s) => ({ ...s, ...patch }))}
      completionIssues={analyzeCreateLeagueCompletion(state)}
      submitting={false}
      submitError={null}
      fieldErrors={null}
      onSubmit={vi.fn()}
      onOpenWizard={vi.fn()}
      importedLeagues={[]}
    />
  )
}

describe('every quick-create screen has Close', () => {
  const expectClose = () => {
    const close = screen.getByTestId('quick-create-close')
    expect(close.getAttribute('href')).toBe('/core')
    expect(close.getAttribute('aria-label')).toBe('Close')
  }

  it('on the first question, which has no Back', () => {
    render(<Harness />)
    expectClose()
  })

  it('on Bring my league', () => {
    render(<Harness />)
    click('quick-create-bring')
    expectClose()
  })

  it('on sport, format and name', () => {
    render(<Harness />)
    click('quick-create-new')
    expectClose()
    click('quick-create-sport-NFL')
    expectClose()
    click('quick-create-format-redraft')
    expectClose()
    // Exactly one way out per screen, beside the dots.
    expect(screen.getAllByTestId('quick-create-close')).toHaveLength(1)
  })
})

// ── 3. Fine-tune → Draft ─────────────────────────────────────────────────────────────────────────────
type Call = { url: string; method: string; body: Record<string, unknown> | null }
let calls: Call[]
let getReply: () => Response | Promise<Response>

function stubFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
      if (method === 'GET') return getReply()
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }),
  )
}
const draftReply = (timer: number | null) => () =>
  new Response(JSON.stringify({ config: { draft_type: 'snake', timer_seconds: timer }, draftDate: null }), { status: 200 })
const saves = () => calls.filter((c) => c.method === 'PATCH')
const ctx = { league, isCommissioner: true } as never

describe('Fine-tune Draft never saves a clock nobody chose', () => {
  beforeEach(() => {
    calls = []
    Element.prototype.scrollIntoView = vi.fn()
  })

  async function openDraft(timer: number | null) {
    getReply = draftReply(timer)
    stubFetch()
    render(<FineTuneLeague ctx={ctx} onClose={vi.fn()} />)
    await waitFor(() => expect(screen.getByTestId('fine-tune-value-draft')).toHaveTextContent('Snake · date not set'))
    click('fine-tune-change-draft')
  }

  it('a league with no clock says "No clock", and changing the order leaves it with none', async () => {
    await openDraft(null)
    expect(screen.getByTestId('fine-tune-draft-clock-value')).toHaveTextContent('No clock')
    expect(screen.getByTestId('fine-tune-draft-clock').getAttribute('aria-valuetext')).toBe('No clock')
    click('fine-tune-draft-linear')
    click('fine-tune-save')
    await waitFor(() => expect(saves()).toHaveLength(1))
    expect(saves()[0]!.body).not.toHaveProperty('timer_seconds')
    expect(saves()[0]!.body).toMatchObject({ draft_type: 'linear' })
  })

  it('moving the slider on a no-clock league does set one', async () => {
    await openDraft(null)
    fireEvent.change(screen.getByTestId('fine-tune-draft-clock'), { target: { value: '8' } })
    expect(screen.getByTestId('fine-tune-draft-clock-value')).toHaveTextContent('1 hour')
    click('fine-tune-save')
    await waitFor(() => expect(saves()).toHaveLength(1))
    expect(saves()[0]!.body).toEqual({ timer_seconds: 3600 })
  })

  it('control: a league with a clock shows it, and an untouched Save sends nothing', async () => {
    await openDraft(120)
    expect(screen.getByTestId('fine-tune-draft-clock-value')).toHaveTextContent('2 minutes')
    click('fine-tune-save')
    await waitFor(() => expect(screen.getByTestId('fine-tune-topics')).toBeTruthy())
    expect(saves()).toEqual([])
  })
})

describe('Fine-tune Draft says when its settings could not be read', () => {
  beforeEach(() => {
    calls = []
    Element.prototype.scrollIntoView = vi.fn()
  })

  for (const [label, reply] of [
    ['a server error', () => new Response('{}', { status: 500 })],
    ['no connection', () => Promise.reject(new TypeError('Failed to fetch'))],
  ] as const) {
    it(`${label}: the row and the screen say so, nothing can be saved, and Try again recovers`, async () => {
      getReply = reply as () => Response
      stubFetch()
      render(<FineTuneLeague ctx={ctx} onClose={vi.fn()} />)
      await waitFor(() => expect(screen.getByTestId('fine-tune-value-draft')).toHaveTextContent("Couldn't load"))
      click('fine-tune-change-draft')
      expect(screen.getByTestId('fine-tune-draft-load-failed')).toHaveTextContent("We couldn't load your draft settings")
      expect(screen.getByRole('alert')).toBeTruthy()
      expect(screen.queryByTestId('fine-tune-save')).toBeNull()
      expect(screen.queryByTestId('fine-tune-draft-clock')).toBeNull()

      getReply = draftReply(90)
      click('fine-tune-draft-retry')
      await waitFor(() => expect(screen.getByTestId('fine-tune-draft-clock-value')).toHaveTextContent('90 seconds'))
      expect(screen.queryByTestId('fine-tune-draft-load-failed')).toBeNull()
      expect(saves()).toEqual([])
    })
  }
})

// ── A refused field opens the step that draws it (2026-12-11) ────────────────────────────────────────
describe('a server refusal opens the step that shows the refused field', () => {
  beforeEach(() => {
    clearPersistedV2State()
    push.mockClear()
    submit.mockReset()
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) }) as Response))
  })

  async function submitFromQuickFlow() {
    render(<CreateLeagueV2Client userId="u1" />)
    await waitFor(() => expect(screen.getByTestId('quick-create-new')).toBeTruthy())
    click('quick-create-new')
    click('quick-create-sport-NFL')
    click('quick-create-format-redraft')
    fireEvent.change(screen.getByTestId('quick-create-name'), { target: { value: 'Refused' } })
    click('quick-create-submit')
  }

  it('a refused team count opens Basics with the reason on top', async () => {
    const { parseServerFieldErrors } = await import('@/lib/create-league-v2/serverFieldErrors')
    submit.mockResolvedValue({ ok: false, error: 'Not enough players', fieldErrors: parseServerFieldErrors([{ path: 'teamCount', message: 'Not enough players for 32 teams' }]) })
    await submitFromQuickFlow()
    await waitFor(() => expect(screen.getByTestId('g30-create-league-wizard')).toBeTruthy())
    expect(screen.getByTestId('g30-step-notice').textContent).toBe('Not enough players for 32 teams')
    expect(document.querySelector('[aria-current="step"]')?.textContent).toContain('steps.basics')
  })

  it('a refused draft date opens Draft', async () => {
    const { parseServerFieldErrors } = await import('@/lib/create-league-v2/serverFieldErrors')
    submit.mockResolvedValue({ ok: false, error: 'Bad date', fieldErrors: parseServerFieldErrors([{ path: 'conceptSetup.draftDate', message: 'Choose a valid draft date' }]) })
    await submitFromQuickFlow()
    await waitFor(() => expect(screen.getByTestId('g30-create-league-wizard')).toBeTruthy())
    expect(document.querySelector('[aria-current="step"]')?.textContent).toContain('steps.draft')
  })

  it('[control] a refused name stays on the quick flow, which shows it', async () => {
    const { parseServerFieldErrors } = await import('@/lib/create-league-v2/serverFieldErrors')
    submit.mockResolvedValue({ ok: false, error: 'Name taken', fieldErrors: parseServerFieldErrors([{ path: 'leagueName', message: 'That name is taken.' }]) })
    await submitFromQuickFlow()
    await waitFor(() => expect(screen.getAllByText('That name is taken.').length).toBeGreaterThan(0))
    expect(screen.queryByTestId('g30-create-league-wizard')).toBeNull()
  })
})
