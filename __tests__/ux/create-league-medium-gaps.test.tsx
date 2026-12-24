/**
 * The medium-severity gaps from the create-league UX audit (2026-12-03):
 *  4. Quick-create's screens had no history entries: the phone's back gesture left /create-league.
 *  5. The full wizard was a one-way door: Back on its first step, and Start over, never led back.
 *  6. Create could hand over to the wizard with nothing saying why.
 *  7. Fine-tune dropped unsaved edits on Back, on "More … options", and on a league tab change.
 *  8. Fine-tune Save gave no "Saved".
 * 10. /join with a bad code: no box to fix it, and a failed lookup left "Loading…" up for good.
 * (9, light-mode tokens, is checked by the screenshots and the fit run, not here.)
 */
import React, { useState } from 'react'
import fs from 'node:fs'
import path from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const beacon = vi.hoisted(() => vi.fn())
const push = vi.hoisted(() => vi.fn())
const issues = vi.hoisted(() => ({ override: null as null | Array<{ code: string; message: string }> }))
const params = vi.hoisted(() => ({ value: new URLSearchParams('') }))
vi.mock('@/lib/analytics/client', () => ({ sendProductAnalyticsBeacon: beacon }))
vi.mock('@/components/i18n/LanguageProviderClient', () => {
  const language = () => ({ t: (key: string) => key, language: 'en' })
  return { useLanguage: language, useOptionalLanguage: language }
})
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }), useSearchParams: () => params.value }))
vi.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated', data: null }) }))
vi.mock('@/hooks/useEntitlements', () => ({ useEntitlements: () => ({ hasCommissioner: false, loading: false }) }))
// eslint-disable-next-line @next/next/no-img-element
vi.mock('next/image', () => ({ default: (props: { alt: string }) => <img alt={props.alt} /> }))
vi.mock('@/components/create-league-v2/CreateLeagueVideoTile', () => ({
  CreateLeagueVideoTile: ({ title, onSelect, testId }: { title: string; onSelect: () => void; testId: string }) => (
    <button type="button" onClick={onSelect} data-testid={testId}>{title}</button>
  ),
}))
vi.mock('@/lib/create-league-v2/form-completion', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/create-league-v2/form-completion')>()
  return {
    ...real,
    analyzeCreateLeagueCompletion: (s: Parameters<typeof real.analyzeCreateLeagueCompletion>[0]) =>
      (issues.override as ReturnType<typeof real.analyzeCreateLeagueCompletion> | null) ?? real.analyzeCreateLeagueCompletion(s),
  }
})
vi.mock('@/components/league-settings/hub/InlineSettingsEditor', () => ({
  InlineSettingsEditor: ({ panel }: { panel: string }) => <div data-testid="inline-editor">{panel}</div>,
}))
vi.mock('@/components/league-settings/home/SettingsSaveScope', () => ({
  SettingsSaveScope: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  confirmDiscardIfDirty: () => true,
  useSaveScopeHandleRef: () => ({ ref: { current: null }, onReady: () => {} }),
}))
vi.mock('@/components/league-join/SleeperTeamClaim', () => ({ SleeperTeamClaim: () => null }))
vi.mock('@/components/league-join/ClassGateNotice', () => ({ ClassGateNotice: () => null, isClassGateBlocked: () => false }))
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
      sections: [{ id: 'g', title: 'g', rows: [row('teams', '12'), row('draft-shape', 'Snake'), row('waivers', 'FAAB'), row('playoffs', '6 teams')] }],
      effectiveLeague: league,
      reload: vi.fn(),
    }),
  }
})

import { CreateLeagueV2Client } from '@/app/create-league/v2/CreateLeagueV2Client'
import { QuickCreate, type QuickHandoff } from '@/components/create-league-v2/QuickCreate'
import { freshCreateLeagueState } from '@/components/create-league-v2/CreateLeagueWizard'
import { DEFAULT_V2_STATE, clearPersistedV2State, persistV2State, type CreateLeagueV2State } from '@/lib/create-league-v2/state'
import { analyzeCreateLeagueCompletion } from '@/lib/create-league-v2/form-completion'
import { FineTuneLeague } from '@/components/league-settings/fine-tune/FineTuneLeague'
import { confirmLeaveFineTune, fineTuneHasUnsavedEdits } from '@/lib/league-settings-home/fineTuneUnsaved'
import JoinByCodePage from '@/app/join/page'

const click = (id: string) => fireEvent.click(screen.getByTestId(id))
const step = () => screen.getByTestId('quick-create').getAttribute('data-step')

