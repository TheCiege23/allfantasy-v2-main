/**
 * The create screen for basketball, baseball and hockey (owner, 2027-01-02): points, categories or roto is a choice of
 * its own, so baseball roto is no longer line five of one long list; and the commissioner picks daily, weekly or
 * Lock-In lineups, daily being the default in a category or roto league.
 */
import React, { useState } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const lang = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', async () => {
  const { translations: dict } = await import('@/lib/i18n/translations')
  const t = (k: string) => dict[lang.language]?.[k] ?? dict.en[k] ?? k
  return { useLanguage: () => ({ language: lang.language, t, setLanguage: () => {} }), useOptionalLanguage: () => ({ language: lang.language, t }) }
})
vi.mock('@/components/create-league-v2/CreateLeagueVideoTile', () => ({
  CreateLeagueVideoTile: ({ testId, onSelect, title }: { testId: string; onSelect: () => void; title: string }) => (
    <button data-testid={testId} onClick={onSelect}>{title}</button>
  ),
}))

import { DraftStep, LeaguePreviewCard, ReviewCreateStep, nextStateForLeagueType, nextStateForSport } from '@/components/create-league-v2/CreateLeagueWizard'
import { lineupChoiceForWizard, scoringKindsOf } from '@/lib/create-league-v2/scoringAndLineups'
import { getScoringPresetOptionsForSelection } from '@/lib/create-league-v2/rules-engine'
import { DEFAULT_V2_STATE, type CreateLeagueV2State } from '@/lib/create-league-v2/state'
import { submitCreateLeagueV2 } from '@/lib/create-league-v2/submit'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'
import { translations } from '@/lib/i18n/translations'

const base = (patch: Partial<CreateLeagueV2State>): CreateLeagueV2State => ({
  ...DEFAULT_V2_STATE, leagueType: 'redraft', name: 'Diamond Kings', nameTouched: true, draftScheduleLater: true, ...patch,
})
const MLB = base({ sport: 'MLB', scoringPresetId: 'mlb_points' })
const NBA = base({ sport: 'NBA', scoringPresetId: 'nba_points' })

/** The draft step with real state, so a tap shows what the next screen state looks like. */
function Harness({ start }: { start: CreateLeagueV2State }) {
  const [state, setState] = useState(start)
  return (
    <>
      <DraftStep state={state} onChange={(patch) => setState((s) => ({ ...s, ...patch }))} fieldErrors={null} />
      <LeaguePreviewCard state={state} language="en" enabledPremiumCount={0} />
      <output data-testid="preset">{state.scoringPresetId}</output>
    </>
  )
}
const pick = (testId: string) => fireEvent.click(within(screen.getByTestId(testId)).getByRole('radio'))
const isOn = (testId: string) => (within(screen.getByTestId(testId)).getByRole('radio') as HTMLInputElement).checked

afterEach(() => {
  cleanup()
  lang.language = 'en'
  vi.unstubAllGlobals()
})

describe('scoring type', () => {
  it('🛑 baseball: roto is one tap, and the list then holds only the two roto sets', () => {
    render(<Harness start={MLB} />)
    expect(isOn('g30-scoring-kind-points')).toBe(true)
    pick('g30-scoring-kind-roto')
    expect(screen.getByTestId('preset').textContent).toBe('mlb_5x5_roto')
    const options = [...(screen.getByTestId('g30-scoring-preset') as HTMLSelectElement).options].map((o) => o.value)
    expect(options).toEqual(['mlb_5x5_roto', 'mlb_6x6_roto'])
    expect(screen.getByTestId('g30-scoring-preset-hint').textContent).toMatch(/No weekly matchups or playoffs/)
  })

  it('no hint promises weekly lineups any more', () => {
    for (const sport of ['MLB', 'NHL', 'NBA'] as const) {
      for (const option of getScoringPresetOptionsForSelection({ leagueType: 'redraft', sport, idpSelected: false })) {
        expect(option.hint ?? '', option.id).not.toMatch(/weekly lineups/i)
      }
    }
  })

  it('basketball roto has one set, so it is named instead of offered in a one-line list', () => {
    render(<Harness start={NBA} />)
    pick('g30-scoring-kind-roto')
    expect(screen.queryByTestId('g30-scoring-preset')).toBeNull()
    expect(screen.getByTestId('g30-scoring-preset-only').textContent).toBe('9-cat Rotisserie')
    pick('g30-scoring-kind-categories')
    expect(screen.getByTestId('preset').textContent).toBe('nba_9cat')
  })

  it('[control] football and college basketball keep the plain list', () => {
    for (const sport of ['NFL', 'NCAAF', 'NCAAB'] as const) {
      expect(scoringKindsOf(getScoringPresetOptionsForSelection({ leagueType: 'redraft', sport, idpSelected: false }))).toEqual(['points'])
    }
    render(<Harness start={base({ sport: 'NFL', scoringPresetId: 'fb_half_ppr' })} />)
    expect(screen.queryByTestId('g30-scoring-kind')).toBeNull()
    expect(screen.queryByTestId('g30-lineup-mode')).toBeNull()
  })
})

