import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AmbushSchedulePicker, type AmbushPreview } from '@/components/zombie/AmbushSchedulePicker'

const preview: AmbushPreview = { week: 6, previewHash: 'h'.repeat(64), remaining: 2, matches: [
  { id: 'm1', homeRosterId: 'a', awayRosterId: 'b', homeName: 'Alpha', awayName: 'Bravo', homeRole: 'Whisperer', awayRole: 'Zombie', locked: false },
  { id: 'm2', homeRosterId: 'c', awayRosterId: 'd', homeName: 'Charlie', awayName: 'Delta', homeRole: 'Survivor', awayRole: 'Survivor', locked: false },
] }
beforeEach(() => { HTMLDialogElement.prototype.showModal ??= function () { this.open = true } })
afterEach(() => cleanup())

describe('Ambush schedule picker', () => {
  it('labels the dialog and shows every team with its role badge', () => {
    render(<AmbushSchedulePicker preview={preview} busy={false} serverError="" onFinalize={vi.fn()} onClose={vi.fn()} />)
    expect(screen.getByRole('dialog', { name: /Ambush · Week 6/ })).toBeInTheDocument()
    expect(screen.getAllByText('Whisperer').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Zombie').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Survivor').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Finalize schedule' })).toBeDisabled()
  })
  it('allows survivor vs survivor / any-vs-any and submits the full plan', () => {
    const onFinalize = vi.fn()
    render(<AmbushSchedulePicker preview={preview} busy={false} serverError="" onFinalize={onFinalize} onClose={vi.fn()} />)
    fireEvent.change(screen.getByRole('combobox', { name: 'Matchup 1 away' }), { target: { value: 'c' } })
    fireEvent.click(screen.getByRole('button', { name: 'Finalize schedule' }))
    expect(onFinalize).toHaveBeenCalledWith([{ homeRosterId: 'a', awayRosterId: 'c' }, { homeRosterId: 'b', awayRosterId: 'd' }])
  })
  it('shows inline errors for an incomplete pairing and blocks finalize', () => {
    render(<AmbushSchedulePicker preview={preview} busy={false} serverError="" onFinalize={vi.fn()} onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Matchup 1 home' }), { target: { value: 'a' } })
    expect(screen.getByRole('combobox', { name: 'Matchup 1 away' })).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent('Unpaired: Bravo, Charlie, Delta')
    expect(screen.getByRole('button', { name: 'Finalize schedule' })).toBeDisabled()
  })
  it('shows an empty state when there are no matchups', () => {
    render(<AmbushSchedulePicker preview={{ ...preview, matches: [] }} busy={false} serverError="" onFinalize={vi.fn()} onClose={vi.fn()} />)
    expect(screen.getByRole('status')).toHaveTextContent('No matchups to rewrite this week.')
  })
})
