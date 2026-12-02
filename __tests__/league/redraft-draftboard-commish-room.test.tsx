/**
 * NFL snake pass (2026-11-29): the Draft home card gave a commissioner "Set time" INSTEAD of the draft-room button, so
 * the commissioner had no way into the room from it, and its note pointed at an "Enter Draft Room" button that does
 * not exist. Now a commissioner gets both, and the note names the button there is.
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { RedraftDraftBoard } from '@/components/league/native/redraft/RedraftDraftBoard'

afterEach(cleanup)

type Props = React.ComponentProps<typeof RedraftDraftBoard>
function props(over: Partial<Props>): Props {
  return {
    phase: 'pre', sportLabel: 'NFL', scoringLabel: 'Half PPR', timer: 'dash', hasDraftTime: false, sleeperDraftId: null,
    filled: 12, cap: 12, isFull: true, draftTypeLabel: 'Snake Draft', draftDateLabel: 'Tue, Dec 1', pickTimerLabel: '120 Secs',
    onMock: vi.fn(), onDraftRoom: vi.fn(), onSettings: vi.fn(),
    canEnterDraftRoom: true, canSetDraftTime: false,
    ...over,
  } as unknown as Props
}

describe('Draft home card buttons', () => {
  it('the commissioner gets Set time AND Draft room', () => {
    const p = props({ canSetDraftTime: true })
    render(<RedraftDraftBoard {...p} />)
    fireEvent.click(screen.getByTestId('league-draftboard-set-time'))
    fireEvent.click(screen.getByTestId('league-draftboard-enter-room'))
    expect(p.onSettings).toHaveBeenCalled()
    expect(p.onDraftRoom).toHaveBeenCalled()
    expect(screen.getByTestId('league-draftboard-enter-room').textContent).toBe('Draft room')
  })
  it('a manager gets Draft room only, and the note names it', () => {
    render(<RedraftDraftBoard {...props({})} />)
    expect(screen.queryByTestId('league-draftboard-set-time')).toBeNull()
    expect(screen.getByTestId('league-draftboard-enter-room-help').textContent).toBe('The live draft room opens when you tap Draft room.')
  })
  it('before the draft is set up the button is disabled and the note says when it opens', () => {
    render(<RedraftDraftBoard {...props({ canEnterDraftRoom: false })} />)
    expect((screen.getByTestId('league-draftboard-enter-room') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByTestId('league-draftboard-enter-room-help').textContent).toBe('The draft room opens once the draft is set up.')
  })
})
