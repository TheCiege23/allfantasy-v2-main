import { describe, expect, it } from 'vitest'
import { compareMockWithCompletedDraft } from '@/lib/mock-draft/weeklyBoardAccuracy'
import type { WeeklyMockBoard } from '@/lib/mock-draft/weeklyBoardTypes'

const board: WeeklyMockBoard = {
  savedAt: '2026-12-08T15:00:00Z', draftSessionId: 'draft', version: 'v1',
  season: 2026, mode: 'redraft', pool: 'vet', order: 'official', draftType: 'snake',
  rankingSource: 'stored_pool', rounds: 1, changeCount: null, seats: [{ slot: 1, label: 'Team' }],
  picks: [
    { overall: 1, round: 1, slot: 1, ownerSlot: 1, playerId: 'a', name: 'Player Alpha', position: 'WR', team: 'WAS', keeper: false },
    { overall: 2, round: 1, slot: 1, ownerSlot: 1, playerId: 'b', name: 'Player Beta', position: 'QB', team: 'WAS', keeper: false },
    { overall: 3, round: 1, slot: 1, ownerSlot: 1, playerId: 'c', name: 'Player Gamma', position: 'RB', team: 'WAS', keeper: false },
  ],
}
const actual = {
  id: 'draft', startedAt: new Date('2026-12-10T15:00:00Z'),
  picks: [
    { overall: 1, playerId: 'a', playerName: 'Player Alpha', position: 'WR', assetType: 'player' },
    { overall: 2, playerId: 'd', playerName: 'Player Delta', position: 'QB', assetType: 'player' },
    { overall: 3, playerId: 'other_namespace', playerName: 'Player Gamma', position: 'RB', assetType: 'player' },
    { overall: 4, playerId: null, playerName: 'Pick token', position: '', assetType: 'rookie_pick' },
  ],
}

describe('weekly mock accuracy from completed drafts', () => {
  it('reports exact matches, mismatches, and coverage without merging contradictory identities', () => {
    expect(compareMockWithCompletedDraft(board, actual)).toEqual({ matches: 1, compared: 2, actualPlayerPicks: 3 })
  })

  it('rejects a comparison to another draft or a board created after the real draft began', () => {
    expect(compareMockWithCompletedDraft(board, { ...actual, id: 'other-draft' })).toBeNull()
    expect(compareMockWithCompletedDraft({ ...board, savedAt: '2026-12-10T15:00:01Z' }, actual)).toBeNull()
  })
})
