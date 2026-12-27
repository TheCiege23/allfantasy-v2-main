import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { CommissionerControlCenterModal } from '@/components/app/draft-room/CommissionerControlCenterModal'

function renderModal(timerSeconds: number | null = 90) {
  const onAction = vi.fn().mockResolvedValue({ ok: true })
  const onSettingsPatch = vi.fn().mockResolvedValue(undefined)
  const onClose = vi.fn()
  const onResync = vi.fn()
  render(
    <CommissionerControlCenterModal
      leagueId="league-1"
      draftStatus="paused"
      draftType="snake"
      draftUISettings={{ timerMode: 'per_pick' } as any}
      timerSeconds={timerSeconds}
      onClose={onClose}
      onAction={onAction}
      onSettingsPatch={onSettingsPatch}
      onResync={onResync}
    />,
  )
  return { onAction, onSettingsPatch }
}

describe('CommissionerControlCenterModal — timer UI (Slice B.1)', () => {
  it('renders the new timer-preset section (visible B.1 marker) inside the same modal that owns "Skip pick is disabled by league rules."', () => {
    renderModal(90)
    expect(screen.getByTestId('timer-preset-select-active')).toBeTruthy()
    expect(screen.getByText(/Skip pick is/i)).toBeTruthy()
  })

  it('does not render the legacy number input for timer', () => {
    renderModal(90)
    const timerSelect = screen.getByTestId('draft-commissioner-timer-preset')
    expect(timerSelect.tagName).toBe('SELECT')
    expect((timerSelect as HTMLSelectElement).type).not.toBe('number')
    // No <input type="number"> survived in this section.
    const section = screen.getByTestId('timer-preset-select-active')
    const numberInputs = section.querySelectorAll('input[type="number"]')
    // Only the optional custom-amount input may be a number input, and only when 'Set amount' is selected.
    expect(numberInputs.length).toBe(0)
  })

  it('exposes 10 seconds, Off, and Set amount options', () => {
    renderModal(90)
    const select = screen.getByTestId('draft-commissioner-timer-preset') as HTMLSelectElement
    const labels = Array.from(select.options).map((o) => o.textContent)
    expect(labels).toContain('10 seconds')
    expect(labels).toContain('Off')
    expect(labels).toContain('Set amount')
  })

  it('shows custom amount + unit inputs when Set amount is selected, allowing custom 15 seconds', async () => {
    const { onAction } = renderModal(90)
    const select = screen.getByTestId('draft-commissioner-timer-preset') as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'custom' } })

    const amount = screen.getByTestId('draft-commissioner-timer-custom-amount') as HTMLInputElement
    const unit = screen.getByTestId('draft-commissioner-timer-custom-unit') as HTMLSelectElement
    expect(amount).toBeTruthy()
    expect(unit).toBeTruthy()

    fireEvent.change(unit, { target: { value: 'seconds' } })
    fireEvent.change(amount, { target: { value: '15' } })
    fireEvent.blur(amount)

    fireEvent.click(screen.getByTestId('draft-commissioner-set-timer'))
    expect(onAction).toHaveBeenCalledWith('set_timer_seconds', { seconds: 15, resetCurrentTimer: true })
  })

  it('Off resolves to 0 seconds when committed', async () => {
    const { onAction } = renderModal(90)
    const select = screen.getByTestId('draft-commissioner-timer-preset') as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'off' } })
    fireEvent.click(screen.getByTestId('draft-commissioner-set-timer'))
    expect(onAction).toHaveBeenCalledWith('set_timer_seconds', { seconds: 0, resetCurrentTimer: true })
  })

  it('clearing the custom-amount input leaves it blank (does not insert 0)', () => {
    renderModal(90)
    const select = screen.getByTestId('draft-commissioner-timer-preset') as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'custom' } })
    const amount = screen.getByTestId('draft-commissioner-timer-custom-amount') as HTMLInputElement
    fireEvent.change(amount, { target: { value: '15' } })
    fireEvent.change(amount, { target: { value: '1' } })
    fireEvent.change(amount, { target: { value: '' } })
    expect(amount.value).toBe('')
  })

  it('switching to Set amount starts blank in seconds (no fight with default)', () => {
    renderModal(90)
    const select = screen.getByTestId('draft-commissioner-timer-preset') as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'custom' } })
    const amount = screen.getByTestId('draft-commissioner-timer-custom-amount') as HTMLInputElement
    const unit = screen.getByTestId('draft-commissioner-timer-custom-unit') as HTMLSelectElement
    expect(amount.value).toBe('')
    expect(unit.value).toBe('seconds')
  })

  /*
   * The undo prompt asks for a REASON (stored in the commissioner-only audit log; the controls route
   * refuses an undo without one) and has no reset-timer choice — the route takes no such option.
   * These two cases first described an earlier reset/keep prompt that never shipped.
   */
  it('Undo last pick opens a prompt that needs a reason before it can confirm', () => {
    const { onAction } = renderModal(15)
    fireEvent.click(screen.getByTestId('draft-commissioner-undo'))
    expect(screen.getByTestId('draft-commissioner-undo-prompt')).toBeTruthy()
    expect((screen.getByTestId('draft-commissioner-undo-confirm') as HTMLButtonElement).disabled).toBe(true)
    expect(onAction).not.toHaveBeenCalled()
  })

  it('Undo last pick sends the trimmed reason', () => {
    const { onAction } = renderModal(15)
    fireEvent.click(screen.getByTestId('draft-commissioner-undo'))
    fireEvent.change(screen.getByTestId('draft-commissioner-undo-reason'), { target: { value: '  wrong player picked  ' } })
    fireEvent.click(screen.getByTestId('draft-commissioner-undo-confirm'))
    expect(onAction).toHaveBeenCalledWith('undo_pick', { reason: 'wrong player picked' })
  })

  it('Undo prompt cancel does not call onAction', () => {
    const { onAction } = renderModal(15)
    fireEvent.click(screen.getByTestId('draft-commissioner-undo'))
    fireEvent.click(screen.getByTestId('draft-commissioner-undo-cancel'))
    expect(onAction).not.toHaveBeenCalled()
  })

  it('preset 10s resolves to 10', async () => {
    const { onAction } = renderModal(90)
    const select = screen.getByTestId('draft-commissioner-timer-preset') as HTMLSelectElement
    fireEvent.change(select, { target: { value: '10s' } })
    fireEvent.click(screen.getByTestId('draft-commissioner-set-timer'))
    expect(onAction).toHaveBeenCalledWith('set_timer_seconds', { seconds: 10, resetCurrentTimer: true })
  })
})

