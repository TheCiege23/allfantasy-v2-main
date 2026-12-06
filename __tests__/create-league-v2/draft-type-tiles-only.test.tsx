/**
 * The draft-type tiles are the only draft-type control (2026-10-12). A dropdown under them used to
 * offer the same list again; it was removed, so the scoring preset is the one select left.
 */
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_V2_STATE } from '@/lib/create-league-v2/state'

vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
vi.mock('@/components/create-league-v2/CreateLeagueVideoTile', () => ({
  CreateLeagueVideoTile: ({ testId, onSelect, title }: { testId: string; onSelect: () => void; title: string }) => (
    <button data-testid={testId} onClick={onSelect}>{title}</button>
  ),
}))

import { DraftStep } from '@/components/create-league-v2/CreateLeagueWizard'

afterEach(cleanup)

const state = { ...DEFAULT_V2_STATE, sport: 'NFL' as const, leagueType: 'redraft' as const, scoringPresetId: 'fb_half_ppr', draftType: 'snake' as const }

describe('draft type is chosen with tiles only', () => {
  it('the scoring preset is the only select on the Draft step', () => {
    const { container } = render(<DraftStep state={state} onChange={vi.fn()} fieldErrors={null} />)
    const selects = [...container.querySelectorAll('select')].map((s) => s.getAttribute('data-testid'))
    expect(selects.sort()).toEqual(['g30-scoring-preset', 'g30-timezone'])
    expect(screen.queryByTestId('g30-draft-type')).toBeNull()
  })

  it('each tile sets the draft type', () => {
    const onChange = vi.fn()
    render(<DraftStep state={state} onChange={onChange} fieldErrors={null} />)
    fireEvent.click(screen.getByTestId('g31-draft-type-linear'))
    fireEvent.click(screen.getByTestId('g31-draft-type-auction'))
    expect(onChange.mock.calls.map(([patch]) => patch.draftType)).toEqual(['linear', 'auction'])
  })

  it('puts both MLB rotisserie options on the main Draft step', () => {
    const onChange = vi.fn()
    render(<DraftStep state={{ ...state, sport: 'MLB', scoringPresetId: 'mlb_5x5_roto' }} onChange={onChange} fieldErrors={null} />)
    const select = screen.getByTestId('g30-scoring-preset') as HTMLSelectElement
    expect(select.closest('details')).toBeNull()
    expect(Array.from(select.options, option => option.value)).toEqual(expect.arrayContaining(['mlb_5x5_roto', 'mlb_6x6_roto']))
    for (const id of ["mlb_5x5_roto", "mlb_6x6_roto"]) {
      expect(Array.from(select.options).find((option) => option.value === id)?.textContent).toMatch(/rotisserie/i)
    }
    fireEvent.change(select, { target: { value: 'mlb_6x6_roto' } })
    expect(onChange).toHaveBeenCalledWith({ scoringPresetId: 'mlb_6x6_roto' })
  })

  it('a server draft-type error is shown under the tiles', () => {
    render(<DraftStep state={state} onChange={vi.fn()} fieldErrors={{ draftType: 'Pick a draft type this format allows.' }} />)
    expect(screen.getByRole('alert').textContent).toBe('Pick a draft type this format allows.')
  })
})
