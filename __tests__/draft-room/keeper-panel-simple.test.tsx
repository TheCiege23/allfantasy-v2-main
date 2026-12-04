import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/app/draft-room/DraftPlayerFace', () => ({ DraftPlayerFace: () => <span data-testid="face" /> }))

import KeeperPanel from '@/components/app/draft-room/KeeperPanel'

/**
 * The draft room's Keepers panel (audit, 2026-12-02) asked for a free-text name / position / team, a
 * round and a "Position caps JSON" box, and carried a deadline of its own beside the league's keeper
 * deadline. It now shows who is kept, by which team, for which round. The commissioner has one action.
 */
const slotOrder = [{ slot: 1, rosterId: 'A', displayName: 'Alpha' }, { slot: 2, rosterId: 'B', displayName: 'Bravo' }]
const body = {
  config: { maxKeepers: 2, deadline: '2026-08-01T00:00:00.000Z', maxKeepersPerPosition: { QB: 1 } },
  sessionStatus: 'pre_draft',
  selections: [
    { rosterId: 'B', roundCost: 3, playerName: 'Bo Later', position: 'WR', team: 'SF', playerId: 'p2' },
    { rosterId: 'A', roundCost: 7, playerName: 'Ace Seven', position: 'RB', team: 'KC', playerId: 'p1' },
    { rosterId: 'A', roundCost: 2, playerName: 'Ace Two', position: 'QB', team: 'BUF', playerId: 'p3', placementNote: 'Round 2 (moved from Round 3: two keepers cost Round 3)' },
  ],
  currentUserRosterId: 'B',
}
const fetchMock = vi.fn()

beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith('/auto-place') && init?.method === 'POST') return { ok: true, status: 200, json: async () => ({ ok: true, summary: { placed: 3, moved: 1, flagged: [] } }) }
    return { ok: true, status: 200, json: async () => body }
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

const mount = (isCommissioner: boolean) =>
  render(<KeeperPanel leagueId="L" isCommissioner={isCommissioner} slotOrder={slotOrder} currentUserRosterId="B" rounds={15} />)

describe('the draft room Keepers panel', () => {
  it('a manager sees each team’s keepers with the round, their own team first, and nothing to fill in', async () => {
    mount(false)
    await screen.findByTestId('draft-keeper-summary')
    expect(screen.getByTestId('draft-keeper-summary').textContent).toBe('3 kept players. Each one already used the pick shown.')
    const teams = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)
    expect(teams).toEqual(['Bravo · You', 'Alpha'])
    const alpha = within(screen.getByTestId('draft-keeper-team-A')).getAllByTestId('draft-keeper-row').map((r) => r.textContent)
    expect(alpha).toEqual(['Ace TwoQB · BUFRound 2', 'Ace SevenRB · KCRound 7'])
    // No inputs, no JSON box, no second deadline, no commissioner button.
    expect(document.querySelectorAll('input, select, textarea')).toHaveLength(0)
    expect(screen.queryByText(/JSON/i)).toBeNull()
    expect(screen.queryByText(/Deadline/i)).toBeNull()
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })

  it('the commissioner has exactly one action, and it places the keepers', async () => {
    mount(true)
    const button = await screen.findByTestId('draft-keeper-auto-place-button')
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(button.textContent).toBe('Place keepers on the board')
    expect(document.querySelectorAll('input, select, textarea')).toHaveLength(0)
    fireEvent.click(button)
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('3 keepers on the board.'))
    expect(fetchMock).toHaveBeenCalledWith('/api/leagues/L/draft/keepers/auto-place', { method: 'POST' })
  })

  it('an auction keeper shows his price; an empty board says when keepers arrive', async () => {
    fetchMock.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ config: { maxKeepers: 2, auctionKeepers: [{ rosterId: 'A', playerId: 'p1', playerName: 'Ace', position: 'RB', team: 'KC', cost: 60 }] }, sessionStatus: 'pre_draft', selections: [] }) }))
    const first = mount(false)
    expect((await screen.findByTestId('draft-keeper-row')).textContent).toBe('AceRB · KC$60')
    first.unmount()
    fetchMock.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ config: { maxKeepers: 2 }, sessionStatus: 'pre_draft', selections: [] }) }))
    mount(false)
    expect((await screen.findByTestId('draft-keeper-summary')).textContent).toBe('No keepers on the board yet. They appear here when keepers lock.')
  })
})