beforeEach(() => {
  window.history.replaceState({ __router: 'kept' }, '', '/create-league')
  issues.override = null
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// ── 4. Each quick-create screen is a history entry ───────────────────────────────────────────────────
function Harness({ onOpenWizard = vi.fn(), completionIssues }: { onOpenWizard?: (s: string, from?: QuickHandoff) => void; completionIssues?: Array<{ code: string; message: string }> }) {
  const [state, setState] = useState<CreateLeagueV2State>({ ...freshCreateLeagueState(DEFAULT_V2_STATE), timezone: 'America/New_York' })
  return (
    <QuickCreate
      state={state}
      onChange={(patch) => setState((s) => ({ ...s, ...patch }))}
      completionIssues={(completionIssues as never) ?? analyzeCreateLeagueCompletion(state)}
      submitting={false}
      submitError={null}
      fieldErrors={null}
      onSubmit={vi.fn()}
      onOpenWizard={onOpenWizard as never}
      importedLeagues={[]}
    />
  )
}

describe("the phone's back gesture steps back one quick-create screen", () => {
  it('each screen pushes an entry, and keeps the router state it found', () => {
    render(<Harness />)
    click('quick-create-new')
    expect(window.history.state).toMatchObject({ __router: 'kept', afQuickStep: 'sport' })
    click('quick-create-sport-NFL')
    expect(window.history.state).toMatchObject({ __router: 'kept', afQuickStep: 'format' })
  })

  it('browser Back from the name screen returns to format, and the typed name survives the round trip', async () => {
    render(<Harness />)
    click('quick-create-new')
    click('quick-create-sport-NFL')
    click('quick-create-format-redraft')
    fireEvent.change(screen.getByTestId('quick-create-name'), { target: { value: 'Kept Name' } })
    act(() => window.history.back())
    await waitFor(() => expect(step()).toBe('format'))
    click('quick-create-format-redraft')
    expect((screen.getByTestId('quick-create-name') as HTMLInputElement).value).toBe('Kept Name')
  })

  it('the on-screen Back walks the same entries, so the two never disagree', async () => {
    render(<Harness />)
    click('quick-create-new')
    click('quick-create-sport-NFL')
    click('quick-create-back')
    await waitFor(() => expect(step()).toBe('sport'))
    expect(window.history.state?.afQuickStep).toBe('sport')
  })

  it('control: a popstate after leaving /create-league is not ours, and the screen stays put', () => {
    render(<Harness />)
    click('quick-create-new')
    window.history.replaceState(null, '', '/core')
    act(() => void window.dispatchEvent(new PopStateEvent('popstate', { state: null })))
    expect(step()).toBe('sport')
  })

  it("control: the wizard's own entry is not a quick-create step", () => {
    render(<Harness />)
    click('quick-create-new')
    act(() => void window.dispatchEvent(new PopStateEvent('popstate', { state: { afCreate: 'wizard' } })))
    expect(step()).toBe('sport')
  })
})

// ── 6. A hand-off says why ───────────────────────────────────────────────────────────────────────────
describe('Create hands over to the wizard with the reason', () => {
  it('names the problem and the screen it came from', () => {
    const open = vi.fn()
    render(<Harness onOpenWizard={open} completionIssues={[{ code: 'scoring_required', message: 'Choose a scoring preset.' }]} />)
    click('quick-create-new')
    click('quick-create-sport-NFL')
    click('quick-create-format-redraft')
    fireEvent.change(screen.getByTestId('quick-create-name'), { target: { value: 'Why League' } })
    click('quick-create-submit')
    expect(open).toHaveBeenCalledTimes(1)
    expect(open.mock.calls[0]![1]).toEqual({ step: 'name', notice: 'One thing to fix before your league can be created: Choose a scoring preset.' })
  })

  it('the wizard opens with that notice showing', async () => {
    clearPersistedV2State()
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) }) as Response))
    render(<CreateLeagueV2Client userId="u1" />)
    await waitFor(() => expect(screen.getByTestId('quick-create-new')).toBeTruthy())
    click('quick-create-new')
    click('quick-create-sport-NFL')
    click('quick-create-format-redraft')
    // Set before the name changes: the client works its issues out again on every state change.
    issues.override = [{ code: 'scoring_required', message: 'Choose a scoring preset.' }]
    fireEvent.change(screen.getByTestId('quick-create-name'), { target: { value: 'Why League' } })
    click('quick-create-submit')
    await waitFor(() => expect(screen.getByTestId('g30-step-notice')).toHaveTextContent('One thing to fix before your league can be created: Choose a scoring preset.'))
  })
})