describe('lineups', () => {
  it('a category league starts on daily; the commissioner can pick weekly or Lock-In, and the preview says which', () => {
    render(<Harness start={NBA} />)
    pick('g30-scoring-kind-categories')
    expect(isOn('g30-lineup-mode-daily')).toBe(true)
    pick('g30-lineup-mode-lock_in')
    expect(isOn('g30-lineup-mode-lock_in')).toBe(true)
    expect(screen.getByTestId('g30-league-preview').textContent).toContain('LineupsLock-In')
    pick('g30-lineup-mode-weekly')
    expect(screen.getByTestId('g30-league-preview').textContent).toContain('LineupsWeekly')
  })

  it('the default on screen is the one the server applies, format by format', () => {
    const mode = (patch: Partial<CreateLeagueV2State>) => lineupChoiceForWizard(base(patch))?.mode ?? null
    expect(mode({ sport: 'MLB', scoringPresetId: 'mlb_5x5_roto', leagueType: 'dynasty' })).toBe('daily')
    expect(mode({ sport: 'NHL', scoringPresetId: 'nhl_cats_most', leagueType: 'keeper' })).toBe('daily')
    expect(mode({ sport: 'NBA', scoringPresetId: 'nba_points', leagueType: 'redraft' })).toBe('daily')
    expect(mode({ sport: 'NBA', scoringPresetId: 'nba_points', leagueType: 'dynasty' })).toBe('weekly')
    // No choice: football, a format with its own default, lineups that set themselves.
    expect(mode({ sport: 'NFL', scoringPresetId: 'fb_half_ppr' })).toBeNull()
    expect(mode({ sport: 'NBA', scoringPresetId: 'nba_points', leagueType: 'guillotine' })).toBeNull()
    expect(mode({ sport: 'NBA', scoringPresetId: 'nba_9cat', leagueType: 'dynasty', dynastyBestBall: true })).toBeNull()
  })

  it('a pick does not follow the commissioner to another sport or format: each starts on its own default', () => {
    const weekly = { ...NBA, lineupMode: 'weekly' as const }
    for (const patch of [nextStateForSport(weekly, 'MLB'), nextStateForLeagueType(weekly, 'keeper')]) expect(patch.lineupMode).toBeNull()
  })

  it('Lock-In left over from basketball is dropped in college basketball', () => {
    const choice = lineupChoiceForWizard(base({ sport: 'NCAAB', scoringPresetId: '', lineupMode: 'lock_in' }))!
    expect(choice).toMatchObject({ modes: ['daily', 'weekly'], mode: 'daily', picked: false })
  })

  it('the review names the scoring and the lineups', () => {
    render(<ReviewCreateStep state={{ ...MLB, scoringPresetId: 'mlb_5x5_roto', lineupMode: 'weekly' }} completionIssues={[]} submitError={null} />)
    expect(screen.getByTestId('g30-review-edit-scoring').textContent).toContain('5×5 Rotisserie')
    expect(screen.getByTestId('g30-review-edit-lineups').textContent).toContain('Weekly')
  })

  it('reads in Spanish', () => {
    lang.language = 'es'
    render(<Harness start={{ ...MLB, scoringPresetId: 'mlb_5x5_roto' }} />)
    expect(screen.getByTestId('g30-scoring-kind').textContent).toContain('Tipo de puntuación')
    expect(screen.getByTestId('g30-scoring-preset-hint').textContent).toMatch(/Bateadores/)
    expect(screen.getByTestId('g30-lineup-mode').textContent).toMatch(/Diarias.*Semanales.*Lock-In/s)
    for (const key of Object.keys(translations.es).filter((k) => k.startsWith('createLeague.g30.scoringKind.'))) expect(translations.en[key], key).toBeTruthy()
  })
})

describe('what is sent', () => {
  async function bodyOf(state: CreateLeagueV2State) {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ league: { id: 'L1' } }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    await submitCreateLeagueV2(state).catch(() => undefined)
    const call = (fetchMock.mock.calls as unknown as Array<[string, RequestInit]>).find(([url]) => String(url).includes('/api/leagues'))!
    return JSON.parse(String(call[1].body)) as Record<string, any>
  }

  it('the pick is sent and the server accepts it; the default is left to the server', async () => {
    const roto = { ...MLB, scoringPresetId: 'mlb_5x5_roto' }
    const lockIn = await bodyOf({ ...roto, lineupMode: 'lock_in' })
    expect(lockIn.conceptSetup.lineupMode).toBe('lock_in')
    expect(lockIn.scoringPreset).toBe('mlb_5x5_roto')
    expect(validateCreatePayload(lockIn).ok).toBe(true)
    expect((await bodyOf(roto)).conceptSetup).not.toHaveProperty('lineupMode')
  })

  it('the server refuses a mode the sport or format does not have', async () => {
    const good = await bodyOf({ ...NBA, lineupMode: 'weekly' })
    expect(validateCreatePayload(good).ok).toBe(true)
    const withMode = (patch: Record<string, unknown>, lineupMode: unknown) => validateCreatePayload({ ...good, ...patch, conceptSetup: { ...good.conceptSetup, lineupMode } })
    for (const bad of [withMode({}, 'hourly'), withMode({ sport: 'NCAAB', scoringPreset: 'points' }, 'lock_in'), withMode({ sport: 'NFL', scoringPreset: 'fb_half_ppr' }, 'daily')]) {
      expect(bad).toMatchObject({ ok: false, status: 400 })
      expect((bad as { errors: Array<{ path: string }> }).errors.map((e) => e.path)).toContain('conceptSetup.lineupMode')
    }
  })
})
