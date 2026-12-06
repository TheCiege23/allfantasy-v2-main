/**
 * The low-severity gaps from the create-league UX audit (2026-12-03):
 * 11. A failed Create showed the browser's raw text ("Failed to fetch").
 * 12. Tap targets under 44px: Fine-tune Back and Change, the entry card's button, /join's box and buttons.
 * 13. Out-of-season formats were dimmed divs: not focusable, and the dimming took the hint below contrast.
 * 14. The progress dots were not read aloud, and "3 dots" then "Step 2 of 4" disagreed.
 * 15. No pressed state on rows, tiles, Create and Fine-tune choices; the name box's focus was a 1px colour change.
 * 16. Fine-tune: a radiogroup of aria-pressed buttons, errors under Save, a "Date and time" label tied to nothing.
 * 17. The name box did not capitalise words; /join's code box had no visible label; /join was cyan, create violet.
 */
import React, { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const params = vi.hoisted(() => ({ value: new URLSearchParams('') }))
vi.mock('@/lib/analytics/client', () => ({ sendProductAnalyticsBeacon: vi.fn() }))
vi.mock('@/components/i18n/LanguageProviderClient', () => {
  const language = () => ({ t: (key: string) => key, language: 'en' })
  return { useLanguage: language, useOptionalLanguage: language }
})
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => params.value }))
vi.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated', data: null }) }))
vi.mock('@/components/league-settings/hub/InlineSettingsEditor', () => ({ InlineSettingsEditor: () => null }))
vi.mock('@/components/league-settings/home/SettingsSaveScope', () => ({
  SettingsSaveScope: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  confirmDiscardIfDirty: () => true,
  useSaveScopeHandleRef: () => ({ ref: { current: null }, onReady: () => {} }),
}))
vi.mock('@/components/league-join/SleeperTeamClaim', () => ({ SleeperTeamClaim: () => null }))
vi.mock('@/components/league-join/ClassGateNotice', () => ({ ClassGateNotice: () => null, isClassGateBlocked: () => false }))
const league = vi.hoisted(() => ({
  id: 'L1', name: 'Sunday Funday', leagueType: 'redraft', timezone: 'America/New_York', leagueSize: 12,
  waiverType: 'faab', waiverBudget: 100, playoffTeams: 6, teams: [{ claimedByUserId: 'u1' }],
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

import { CREATE_NETWORK_ERROR, submitCreateLeagueV2 } from '@/lib/create-league-v2/submit'
import { DEFAULT_V2_STATE, type CreateLeagueV2State } from '@/lib/create-league-v2/state'
import { QuickCreate } from '@/components/create-league-v2/QuickCreate'
import { freshCreateLeagueState } from '@/components/create-league-v2/CreateLeagueWizard'
import { analyzeCreateLeagueCompletion } from '@/lib/create-league-v2/form-completion'
import { FineTuneLeague } from '@/components/league-settings/fine-tune/FineTuneLeague'
import { FineTuneDoor } from '@/components/league-settings/fine-tune/FineTuneDoor'
import JoinByCodePage from '@/app/join/page'

const click = (id: string) => fireEvent.click(screen.getByTestId(id))
const cls = (id: string) => screen.getByTestId(id).className

beforeEach(() => {
  window.history.replaceState(null, '', '/create-league')
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

// ── 11 ───────────────────────────────────────────────────────────────────────────────────────────────
describe('a Create that never reached us says so in words', () => {
  const state = (): CreateLeagueV2State =>
    ({ ...DEFAULT_V2_STATE, leagueType: 'redraft', sport: 'NFL', scoringPresetId: 'fb_half_ppr', teamCount: 12, draftType: 'snake', name: 'Net Test', nameTouched: true }) as CreateLeagueV2State

  it('no connection: not "Failed to fetch"', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    const result = await submitCreateLeagueV2(state())
    expect(result).toEqual({ ok: false, error: CREATE_NETWORK_ERROR })
    expect(CREATE_NETWORK_ERROR).toMatch(/wasn't created/)
  })

  it("control: a refusal from the server keeps the server's own reason", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: 'That name is taken.' }) } as Response))
    const result = await submitCreateLeagueV2(state())
    expect(result.ok).toBe(false)
    expect((result as { error: string }).error).not.toBe(CREATE_NETWORK_ERROR)
  })
})

// ── 13, 14, 15, 17 on quick create ───────────────────────────────────────────────────────────────────
function Harness({ onOpenWizard = vi.fn() }: { onOpenWizard?: () => void }) {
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
      onOpenWizard={onOpenWizard as never}
      importedLeagues={[]}
    />
  )
}