/** 2026-12-27: the note said Soft pause stops the clock "overnight". It never stopped it at all; it does now. */
describe('CommissionerControlCenterModal — what the timer modes say', () => {
  const open = (draftType: string, timerMode = 'per_pick') => {
    const onSettingsPatch = vi.fn().mockResolvedValue(undefined)
    render(
      <CommissionerControlCenterModal
        leagueId="league-1"
        draftStatus="in_progress"
        draftType={draftType as any}
        draftUISettings={{ timerMode } as any}
        timerSeconds={90}
        onClose={vi.fn()}
        onAction={vi.fn().mockResolvedValue({ ok: true })}
        onSettingsPatch={onSettingsPatch}
        onResync={vi.fn()}
      />,
    )
    const select = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'per_pick'))!
    return { select, onSettingsPatch, options: [...select.options].map((o) => o.textContent) }
  }

  it('a snake draft offers Soft pause and says what it does', () => {
    expect(open('snake').options).toEqual(['Per pick', 'Soft pause', 'Overnight pause', 'No timer'])
    expect(screen.getByText(/Soft pause: the clock stops now\. Managers can still pick, and nobody is auto-picked\./)).toBeTruthy()
  })

  it('an auction, which runs on bid clocks, does not offer it or describe it', () => {
    expect(open('auction').options).toEqual(['Per pick', 'Overnight pause', 'No timer'])
    expect(screen.queryByText(/Soft pause/)).toBeNull()
  })
})
