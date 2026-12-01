// @vitest-environment jsdom
/**
 * Scoring boxes in every sport's panel (owner, 2026-12-01: "it adds the total … doesn't show the current
 * score in the box"). Focus selects the number so typing replaces it; an emptied box sends nothing and
 * shows the saved value again when left. Redraft roster editors no longer offer dynasty-only stash rows.
 */
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ScoringValueInput } from '@/components/league-settings/scoring/ScoringValueInput'
import { isLongTermOnlySlot } from '@/lib/league-creation/prospectStashPolicy'

describe('ScoringValueInput', () => {
  it('shows the current value and selects it on focus', () => {
    render(<ScoringValueInput value={4} onCommit={() => {}} />)
    const box = screen.getByTestId('scoring-value-input') as HTMLInputElement
    expect(box.value).toBe('4')
    const select = vi.spyOn(box, 'select')
    fireEvent.focus(box)
    expect(select).toHaveBeenCalled()
  })

  it('sends the typed number, never an empty box, and restores the value when left empty', () => {
    const onCommit = vi.fn()
    render(<ScoringValueInput value={4} onCommit={onCommit} />)
    const box = screen.getByTestId('scoring-value-input') as HTMLInputElement
    fireEvent.focus(box)
    fireEvent.change(box, { target: { value: '6' } })
    expect(onCommit).toHaveBeenLastCalledWith(6)
    fireEvent.change(box, { target: { value: '' } })
    expect(onCommit).toHaveBeenCalledTimes(1)
    fireEvent.blur(box)
    expect(box.value).toBe('4')
  })
})

describe('redraft roster editor rows', () => {
  it('hides stash rows and NHL IR+, keeps IR, IL+ and bench', () => {
    for (const k of ['TAXI', 'DEVY', 'PROSPECT', 'RIGHTS', 'MINORS', 'RESERVE', 'IR_PLUS']) expect(isLongTermOnlySlot(k)).toBe(true)
    for (const k of ['IR', 'IL', 'IL_PLUS', 'BN', 'NA']) expect(isLongTermOnlySlot(k)).toBe(false)
  })
})
