/**
 * The box a commissioner types the FAAB budget into (owner, 2026-12-24: "add an input box and the system saves their
 * choice"), on the create form and on the settings screens.
 *
 * What each one must get right: any whole number up to $1,000,000 is saved as typed; a half-typed number saves nothing
 * (the old boxes saved every keystroke, so pausing at 25 on the way to 250000 took money off every team); and a number
 * that cannot be saved says so beside the box instead of quietly becoming another one.
 */
import React, { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const lang = vi.hoisted(() => ({ language: 'en' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => {
  const value = () => ({ language: lang.language, t: (key: string) => key })
  return { useLanguage: value, useOptionalLanguage: value }
})
vi.mock('@/components/create-league-v2/CreateLeagueVideoTile', () => ({
  CreateLeagueVideoTile: ({ testId, onSelect }: { testId: string; onSelect: () => void }) => <button data-testid={testId} onClick={onSelect}>Select</button>,
}))

import { FaabBudgetInput } from '@/components/league-settings/FaabBudgetInput'
import { LeagueSettingsHubView, type HubCallbacks, type HubViewData } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { buildGeneralGroups, buildWaiverGroups } from '@/lib/league-settings-hub/hubModel'
import { FaabBudgetSetup, LeagueBasicsStep, ReviewCreateStep, nextStateForKingOfTheHill, nextStateForLeagueType, nextStateForSport, stepForIssue } from '@/components/create-league-v2/CreateLeagueWizard'
import { DEFAULT_V2_STATE, SUPPORTED_SPORTS, type CreateLeagueV2State } from '@/lib/create-league-v2/state'
import { createFaabBudget, createLeagueStartsOnFaab, defaultCreateFaabBudget } from '@/lib/create-league-v2/faabBudget'
import { analyzeCreateLeagueCompletion } from '@/lib/create-league-v2/form-completion'
import { placeIssues } from '@/lib/create-league-v2/step-validation'
import { parseServerFieldErrors, stepForServerFieldErrors } from '@/lib/create-league-v2/serverFieldErrors'

afterEach(() => { cleanup(); lang.language = 'en' })

const RANGE_ERROR = /whole number from \$[01] to \$1,000,000/

function newLeague(concept: string, sport = 'NBA', patch: Partial<CreateLeagueV2State> = {}): CreateLeagueV2State {
  const base = { ...DEFAULT_V2_STATE, ...nextStateForSport(DEFAULT_V2_STATE, sport as never) }
  const next = concept === 'king_of_the_hill' ? nextStateForKingOfTheHill(base) : nextStateForLeagueType(base, concept as never)
  return { ...base, ...next, leagueTypeTouched: true, name: 'Test league', nameTouched: true, draftScheduleLater: true, ...patch }
}

describe('creating a league', () => {
  function Form({ start, show = 'box' }: { start: CreateLeagueV2State; show?: 'box' | 'basics' }) {
    const [state, setState] = useState(start)
    const props = { state, onChange: (patch: Partial<CreateLeagueV2State>) => setState((s) => ({ ...s, ...patch })), fieldErrors: null }
    return <>
      {show === 'box' ? <FaabBudgetSetup {...props} /> : <LeagueBasicsStep {...props} />}
      <output data-testid="budget">{JSON.stringify(createFaabBudget(state))}</output>
    </>
  }
  const box = () => screen.getByTestId('g30-faab-budget-input') as HTMLInputElement
  const budget = () => JSON.parse(screen.getByTestId('budget').textContent!)

  it('the Basics step offers the box with the format\'s default in it, and takes $1,000,000', () => {
    render(<Form start={newLeague('king_of_the_hill')} show="basics" />)
    expect(box().value).toBe('100')
    fireEvent.change(box(), { target: { value: '1000000' } })
    expect(budget()).toEqual({ ok: true, value: 1_000_000 })
    fireEvent.blur(box())
    expect(box().value).toBe('1,000,000')
    expect(budget()).toEqual({ ok: true, value: 1_000_000 })
  })

  it('can be emptied to retype, and goes back to the default when it is left empty', () => {
    render(<Form start={newLeague('survivor_guillotine')} />)
    expect(box().value).toBe('1,000')
    fireEvent.change(box(), { target: { value: '' } })
    expect(box().value).toBe('')
    fireEvent.change(box(), { target: { value: '5' } })
    expect(box().value).toBe('5')
    fireEvent.change(box(), { target: { value: '' } })
    fireEvent.blur(box())
    expect(box().value).toBe('1,000')
    expect(budget()).toEqual({ ok: true, value: 1_000 })
  })

  it.each(['1000001', '12.5', '0', 'lots'])('%s says what is allowed and stops the form at the box', (typed) => {
    render(<Form start={newLeague('redraft')} />)
    fireEvent.change(box(), { target: { value: typed } })
    expect(screen.getByRole('alert')).toHaveTextContent(RANGE_ERROR)
    expect(box()).toHaveAttribute('aria-invalid', 'true')
    fireEvent.blur(box())
    expect(box().value).toBe(typed)

    const state = newLeague('redraft', 'NBA', { faabBudgetText: typed })
    const issues = analyzeCreateLeagueCompletion(state)
    expect(issues.map((i) => i.code)).toEqual(['faab_budget_invalid'])
    expect(issues[0]!.message).toBe('The FAAB budget must be a whole number from $1 to $1,000,000.')
    expect(placeIssues(issues, state)[0]).toMatchObject({ step: 'basics', field: 'faabBudget' })
    expect(stepForIssue('faab_budget_invalid')).toBe('basics')
  })

  it('a refusal from the server lands on the box', () => {
    const errors = parseServerFieldErrors([{ path: 'conceptSetup.faabBudget', message: 'No' }])
    expect(errors.faabBudget).toBe('No')
    expect(stepForServerFieldErrors(errors)).toEqual({ step: 'basics', message: 'No' })
    render(<FaabBudgetSetup state={newLeague('redraft')} onChange={vi.fn()} fieldErrors={errors} />)
    expect(screen.getByRole('alert')).toHaveTextContent('No')
  })

  it('Review shows the budget the league will be made with', () => {
    const review = (state: CreateLeagueV2State) => render(<ReviewCreateStep state={state} completionIssues={[]} submitError={null} />)
    const { unmount } = review(newLeague('king_of_the_hill', 'NFL', { faabBudgetText: '1,000,000' }))
    expect(screen.getByTestId('g30-review-faab-budget')).toHaveTextContent('$1,000,000 per team')
    unmount()
    // A dynasty league says it once, in its own waivers tile.
    review(newLeague('dynasty', 'NBA', { faabBudgetText: '2500' }))
    expect(screen.getByTestId('g30-review-dynasty-waivers')).toHaveTextContent('$2,500')
    expect(screen.queryByTestId('g30-review-faab-budget')).toBeNull()
  })

  it('is offered in every sport for the formats that bid, and never for a league that does not', () => {
    for (const sport of SUPPORTED_SPORTS) {
      for (const concept of ['redraft', 'keeper', 'king_of_the_hill', 'dynasty', 'guillotine', 'survivor_guillotine'] as const) {
        expect(createLeagueStartsOnFaab(newLeague(concept, sport)), `${concept} ${sport}`).toBe(true)
      }
      expect(createFaabBudget(newLeague('zombie', sport)), `zombie ${sport}`).toBeNull()
    }
    // A dynasty league that starts on waiver priority has no budget to type, whatever is left over in the box.
    const dynasty = newLeague('dynasty', 'NBA', { faabBudgetText: 'nonsense' })
    const rolling = { ...dynasty, dynasty: { ...dynasty.dynasty!, waiverType: 'rolling' as const } }
    expect(createFaabBudget(rolling)).toBeNull()
    expect(analyzeCreateLeagueCompletion(rolling).map((i) => i.code)).not.toContain('faab_budget_invalid')
    render(<FaabBudgetSetup state={rolling} onChange={vi.fn()} fieldErrors={null} />)
    expect(screen.queryByTestId('g30-faab-budget')).toBeNull()
  })

  it('a form saved before the box existed opens on the default', () => {
    const { faabBudgetText: _gone, ...old } = newLeague('redraft')
    expect(createFaabBudget(old as CreateLeagueV2State)).toEqual({ ok: true, value: 100 })
    expect(defaultCreateFaabBudget(old as CreateLeagueV2State)).toBe(100)
  })
})

describe('League Settings', () => {
  const payload = (waiverBudget: number) => ({ league: { sport: 'NFL', season: 2026, teamCount: 12, waiverType: 'faab', waiverBudget, waiverMinBid: 0, waiverHours: 24 } })
  function open(waiverBudget: number, onSetSetting: HubCallbacks['onSetSetting']) {
    const data = {
      leagueId: 'L', leagueName: 'Test League', kind: 'redraft', sport: 'NFL', season: 2026, teamCount: 12,
      canEdit: true, isHeadCommissioner: true, importedFrom: null,
      general: buildGeneralGroups(payload(waiverBudget), 'redraft'), waivers: buildWaiverGroups(payload(waiverBudget), 'redraft'),
    } as unknown as HubViewData
    render(<LeagueSettingsHubView data={data} cb={{ onSetSetting } as unknown as HubCallbacks} />)
    fireEvent.click(screen.getByTestId('setting-row-waiverBudget'))
  }
  const box = () => screen.getByTestId('setting-amount-input') as HTMLInputElement

  it('takes a typed $1,000,000 and saves it as a number', async () => {
    const onSet = vi.fn(async () => null)
    open(100, onSet)
    expect(box().value).toBe('100')
    fireEvent.change(box(), { target: { value: '1,000,000' } })
    expect(onSet).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('setting-amount-save'))
    await waitFor(() => expect(onSet).toHaveBeenCalledWith('waiverBudget', 1_000_000))
    await waitFor(() => expect(screen.queryByTestId('setting-picker')).toBeNull())
  })

  it('Enter saves too, and the quick picks still work', async () => {
    const onSet = vi.fn(async () => null)
    open(100, onSet)
    fireEvent.change(box(), { target: { value: '737' } })
    fireEvent.submit(screen.getByTestId('setting-amount'))
    await waitFor(() => expect(onSet).toHaveBeenCalledWith('waiverBudget', 737))
    cleanup()
    open(737, onSet)
    // A typed budget stays on the list, marked, with the usual ones around it.
    expect(screen.getByTestId('setting-choice-737')).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByTestId('setting-choice-200'))
    await waitFor(() => expect(onSet).toHaveBeenLastCalledWith('waiverBudget', 200))
  })

  it.each(['1000001', '99.5', ''])('%j cannot be saved', (typed) => {
    const onSet = vi.fn(async () => null)
    open(100, onSet)
    fireEvent.change(box(), { target: { value: typed } })
    expect(screen.getByTestId('setting-amount-save')).toBeDisabled()
    fireEvent.submit(screen.getByTestId('setting-amount'))
    expect(onSet).not.toHaveBeenCalled()
    expect(screen.getByText(RANGE_ERROR)).toBeTruthy()
  })

  it('a refusal stays in the sheet with what was typed', async () => {
    open(100, vi.fn(async () => 'The season is over.'))
    fireEvent.change(box(), { target: { value: '500' } })
    fireEvent.click(screen.getByTestId('setting-amount-save'))
    expect(await screen.findByText('The season is over.')).toBeTruthy()
    expect(box().value).toBe('500')
  })

  it('only the budget can be typed; the other settings are still lists', () => {
    const rows = [...buildGeneralGroups(payload(100), 'redraft'), ...buildWaiverGroups(payload(100), 'redraft')].flatMap((g) => g.rows)
    expect(rows.filter((r) => r.edit?.amount).map((r) => r.edit!.field)).toEqual(['waiverBudget'])
    expect(rows.find((r) => r.key === 'budget')!.edit!.amount).toEqual({ min: 0, max: 1_000_000 })
  })
})

describe('the settings screens that save on their own', () => {
  function Screen({ onCommit, onType, onClear, start = 100 }: { onCommit?: (n: number) => void; onType?: React.ComponentProps<typeof FaabBudgetInput>['onType']; onClear?: () => void; start?: number | null }) {
    const [value, setValue] = useState<number | null>(start)
    return <FaabBudgetInput value={value} testId="box" onType={onType} onClear={onClear && (() => { setValue(null); onClear() })}
      onCommit={onCommit && ((n) => { setValue(n); onCommit(n) })} />
  }
  const box = () => screen.getByTestId('box') as HTMLInputElement

  it('🛑 saves once, when the number is finished, and never on the way to it', () => {
    const saved = vi.fn()
    render(<Screen onCommit={saved} />)
    fireEvent.focus(box())
    for (const typed of ['', '2', '25', '250', '2500', '25000', '250000']) fireEvent.change(box(), { target: { value: typed } })
    expect(saved).not.toHaveBeenCalled()
    fireEvent.blur(box())
    expect(saved.mock.calls).toEqual([[250_000]])
    expect(box().value).toBe('250,000')
  })

  it('Enter saves; leaving the box unchanged does not', () => {
    const saved = vi.fn()
    render(<Screen onCommit={saved} />)
    fireEvent.change(box(), { target: { value: '100' } })
    fireEvent.blur(box())
    expect(saved).not.toHaveBeenCalled()
    fireEvent.change(box(), { target: { value: '300' } })
    fireEvent.keyDown(box(), { key: 'Enter' })
    fireEvent.blur(box())
    expect(saved.mock.calls).toEqual([[300]])
  })

  it('an unusable number is explained and never saved; an emptied box puts the budget back', () => {
    const saved = vi.fn()
    render(<Screen onCommit={saved} />)
    fireEvent.change(box(), { target: { value: '1000001' } })
    fireEvent.blur(box())
    expect(screen.getByTestId('box-error')).toHaveTextContent(RANGE_ERROR)
    expect(box().value).toBe('1000001')
    fireEvent.change(box(), { target: { value: '' } })
    fireEvent.blur(box())
    expect(box().value).toBe('100')
    expect(saved).not.toHaveBeenCalled()
  })

  it('closing the panel with a finished number in the box keeps it', () => {
    const saved = vi.fn()
    const { unmount } = render(<Screen onCommit={saved} />)
    fireEvent.change(box(), { target: { value: '640' } })
    unmount()
    expect(saved.mock.calls).toEqual([[640]])
  })

  it('a form with its own Save hears every change, and hears the old budget when the box is left empty', () => {
    const typed = vi.fn()
    render(<Screen onType={typed} />)
    fireEvent.focus(box())
    fireEvent.change(box(), { target: { value: '5' } })
    fireEvent.change(box(), { target: { value: '5x' } })
    fireEvent.change(box(), { target: { value: '' } })
    fireEvent.blur(box())
    expect(typed.mock.calls.map(([reading]) => reading)).toEqual([
      { ok: true, value: 5 }, { ok: false, problem: 'not_whole' }, { ok: false, problem: 'empty' }, { ok: true, value: 100 },
    ])
  })

  it('an optional budget can be cleared', () => {
    const cleared = vi.fn()
    render(<Screen onCommit={vi.fn()} onClear={cleared} />)
    fireEvent.change(box(), { target: { value: '' } })
    fireEvent.blur(box())
    expect(cleared).toHaveBeenCalledTimes(1)
    expect(box().value).toBe('')
  })
})

describe('in Spanish', () => {
  it('the form, the settings sheet and the settings box all say it in Spanish', () => {
    lang.language = 'es'
    render(<FaabBudgetSetup state={newLeague('redraft', 'NBA', { faabBudgetText: '1000001' })} onChange={vi.fn()} fieldErrors={null} />)
    expect(screen.getByLabelText('Presupuesto FAAB')).toBeTruthy()
    expect(screen.getByRole('alert')).toHaveTextContent('Escribe un número entero de $1 a $1,000,000.')
    cleanup()

    const payload = { league: { sport: 'NFL', season: 2026, teamCount: 12, waiverType: 'faab', waiverBudget: 100, waiverMinBid: 0, waiverHours: 24 } }
    render(<LeagueSettingsHubView cb={{ onSetSetting: vi.fn() } as unknown as HubCallbacks} data={{
      leagueId: 'L', leagueName: 'Liga', kind: 'redraft', sport: 'NFL', season: 2026, teamCount: 12, canEdit: true, isHeadCommissioner: true, importedFrom: null,
      general: buildGeneralGroups(payload, 'redraft'), waivers: buildWaiverGroups(payload, 'redraft'),
    } as unknown as HubViewData} />)
    fireEvent.click(screen.getByTestId('setting-row-waiverBudget'))
    expect(screen.getByText('Escribe cualquier número entero de $0 a $1,000,000.')).toBeTruthy()
    expect(screen.getByTestId('setting-amount-save')).toHaveTextContent('Guardar')
    cleanup()

    render(<FaabBudgetInput value={100} testId="box" onCommit={vi.fn()} />)
    fireEvent.change(screen.getByTestId('box'), { target: { value: 'x' } })
    expect(screen.getByTestId('box-error')).toHaveTextContent('Escribe un número entero de $0 a $1,000,000.')
  })
})