// ── 5. The wizard is not a one-way door ──────────────────────────────────────────────────────────────
describe('the full wizard leads back to the questions', () => {
  beforeEach(() => {
    clearPersistedV2State()
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) }) as Response))
  })

  it('"Set everything up now", then Back on the first step, returns to the name screen', async () => {
    render(<CreateLeagueV2Client userId="u1" />)
    await waitFor(() => expect(screen.getByTestId('quick-create-new')).toBeTruthy())
    click('quick-create-new')
    click('quick-create-sport-NFL')
    click('quick-create-format-redraft')
    click('quick-create-all-settings')
    await waitFor(() => expect(screen.getByTestId('g30-create-league-wizard')).toBeTruthy())
    while (screen.queryByTestId('g30-sport-step') === null) click('g30-back')
    const back = screen.getByTestId('g30-back') as HTMLButtonElement
    expect(back.disabled).toBe(false)
    fireEvent.click(back)
    await waitFor(() => expect(step()).toBe('name'))
  })

  it('a restored wizard: Back on the first step goes to the first question', async () => {
    persistV2State({ ...freshCreateLeagueState(DEFAULT_V2_STATE), sport: 'NFL', name: 'Kept' } as CreateLeagueV2State)
    render(<CreateLeagueV2Client userId="u1" />)
    await waitFor(() => expect(screen.getByTestId('g30-sport-step')).toBeTruthy())
    click('g30-back')
    await waitFor(() => expect(step()).toBe('start'))
    // Going back to the questions ends the saved wizard, or the next visit would reopen it.
    expect(window.localStorage.getItem('af:create-league-v2:state')).toBeNull()
  })

  it('Start over starts at the first question', async () => {
    persistV2State({ ...freshCreateLeagueState(DEFAULT_V2_STATE), sport: 'NFL', name: 'Kept' } as CreateLeagueV2State)
    render(<CreateLeagueV2Client userId="u1" />)
    await waitFor(() => expect(screen.getByTestId('g30-start-over')).toBeTruthy())
    click('g30-start-over')
    await waitFor(() => expect(step()).toBe('start'))
  })
})

// ── 7 & 8. Fine-tune asks before dropping an edit, and says Saved ────────────────────────────────────
type Call = { url: string; method: string }
let calls: Call[]
function stubFineTuneFetch() {
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      calls.push({ url, method })
      if (method === 'GET') return new Response(JSON.stringify({ config: { draft_type: 'snake', timer_seconds: 90 }, draftDate: null }), { status: 200 })
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }),
  )
}
const ctx = { league, isCommissioner: true } as never
const screenName = () => screen.getByTestId('fine-tune').getAttribute('data-screen')

describe('Fine-tune asks before dropping an unsaved change', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
    stubFineTuneFetch()
  })

  async function openTopic(id: string) {
    render(<FineTuneLeague ctx={ctx} onClose={vi.fn()} />)
    await waitFor(() => expect(screen.getByTestId('fine-tune-value-draft')).toHaveTextContent('Snake'))
    click(`fine-tune-change-${id}`)
  }

  it('Teams: Back with a change asks, and "stay" keeps the change', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await openTopic('teams')
    click('fine-tune-teams-10')
    click('fine-tune-back')
    expect(confirm).toHaveBeenCalledWith('You have unsaved changes. Leave without saving?')
    expect(screenName()).toBe('teams')
    expect(screen.getByTestId('fine-tune-teams-10').getAttribute('aria-pressed')).toBe('true')
  })

  it('Teams: "leave" goes back to the list', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await openTopic('teams')
    click('fine-tune-teams-10')
    click('fine-tune-back')
    expect(screenName()).toBe('list')
  })

  it('control: Back with nothing changed does not ask', async () => {
    const confirm = vi.spyOn(window, 'confirm')
    await openTopic('teams')
    click('fine-tune-back')
    expect(confirm).not.toHaveBeenCalled()
    expect(screenName()).toBe('list')
  })

  it('Draft: a changed date counts, and "More draft options" asks too', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await openTopic('draft')
    fireEvent.change(screen.getByTestId('fine-tune-draft-date'), { target: { value: '2030-09-01' } })
    click('fine-tune-more')
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(screenName()).toBe('draft')
  })

  it('Waivers: a new budget counts', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await openTopic('waivers')
    fireEvent.change(screen.getByTestId('fine-tune-waivers-budget'), { target: { value: '250' } })
    click('fine-tune-back')
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(screenName()).toBe('waivers')
  })

  it('Playoffs: a new count counts', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await openTopic('playoffs')
    click('fine-tune-playoffs-4')
    click('fine-tune-back')
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('the league tabs can ask: unsaved while changed, clear once Fine-tune is gone', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await openTopic('teams')
    expect(fineTuneHasUnsavedEdits()).toBe(false)
    expect(confirmLeaveFineTune()).toBe(true)
    click('fine-tune-teams-10')
    expect(fineTuneHasUnsavedEdits()).toBe(true)
    expect(confirmLeaveFineTune()).toBe(false)
    expect(confirm).toHaveBeenCalledTimes(1)
    cleanup()
    expect(fineTuneHasUnsavedEdits()).toBe(false)
  })

  it('LeagueShell asks before both of its tab switches', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'app/league/[leagueId]/LeagueShell.tsx'), 'utf8')
    expect(src).toMatch(/^import \{ confirmLeaveFineTune \} from '@\/lib\/league-settings-home\/fineTuneUnsaved'/m)
    expect(src.match(/^\s*if \(tab !== activeTab && !confirmLeaveFineTune\(\)\) return$/gm)).toHaveLength(2)
  })
})

