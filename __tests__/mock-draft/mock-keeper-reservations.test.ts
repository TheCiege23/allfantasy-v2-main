import { describe, expect, it } from 'vitest'
import { prepareMockKeepers } from '@/lib/mock-draft/keeperReservations'

const player = { id: 'pool-9', name: 'José Ramírez', position: '3B' }
const sibling = { id: 'pool-10', name: 'José Ramírez', position: 'C' }
const reserved = { round: 2, slot: 1, teamSlot: 3, playerName: 'Jose Ramirez', position: '3B', team: 'CLE', playerId: 'external-1' }
const draft = { rounds: 3, teamCount: 4, draftType: 'snake' }

describe('reserved keeper players in a mock', () => {
  it('removes the keeper from the pool before the turn and keeps traded ownership', () => {
    const result = prepareMockKeepers([reserved], [player, sibling], draft)
    expect(result?.available).toEqual([sibling])
    expect(result?.byOverall.get(8)).toMatchObject({ slot: 1, teamSlot: 3, resolvedPlayerId: player.id })
  })

  it('uses reversal, rejects conflicting locks and reserves players missing from the ADP pool', () => {
    const lock = { ...reserved, round: 3 }
    expect(prepareMockKeepers([lock], [], { ...draft, reversalRound: 3 })?.byOverall.get(12)).toMatchObject({
      resolvedPlayerId: 'external-1', poolPlayer: null,
    })
    expect(prepareMockKeepers([reserved, reserved], [player], draft)).toBeNull()
    expect(prepareMockKeepers([lock], [player], { ...draft, rounds: 2 })).toBeNull()
  })

  it('requires a reliable player identity before filtering a pair with matching names', () => {
    const duplicate = { ...player, id: 'pool-11' }
    expect(prepareMockKeepers([reserved], [player, duplicate], draft)).toBeNull()
    expect(prepareMockKeepers([{ ...reserved, playerId: player.id }], [player, duplicate], draft)?.available).toEqual([duplicate])
  })
})
