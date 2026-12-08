import { describe, expect, it } from 'vitest'
import { sleeperKeeperReservations } from '@/lib/mock-draft/sleeperKeeperReservations'

const slots = new Map([[101, 1], [102, 2], [103, 3], [104, 4]])
const draft = { teamCount: 4, rounds: 12, draftType: 'snake', reversalRound: null } as const
const reserved = {
  is_keeper: true, player_id: '88', round: 2, draft_slot: 4, pick_no: 5, roster_id: 102,
  metadata: { first_name: 'Example', last_name: 'Player', position: 'WR', team: 'BUF' },
}

describe('Sleeper keeper reservations', () => {
  it('holds the exact snake pick and gives the player to the receiving team slot', () => {
    expect(sleeperKeeperReservations([reserved], slots, draft)).toEqual([
      { round: 2, slot: 4, teamSlot: 2, playerId: '88', playerName: 'Example Player', position: 'WR', team: 'BUF' },
    ])
  })

  it('ignores ordinary picks, wrong chronology, and unknown receiving teams, and deduplicates rows', () => {
    expect(sleeperKeeperReservations([
      { ...reserved, is_keeper: false }, { ...reserved, pick_no: 8 }, { ...reserved, roster_id: 99 }, reserved, reserved,
    ], slots, draft)).toHaveLength(1)
  })
})