describe('Fine-tune says Saved', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
    stubFineTuneFetch()
  })

  it("the saved topic's row says so, and screen readers hear it", async () => {
    render(<FineTuneLeague ctx={ctx} onClose={vi.fn()} />)
    await waitFor(() => expect(screen.getByTestId('fine-tune-value-draft')).toHaveTextContent('Snake'))
    expect(screen.getByTestId('fine-tune-status').textContent).toBe('')
    click('fine-tune-change-teams')
    click('fine-tune-teams-10')
    click('fine-tune-save')
    await waitFor(() => expect(screen.getByTestId('fine-tune-saved-teams')).toHaveTextContent('Saved'))
    expect(screen.getByRole('status')).toHaveTextContent('Teams saved')
    expect(calls.some((c) => c.method === 'PATCH')).toBe(true)
  })

  it('Save and Done are 44px tall on every screen width (.nl-button alone stops at 40px from 768px up)', async () => {
    render(<FineTuneLeague ctx={ctx} onClose={vi.fn()} />)
    await waitFor(() => expect(screen.getByTestId('fine-tune-value-draft')).toHaveTextContent('Snake'))
    expect(screen.getByTestId('fine-tune-done').style.minHeight).toBe('44px')
    click('fine-tune-change-teams')
    expect(screen.getByTestId('fine-tune-save').style.minHeight).toBe('44px')
  })

  it('control: leaving without a change says nothing', async () => {
    render(<FineTuneLeague ctx={ctx} onClose={vi.fn()} />)
    await waitFor(() => expect(screen.getByTestId('fine-tune-value-draft')).toHaveTextContent('Snake'))
    click('fine-tune-change-teams')
    click('fine-tune-back')
    expect(screen.queryByTestId('fine-tune-saved-teams')).toBeNull()
    expect(screen.getByTestId('fine-tune-status').textContent).toBe('')
  })
})

// ── 10. /join with a bad code ────────────────────────────────────────────────────────────────────────
describe('/join with a code that does not work', () => {
  beforeEach(() => {
    params.value = new URLSearchParams('code=BADC0DE')
  })

  it('shows the code box again, filled in, with the problem under it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'That invite code does not match a league.' }), { status: 404 })))
    render(<JoinByCodePage />)
    const error = await screen.findByTestId('league-join-code-error')
    expect(error).toHaveTextContent('That invite code does not match a league.')
    expect(error.getAttribute('role')).toBe('alert')
    const box = screen.getByTestId('league-join-code') as HTMLInputElement
    expect(box.value).toBe('BADC0DE')
    expect(box.getAttribute('aria-invalid')).toBe('true')
    expect(box.getAttribute('aria-describedby')).toBe(error.id)
    expect(screen.getByRole('heading', { name: 'Join a league' })).toBeTruthy()
    expect(screen.getByTestId('league-join-button')).toHaveTextContent('Join with this code anyway')
    expect(screen.queryByText(/creator league/)).toBeNull()
  })

  it('offers a retry with the same code after a network failure', async () => {
    const fetch = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'That invite code does not match a league.' }), { status: 404 }))
    vi.stubGlobal('fetch', fetch)
    render(<JoinByCodePage />)
    expect(await screen.findByRole('heading', { name: /we couldn't check that code/i })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByTestId('league-join-code-error')).toHaveTextContent('That invite code does not match a league.')
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/leagues/join/preview?code=BADC0DE',
      '/api/leagues/join/preview?code=BADC0DE',
    ])
  })

  it('control: with no code there is no error and no "anyway"', () => {
    params.value = new URLSearchParams('')
    render(<JoinByCodePage />)
    expect(screen.getByTestId('league-join-code')).toBeTruthy()
    expect(screen.queryByTestId('league-join-code-error')).toBeNull()
    expect(screen.queryByTestId('league-join-button')).toBeNull()
  })
})