describe('quick create', () => {
  it('an out-of-season format is a focusable button that says when it is back, and does nothing', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-03-01T17:00:00Z'))
    const open = vi.fn()
    render(<Harness onOpenWizard={open} />)
    click('quick-create-new')
    click('quick-create-sport-NBA')
    click('quick-create-more')
    const survivor = screen.getByTestId('quick-create-format-survivor')
    expect(survivor.tagName).toBe('BUTTON')
    expect(survivor.getAttribute('aria-disabled')).toBe('true')
    survivor.focus()
    expect(document.activeElement).toBe(survivor)
    const why = document.getElementById(survivor.getAttribute('aria-describedby')!)
    expect(why).toHaveTextContent('Back for 2027-28')
    expect(survivor.className).not.toMatch(/opacity-/)
    fireEvent.click(survivor)
    expect(open).not.toHaveBeenCalled()
  })

  it('the dots are read aloud as questions, 1 to 3', () => {
    render(<Harness />)
    click('quick-create-new')
    expect(screen.getByRole('img', { name: 'Question 1 of 3' })).toBeTruthy()
    click('quick-create-sport-NFL')
    expect(screen.getByRole('img', { name: 'Question 2 of 3' })).toBeTruthy()
    click('quick-create-format-redraft')
    expect(screen.getByRole('img', { name: 'Question 3 of 3' })).toBeTruthy()
  })

  it('rows, tiles and Create show a press; the name box has a real focus ring and capitalises words', () => {
    render(<Harness />)
    expect(cls('quick-create-new')).toMatch(/active:/)
    click('quick-create-new')
    expect(cls('quick-create-sport-NFL')).toMatch(/active:/)
    click('quick-create-sport-NFL')
    click('quick-create-format-redraft')
    expect(cls('quick-create-submit')).toMatch(/active:bg-violet-800/)
    const name = screen.getByTestId('quick-create-name')
    expect(name.className).toMatch(/focus:ring-2/)
    expect(name.getAttribute('autocapitalize')).toBe('words')
    expect(name.getAttribute('enterkeyhint')).toBe('go')
  })
})

// ── 12, 15, 16 on Fine-tune ──────────────────────────────────────────────────────────────────────────
describe('Fine-tune', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ config: { draft_type: 'snake', timer_seconds: 90 }, draftDate: null }), { status: 200 })))
  })
  const openFineTune = async () => {
    render(<FineTuneLeague ctx={{ league, isCommissioner: true } as never} onClose={vi.fn()} />)
    await waitFor(() => expect(screen.getByTestId('fine-tune-value-draft')).toHaveTextContent('Snake'))
  }

  it('Change, Back and the choices are 44px targets, and choices show a press', async () => {
    await openFineTune()
    expect(cls('fine-tune-change-teams')).toMatch(/\bmin-h-11\b/)
    click('fine-tune-change-teams')
    expect(cls('fine-tune-back')).toMatch(/\bmin-h-11\b/)
    expect(cls('fine-tune-teams-10')).toMatch(/\bmin-h-11\b.*active:/)
  })

  it('the waiver choices are a group of toggle buttons, not a radiogroup', async () => {
    await openFineTune()
    click('fine-tune-change-waivers')
    expect(screen.queryByRole('radiogroup')).toBeNull()
    expect(screen.getByRole('group', { name: 'How free agents get claimed' })).toBeTruthy()
  })

  it('"Date and time" names the two fields it sits over', async () => {
    await openFineTune()
    click('fine-tune-change-draft')
    const group = screen.getByRole('group', { name: 'Date and time' })
    expect(group.contains(screen.getByTestId('fine-tune-draft-date'))).toBe(true)
    expect(group.contains(screen.getByTestId('fine-tune-draft-time'))).toBe(true)
  })

  it('the entry card button is a 44px target', () => {
    render(<FineTuneDoor onOpen={vi.fn()} />)
    expect(cls('league-fine-tune-open')).toMatch(/\bmin-h-11\b/)
  })
})

// ── 12, 17 on /join ──────────────────────────────────────────────────────────────────────────────────
describe('/join', () => {
  it('the code box has a visible label, 44px box and button, and the app violet', () => {
    params.value = new URLSearchParams('')
    render(<JoinByCodePage />)
    const box = screen.getByLabelText('Invite code')
    expect(box).toBe(screen.getByTestId('league-join-code'))
    expect(screen.getByText('Invite code').tagName).toBe('LABEL')
    expect(box.className).toMatch(/\bmin-h-11\b/)
    const go = screen.getByTestId('league-join-continue')
    expect(go.className).toMatch(/\bmin-h-11\b/)
    expect(go.className).toMatch(/bg-violet-600/)
    expect(go.className).not.toMatch(/cyan/)
  })
})
