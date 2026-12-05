/** Players screen "who goes?" (simplify plan, approved 2026-12-05): a full roster offers its weakest bench first. */
import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { benchPlayerIds, weakestBenchPlayers } from '@/lib/waiver-wire/weakestBench'
import { openBenchLabel } from '@/components/league/native/screens/NativeWaiversScreen'

vi.mock('@/lib/core-app/unsavedWork', () => ({ useHoldUnsavedWork: () => undefined }))
import WaiverClaimDrawer, { surname } from '@/components/waiver-wire/WaiverClaimDrawer'

const u = (id: string, name: string, projectedPoints: number | null) => ({ id, name, position: 'WR', team: 'CLE', projectedPoints })

describe('weakestBenchPlayers', () => {
  it('reads lineup_sections.bench and orders by this week\'s projection, weakest first, three at most', () => {
    const data = { players: ['s1', 'b1', 'b2', 'b3', 'b4'], lineup_sections: { starters: [{ id: 's1' }], bench: [{ id: 'b1' }, { id: 'b2' }, { id: 'b3' }, { id: 'b4' }] } }
    const unified = [u('s1', 'Starter', 1), u('b1', 'Cade Otton', 6), u('b2', 'Elijah Moore', 4.1), u('b3', 'Zamir White', 5.6), u('b4', 'Good Bench', 12)]
    expect(weakestBenchPlayers(data, unified).map((p) => p.name)).toEqual(['Elijah Moore', 'Zamir White', 'Cade Otton'])
  })

  it('without sections: players less starters, IR and taxi; no projection counts as zero', () => {
    const data = { players: ['s1', 'b1', 'b2', 'ir1'], starters: ['s1'], ir: ['ir1'] }
    expect(benchPlayerIds(data)).toEqual(['b1', 'b2'])
    expect(weakestBenchPlayers(data, [u('b1', 'Has Proj', 3), u('b2', 'No Proj', null)]).map((p) => p.name)).toEqual(['No Proj', 'Has Proj'])
  })

  it('a roster that says nothing about starters, or players without a name, suggests nobody', () => {
    expect(weakestBenchPlayers(['a', 'b'], [u('a', 'A', 1)])).toEqual([])
    expect(weakestBenchPlayers({ players: ['a'], starters: [] }, [])).toEqual([])
  })
})

describe('openBenchLabel and surname', () => {
  it('counts open spots, says when the roster is full, and stays quiet when it cannot know', () => {
    expect(openBenchLabel(15, 14)).toBe('1 open bench spot')
    expect(openBenchLabel(15, 12)).toBe('3 open bench spots')
    expect(openBenchLabel(15, 15)).toBe('Roster full')
    expect(openBenchLabel(null, 10)).toBeNull()
    expect(openBenchLabel(15, 0)).toBeNull()
  })
  it('a button-sized name', () => {
    expect(surname('Kenneth Walker III')).toBe('Walker')
    expect(surname('Jaxon Smith-Njigba')).toBe('Smith-Njigba')
    expect(surname('Odell Beckham Jr.')).toBe('Beckham')
  })
})

describe('WaiverClaimDrawer on a full roster', () => {
  const props = {
    open: true,
    onClose: () => undefined,
    player: { id: 'add', name: 'Jaxon Smith-Njigba', position: 'WR', team: 'SEA' },
    faabMode: false,
    faabRemaining: null,
    hasOpenRosterSpot: false,
    immediate: true,
    rosterPlayerIds: ['b1', 'b2', 'b3', 'x'],
    rosterPlayers: [{ id: 'b1', name: 'Elijah Moore' }, { id: 'b2', name: 'Zamir White' }, { id: 'b3', name: 'Cade Otton' }, { id: 'x', name: 'Star Starter' }],
    suggestedDrops: [
      { id: 'b1', name: 'Elijah Moore', position: 'WR', team: 'CLE', projectedPoints: 4.1 },
      { id: 'b2', name: 'Zamir White', position: 'RB', team: 'LV', projectedPoints: 5.6 },
      { id: 'b3', name: 'Cade Otton', position: 'TE', team: 'TB', projectedPoints: 6 },
    ],
  }

  it('offers the three weakest first, picks the weakest, and the button names the swap', () => {
    const onSubmit = vi.fn()
    render(<WaiverClaimDrawer {...props} onSubmit={onSubmit} />)
    expect(screen.getByTestId('waiver-drop-suggestions').textContent).toContain('Your three weakest bench players this week')
    expect(screen.getByTestId('waiver-drop-pick-b1').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('waiver-claim-submit').textContent).toBe('Add Smith-Njigba, drop Moore')
    fireEvent.click(screen.getByTestId('waiver-drop-pick-b2'))
    expect(screen.getByTestId('waiver-claim-submit').textContent).toBe('Add Smith-Njigba, drop White')
    fireEvent.click(screen.getByTestId('waiver-claim-submit'))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ dropPlayerId: 'b2' }))
  })

  it('anyone else on the roster is one tap further, behind its own door', () => {
    render(<WaiverClaimDrawer {...props} onSubmit={() => undefined} />)
    const door = screen.getByText('Someone else from your roster').closest('details') as HTMLDetailsElement
    expect(door.open).toBe(false)
    expect(door.contains(screen.getByTestId('waiver-drop-player-selector'))).toBe(true)
  })

  it('with an open spot, or a drop handed in from the player card, no suggestions', () => {
    const { unmount } = render(<WaiverClaimDrawer {...props} hasOpenRosterSpot onSubmit={() => undefined} />)
    expect(screen.queryByTestId('waiver-drop-suggestions')).toBeNull()
    unmount()
    render(<WaiverClaimDrawer {...props} initialDropId="x" onSubmit={() => undefined} />)
    expect(screen.queryByTestId('waiver-drop-suggestions')).toBeNull()
    expect((screen.getByTestId('waiver-drop-player-selector') as HTMLSelectElement).value).toBe('x')
  })
})
