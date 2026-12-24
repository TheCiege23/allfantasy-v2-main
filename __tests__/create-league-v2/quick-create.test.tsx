/**
 * The three-question create flow (owner's decision 2026-12-03, artifacts/simplify-phase2):
 * "What do you want to do?", then sport → format → name → Create. Classics first, specialty formats
 * behind "Try something different", and a format that cannot fit this season greyed out with when it
 * is back. Anything these screens cannot fix opens the full wizard on the step that can.
 */
import React, { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const beacon = vi.hoisted(() => vi.fn())
vi.mock('@/lib/analytics/client', () => ({ sendProductAnalyticsBeacon: beacon }))
// Swappable so one test can stand in for the provider's "dictionary still loading" answer ('').
const dictionary = vi.hoisted(() => ({ t: (k: string) => k }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useLanguage: () => ({ t: (k: string) => dictionary.t(k), language: 'en' }) }))
vi.mock('@/hooks/useEntitlements', () => ({ useEntitlements: () => ({ hasCommissioner: false, loading: false }) }))
// eslint-disable-next-line @next/next/no-img-element
vi.mock('next/image', () => ({ default: (props: { alt: string }) => <img alt={props.alt} /> }))
vi.mock('@/components/create-league-v2/CreateLeagueVideoTile', () => ({
  CreateLeagueVideoTile: ({ title, onSelect, testId }: { title: string; onSelect: () => void; testId: string }) => (
    <button type="button" onClick={onSelect} data-testid={testId}>{title}</button>
  ),
}))

import { QuickCreate } from '@/components/create-league-v2/QuickCreate'
import { freshCreateLeagueState } from '@/components/create-league-v2/CreateLeagueWizard'
import { DEFAULT_V2_STATE, type CreateLeagueV2State } from '@/lib/create-league-v2/state'
import { analyzeCreateLeagueCompletion } from '@/lib/create-league-v2/form-completion'
import { translations } from '@/lib/i18n/translations'
import { getClientLeagueCreateOptionsCatalog } from '@/lib/create-league-v2/options-catalog-client'

let latest: CreateLeagueV2State
const onSubmit = vi.fn()
const onOpenWizard = vi.fn()

function Harness({ initial }: { initial?: Partial<CreateLeagueV2State> }) {
  const [state, setState] = useState<CreateLeagueV2State>({
    ...freshCreateLeagueState(DEFAULT_V2_STATE),
    timezone: 'America/New_York',
    ...initial,
  })
  latest = state
  return (
    <QuickCreate
      state={state}
      onChange={(patch) => setState((s) => ({ ...s, ...patch }))}
      completionIssues={analyzeCreateLeagueCompletion(state)}
      submitting={false}
      submitError={null}
      fieldErrors={null}
      onSubmit={onSubmit}
      onOpenWizard={onOpenWizard}
      importedLeagues={[{ id: 'imp-1', name: 'Old Sleeper League', sport: 'NFL' }]}
    />
  )
}

const click = (id: string) => fireEvent.click(screen.getByTestId(id))

beforeEach(() => {
  onSubmit.mockClear()
  onOpenWizard.mockClear()
  beacon.mockClear()
})
afterEach(() => {
  cleanup()
  dictionary.t = (k: string) => k
  vi.useRealTimers()
})

