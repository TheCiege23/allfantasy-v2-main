import { describe, expect, it } from 'vitest'
import {
  draftOrderCanChange, isSameSetOfTeams, manualOrderChatMessage, moveTeam, readSeats, seatTeamsByHand,
} from '@/lib/draft-order/manualDraftOrder'
import { NOT_STARTED_DRAFT_STATUSES } from '@/lib/league/league-settings-draft-sync'

const seat = (slot: number, rosterId: string) => ({ slot, rosterId, displayName: `Name ${rosterId}` })
const team = (rosterId: string) => ({ rosterId, displayName: `Team ${rosterId}` })

describe('when the order may change', () => {
  it('only before the draft starts, by the same list the server uses', () => {
    for (const status of NOT_STARTED_DRAFT_STATUSES) expect(draftOrderCanChange(status)).toBe(true)
    for (const status of ['in_progress', 'paused', 'completed']) {
      expect(NOT_STARTED_DRAFT_STATUSES.has(status)).toBe(false)
      expect(draftOrderCanChange(status)).toBe(false)
    }
    // No draft board built yet.
    expect(draftOrderCanChange(null)).toBe(true)
  })
})

describe('moveTeam', () => {
  it('moves one team and shifts the ones between', () => {
    expect(moveTeam(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c'])
    expect(moveTeam(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd'])
  })
  it('a move off either end changes nothing, and the list given is never edited', () => {
    const list = ['a', 'b']
    for (const [from, to] of [[0, -1], [1, 2], [5, 0], [0, 0]]) expect(moveTeam(list, from!, to!)).toEqual(['a', 'b'])
    moveTeam(list, 0, 1)
    expect(list).toEqual(['a', 'b'])
  })
})

describe('isSameSetOfTeams', () => {
  it('wants every team exactly once', () => {
    expect(isSameSetOfTeams(['b', 'a'], ['a', 'b'])).toBe(true)
    expect(isSameSetOfTeams(['a'], ['a', 'b'])).toBe(false)
    expect(isSameSetOfTeams(['a', 'a'], ['a', 'b'])).toBe(false)
    expect(isSameSetOfTeams(['a', 'c'], ['a', 'b'])).toBe(false)
    expect(isSameSetOfTeams(['a', 'b', 'c'], ['a', 'b'])).toBe(false)
  })
})

describe('seatTeamsByHand', () => {
  it('puts the teams in the new order; each keeps the name the board had for it', () => {
    const seats = seatTeamsByHand([seat(1, 'r1'), seat(2, 'r2'), seat(3, 'r3')], 3, [team('r3'), team('r1'), team('r2')])
    expect(seats).toEqual([
      { slot: 1, rosterId: 'r3', displayName: 'Name r3' },
      { slot: 2, rosterId: 'r1', displayName: 'Name r1' },
      { slot: 3, rosterId: 'r2', displayName: 'Name r2' },
    ])
  })

  it('🛑 an open seat and a removed team’s seat keep their place, so a pick traded from it is not lost', () => {
    const board = [seat(1, 'r1'), seat(2, 'gone-team'), seat(3, 'r2'), seat(4, 'placeholder-4')]
    expect(seatTeamsByHand(board, 4, [team('r2'), team('r1')])!.map((s) => s.rosterId)).toEqual(['r2', 'gone-team', 'r1', 'placeholder-4'])
  })

  it('builds the board when there is none, or when it is not one seat per place', () => {
    const built = ['r2', 'r1', 'placeholder-3']
    for (const board of [null, [], [seat(1, 'r1')], [seat(1, 'r1'), seat(1, 'r2'), seat(3, 'x')], [seat(1, 'r1'), seat(2, 'r1'), seat(3, 'r2')]]) {
      const seats = seatTeamsByHand(board, 3, [team('r2'), team('r1')])!
      expect(seats.map((s) => s.rosterId)).toEqual(built)
      expect(seats.map((s) => s.slot)).toEqual([1, 2, 3])
    }
  })

  it('a team the board does not have yet: the board is built again with everyone in it', () => {
    expect(seatTeamsByHand([seat(1, 'r1'), seat(2, 'placeholder-2')], 2, [team('r2'), team('r1')])!.map((s) => s.rosterId)).toEqual(['r2', 'r1'])
  })

  it('more teams than places is refused, never cut short', () => {
    expect(seatTeamsByHand([], 1, [team('r1'), team('r2')])).toBeNull()
  })

  it('reads stored seats in slot order and drops broken rows', () => {
    expect(readSeats([seat(2, 'b'), null, { slot: 'x' }, seat(1, 'a'), { slot: 3, rosterId: '' }]).map((s) => s.rosterId)).toEqual(['a', 'b'])
    expect(readSeats('nope')).toEqual([])
  })
})

it('the chat message numbers the teams as the board does and leaves open seats out', () => {
  expect(manualOrderChatMessage([seat(1, 'r2'), seat(2, 'placeholder-2'), seat(3, 'r1')], (id) => (id === 'r2' ? 'Bees' : null)))
    .toBe('📋 The commissioner set the draft order:\n1. Bees\n3. Name r1')
})
