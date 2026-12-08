import { describe, expect, it } from 'vitest'
import { prepareMockPickOwners } from '@/lib/mock-draft/mockPickOwnership'

describe('pick ownership in league mocks', () => {
  const draft = { teamCount: 4, rounds: 5, draftType: 'snake' }
  it('assigns the new manager to the original pick, honoring reverse rounds', () => {
    expect(prepareMockPickOwners([
      { round: 1, slot: 2, ownerSlot: 4 },
      { round: 2, slot: 4, ownerSlot: 3 },
    ], draft)).toEqual({ 2: 4, 5: 3 })
  })
  it('uses the latest transfer, supports reversals, and ignores invalid ownership', () => {
    expect(prepareMockPickOwners([
      { round: 3, slot: 1, ownerSlot: 4 },
      { round: 3, slot: 1, ownerSlot: 1 },
      { round: 3, slot: 2, ownerSlot: 4 },
      { round: 3, slot: 3, ownerSlot: 0 },
      { round: 6, slot: 4, ownerSlot: 3 },
    ], { ...draft, reversalRound: 3 })).toEqual({ 11: 4 })
  })
})
