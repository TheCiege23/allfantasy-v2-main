import { describe, expect, it } from 'vitest'
import { compareWeeklyMockPicks, simulateWeeklyMock } from '@/lib/mock-draft/simulateWeeklyMock'

const players = Array.from({ length: 20 }, (_, i) => ({
  id: String(i + 1), name: 'Player ' + (i + 1), team: 'WAS', position: i < 5 ? 'RB' : 'WR',
  adp: i + 1, projectedPts: 0, ownership: 80, isRookie: true,
}))
const managers = Array.from({ length: 4 }, (_, i) => ({
  slot: i + 1, managerId: 'manager' + i, rosterId: i + 1, managerName: 'Team ' + (i + 1), isOrphan: false,
}))
const base = {
  seed: 'league:2027:keeper', mode: 'keeper', official: true,
  settings: { sport: 'NFL', teamCount: 4, rounds: 3, draftType: 'snake', reversalRound: 3, rosterSlots: ['RB', 'WR'] },
  players, managers, reservations: [], transfers: [], profiles: {}, news: [],
} satisfies Parameters<typeof simulateWeeklyMock>[0]

describe('saved weekly simulations', () => {
  it('fills a full 3RR board, holds a keeper for its exact cost and sends a traded pick to its current owner', () => {
    const board = simulateWeeklyMock({
      ...base,
      reservations: [{ round: 2, slot: 4, teamSlot: 2, playerId: '1', playerName: 'Player 1', position: 'RB', team: 'WAS' }],
      transfers: [{ round: 1, slot: 1, ownerSlot: 4 }],
    })
    expect(board?.picks).toHaveLength(12)
    expect(board?.picks[0]).toMatchObject({ slot: 1, ownerSlot: 4, keeper: false })
    expect(board?.picks[4]).toMatchObject({ slot: 4, ownerSlot: 2, playerId: '1', keeper: true })
    expect(board?.picks[8]).toMatchObject({ slot: 4, ownerSlot: 4 })
    expect(new Set(board?.picks.map((pick) => pick.playerId)).size).toBe(12)
  })

  it('keeps the same projected order across weeks and highlights a changed pick', () => {
    const first = simulateWeeklyMock({ ...base, official: false })!
    const repeat = simulateWeeklyMock({ ...base, official: false })!
    expect(first).toEqual(repeat)
    const updated = simulateWeeklyMock({
      ...base, official: false, news: [{ playerId: '1', playerName: 'Player 1', team: 'WAS', adjustment: -6 }],
    })!
    expect(updated.seats).toEqual(first.seats)
    expect(compareWeeklyMockPicks(first.picks, updated.picks)).toContain(1)
  })

  it('does not invent picks when rankings or occupied seats are insufficient', () => {
    expect(simulateWeeklyMock({ ...base, players: players.slice(0, 11) })).toBeNull()
    expect(simulateWeeklyMock({ ...base, managers: managers.slice(0, 3) })).toBeNull()
  })
})