describe('quick create', () => {
  it('opens on one question with three answers', () => {
    render(<Harness />)
    expect(screen.getByRole('heading', { name: 'What do you want to do?' })).toBeTruthy()
    expect(screen.getByTestId('quick-create-join').getAttribute('href')).toBe('/join')
    expect(screen.getByTestId('quick-create-bring')).toBeTruthy()
    expect(screen.getByTestId('quick-create-new')).toBeTruthy()
  })

  it('Bring my league lists the providers that work, and leagues already imported', () => {
    render(<Harness />)
    click('quick-create-bring')
    expect(screen.getByTestId('quick-create-import-sleeper').getAttribute('href')).toBe('/import?provider=sleeper')
    expect(screen.getByTestId('quick-create-import-espn').getAttribute('href')).toBe('/import?provider=espn')
    expect(screen.getByTestId('quick-create-import-yahoo').getAttribute('href')).toBe('/import?provider=yahoo')
    expect(screen.getByTestId('quick-create-imported')).toHaveTextContent('Old Sleeper League')
  })

  it('creates a classic league in three answers, draft date later', () => {
    render(<Harness />)
    click('quick-create-new')
    click('quick-create-sport-NBA')
    // Classics first; specialty formats listed beneath them on the same screen.
    expect(screen.getByTestId('quick-create-format-redraft')).toBeTruthy()
    expect(screen.getByTestId('quick-create-format-redraft').compareDocumentPosition(screen.getByTestId('quick-create-format-guillotine')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    click('quick-create-format-redraft')

    fireEvent.change(screen.getByTestId('quick-create-name'), { target: { value: 'Hoop Dreams' } })
    expect(screen.getByTestId('quick-create-defaults')).toHaveTextContent(/teams, .+ scoring/)
    click('quick-create-submit')

    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onOpenWizard).not.toHaveBeenCalled()
    expect(latest).toMatchObject({ sport: 'NBA', leagueType: 'redraft', name: 'Hoop Dreams', draftScheduleLater: true, draftDate: '', draftTime: '' })
    expect(analyzeCreateLeagueCompletion(latest)).toEqual([])
  })

  it('Create with no name says so beside the box and does not submit', () => {
    render(<Harness />)
    click('quick-create-new')
    click('quick-create-sport-NFL')
    click('quick-create-format-keeper')
    expect(screen.queryByTestId('quick-create-name-error')).toBeNull() // not red before trying
    click('quick-create-submit')
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByTestId('quick-create-name-error')).toHaveTextContent('Give your league a name.')
    expect(document.activeElement).toBe(screen.getByTestId('quick-create-name'))
  })

  it('a specialty format opens the full wizard on Basics with the format chosen', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-20T17:00:00Z'))
    render(<Harness />)
    click('quick-create-new')
    click('quick-create-sport-NFL')
    click('quick-create-format-guillotine')
    // Back from the wizard returns to the format screen, where the specialty list now lives.
    expect(onOpenWizard).toHaveBeenCalledWith('basics', { step: 'format' })
    expect(latest.leagueType).toBe('guillotine')
    expect(latest.leagueTypeTouched).toBe(true)
  })

  it('names every format row while the dictionary is still loading', () => {
    // The provider answers '' until the full English dictionary lands; rows were blank for seconds.
    dictionary.t = () => ''
    render(<Harness />)
    click('quick-create-new')
    click('quick-create-sport-NFL')
    for (const id of ['redraft', 'guillotine', 'big_brother', 'zombie', 'devy']) {
      expect((screen.getByTestId(`quick-create-format-${id}`).textContent ?? '').trim().length).toBeGreaterThan(3)
    }
  })

  it('lists specialty formats on the format screen without a tap, then Tournament as a link', () => {
    render(<Harness />)
    click('quick-create-new')
    click('quick-create-sport-NFL')
    expect(screen.queryByTestId('quick-create-more')).toBeNull()
    for (const id of ['guillotine', 'big_brother', 'zombie', 'devy']) expect(screen.getByTestId(`quick-create-format-${id}`)).toBeTruthy()
    const tournament = screen.getByTestId('quick-create-link-tournament')
    expect(tournament.tagName).toBe('A')
    expect(tournament.getAttribute('href')).toBe('/tournament-hub/new')
    expect(tournament).not.toHaveTextContent('Coming soon')
    // A link changes nothing on the form and never opens the wizard.
    fireEvent.click(tournament)
    expect(onOpenWizard).not.toHaveBeenCalled()
  })

  it('King of the Hill is a format you can pick, in every sport: it opens the wizard on a Redraft league with the crown rules', () => {
    for (const sport of ['NFL', 'NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER']) {
      onOpenWizard.mockClear()
      const view = render(<Harness />)
      click('quick-create-new')
      click(`quick-create-sport-${sport}`)
      // It was a "Coming soon" link to its preview page until 2026-12-23.
      expect(screen.queryByTestId('quick-create-link-king_of_the_hill'), sport).toBeNull()
      const koth = screen.getByTestId('quick-create-format-king_of_the_hill')
      expect(koth, sport).not.toHaveTextContent('Coming soon')
      expect(koth.getAttribute('aria-disabled'), sport).not.toBe('true')
      fireEvent.click(koth)
      expect(onOpenWizard, sport).toHaveBeenCalledWith('basics', { step: 'format' })
      view.unmount()
    }
  })

  it('greys out a format that cannot fit this season, with the season it is back for', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // NBA, 1 March 2027: no Survivor cast can finish the 2026-27 season.
    vi.setSystemTime(new Date('2027-03-01T17:00:00Z'))
    render(<Harness />)
    click('quick-create-new')
    click('quick-create-sport-NBA')
    const survivor = screen.getByTestId('quick-create-format-survivor')
    expect(survivor.getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByTestId('quick-create-back-survivor')).toHaveTextContent('Back for 2027-28')
    fireEvent.click(survivor)
    expect(onOpenWizard).not.toHaveBeenCalled()
  })

  it('a rule the three screens cannot fix opens the wizard where it can be fixed, never submits around it', () => {
    // Something only the wizard edits is wrong: no timezone (a Draft-step field).
    render(<Harness initial={{ name: 'Sunday Funday', timezone: '' }} />)
    click('quick-create-new')
    click('quick-create-sport-NFL')
    click('quick-create-format-redraft')
    click('quick-create-submit')
    expect(onSubmit).not.toHaveBeenCalled()
    // With the reason, so the wizard can say why it opened instead of making the league.
    expect(onOpenWizard).toHaveBeenCalledWith('draft', {
      step: 'name',
      notice: expect.stringMatching(/^One thing to fix before your league can be created: ./),
    })
  })

  it('"Set everything up now instead" opens the full wizard', () => {
    render(<Harness />)
    click('quick-create-new')
    click('quick-create-sport-NFL')
    click('quick-create-format-dynasty')
    click('quick-create-all-settings')
    expect(onOpenWizard).toHaveBeenCalledWith('basics', { step: 'name' })
  })

  it('🛑 names King of the Hill in Spanish on the format list', () => {
    dictionary.t = (k: string) => translations.es[k] ?? translations.en[k] ?? k
    render(<Harness />)
    click('quick-create-new')
    click('quick-create-sport-NFL')
    const row = screen.getByTestId('quick-create-format-king_of_the_hill')
    expect(row.textContent).toContain('Rey de la colina')
    expect(row.textContent).toContain('Un equipo lleva la corona. Todos juegan para quitársela.')
  })

  it('🛑 describes every specialty format in Spanish, and keeps the catalog’s own words in English', () => {
    const concepts = getClientLeagueCreateOptionsCatalog().concepts.filter((c) => !['redraft', 'dynasty', 'keeper', 'best_ball', 'guillotine', 'idp'].includes(c.id))
    expect(concepts.length).toBeGreaterThan(7)
    for (const { id, title, subtitle } of concepts) {
      const key = `createLeague.g30.leagueType.${id}`
      expect([translations.en[key], translations.en[`${key}.hint`]], id).toEqual([title, subtitle])
      expect(translations.es[`${key}.hint`], id).toBeTruthy()
      expect(translations.es[`${key}.hint`], id).not.toBe(subtitle)
    }
    dictionary.t = (k: string) => translations.es[k] ?? translations.en[k] ?? k
    render(<Harness />)
    click('quick-create-new')
    click('quick-create-sport-NFL')
    for (const { id, subtitle } of concepts) expect(screen.queryByTestId(`quick-create-format-${id}`)?.textContent ?? '', id).not.toContain(subtitle)
    expect(screen.getByTestId('quick-create-format-pirate').textContent).toContain('Pirata')
  })
})
