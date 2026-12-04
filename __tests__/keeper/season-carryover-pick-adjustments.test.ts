import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * 🛑 `KeeperPickAdjustment` HAD ZERO WRITERS.
 *
 * `getKeeperDraftOrder` (lib/keeper/draftIntegration.ts) already reads this
 * table and groups adjustments by forfeited round — real, working consumer
 * code. But nothing ever created a row, so a dynasty league's rookie-draft
 * pick-forfeiture count always read zero regardless of keeper cost rules,
 * and `CarryoverResult.byTeam[].forfeited` was declared in the type but
 * never populated.
 *
 * These tests pin: a round-cost keeper forfeits that round (writes the
 * adjustment, appears in `forfeited`); an auction-cost keeper (no
 * `costRound`) forfeits nothing, since it pays auction dollars instead.
 */

const {
  findManyRedraftRoster,
  findManyKeeperRecord,
  createRedraftRosterPlayer,
  createKeeperPickAdjustment,
  createKeeperAuditLog,
  findManyRosterPlayer,
  findManyAdjustment,
  findFirstAuditLog,
} = vi.hoisted(() => ({
  findManyRosterPlayer: vi.fn(),
  findManyAdjustment: vi.fn(),
  findFirstAuditLog: vi.fn(),
  findManyRedraftRoster: vi.fn(),
  findManyKeeperRecord: vi.fn(),
  createRedraftRosterPlayer: vi.fn(),
  createKeeperPickAdjustment: vi.fn(),
  createKeeperAuditLog: vi.fn(),
}))

// The carryover is now ONE transaction under the keeper window's lock, and idempotent: it reads what is
// already written before it creates anything (lib/keeper/carryoverEngine.ts).
vi.mock('@/lib/prisma', () => {
  const db = {
    $executeRaw: vi.fn(async () => 1),
    redraftRoster: { findMany: findManyRedraftRoster },
    keeperRecord: { findMany: findManyKeeperRecord },
    redraftRosterPlayer: { create: createRedraftRosterPlayer, findMany: findManyRosterPlayer },
    keeperPickAdjustment: { create: createKeeperPickAdjustment, findMany: findManyAdjustment },
    keeperAuditLog: { create: createKeeperAuditLog, findFirst: findFirstAuditLog },
  }
  return { prisma: { ...db, $transaction: vi.fn(async (action: (tx: typeof db) => Promise<unknown>) => action(db)) } }
})

import { executeSeasonCarryover } from '@/lib/keeper/carryoverEngine'

beforeEach(() => {
  vi.clearAllMocks()
  findManyRedraftRoster.mockResolvedValue([{ id: 'roster-1', teamName: 'Team A' }])
  findManyRosterPlayer.mockResolvedValue([])
  findManyAdjustment.mockResolvedValue([])
  findFirstAuditLog.mockResolvedValue(null)
})

describe('executeSeasonCarryover — KeeperPickAdjustment writes', () => {
  it('writes a pick adjustment and reports the forfeit for a round-cost keeper', async () => {
    findManyKeeperRecord.mockResolvedValue([
      {
        id: 'keeper-1',
        rosterId: 'roster-1',
        playerId: 'p1',
        playerName: 'Star Player',
        position: 'WR',
        team: 'KC',
        sport: 'NFL',
        acquisitionType: 'drafted',
        costRound: 3,
      },
    ])

    const result = await executeSeasonCarryover('league-1', 'season-1', 'season-2')

    expect(createKeeperPickAdjustment).toHaveBeenCalledWith({
      data: {
        leagueId: 'league-1',
        seasonId: 'season-2',
        rosterId: 'roster-1',
        keeperRecordId: 'keeper-1',
        pickRoundForfeited: 3,
        reason: 'Keeper: Star Player',
      },
    })
    expect(result.byTeam[0]!.forfeited).toEqual(['Star Player'])
    expect(result.totalKept).toBe(1)
  })

  it('does not forfeit a pick for an auction-cost keeper (no costRound)', async () => {
    findManyKeeperRecord.mockResolvedValue([
      {
        id: 'keeper-2',
        rosterId: 'roster-1',
        playerId: 'p2',
        playerName: 'Auction Keep',
        position: 'RB',
        team: 'SF',
        sport: 'NFL',
        acquisitionType: 'auction',
        costRound: null,
        costAuctionValue: 42,
      },
    ])

    const result = await executeSeasonCarryover('league-1', 'season-1', 'season-2')

    expect(createKeeperPickAdjustment).not.toHaveBeenCalled()
    expect(result.byTeam[0]!.forfeited).toEqual([])
    expect(result.byTeam[0]!.keptPlayers).toEqual(['Auction Keep'])
  })

  it('🛑 a re-run after a partial failure only fills what is missing, and never writes a row twice', async () => {
    findManyKeeperRecord.mockResolvedValue([
      { id: 'keeper-1', rosterId: 'roster-1', playerId: 'p1', playerName: 'Star Player', position: 'WR', team: 'KC', sport: 'NFL', acquisitionType: 'drafted', costRound: 3 },
      { id: 'keeper-2', rosterId: 'roster-1', playerId: 'p2', playerName: 'Second Guy', position: 'RB', team: 'SF', sport: 'NFL', acquisitionType: 'drafted', costRound: 7 },
    ])
    // The first run wrote keeper-1's roster row and pick, then died.
    findManyRosterPlayer.mockResolvedValue([{ rosterId: 'roster-1', playerId: 'p1' }])
    findManyAdjustment.mockResolvedValue([{ keeperRecordId: 'keeper-1' }])

    const result = await executeSeasonCarryover('league-1', 'season-1', 'season-2')

    expect(createRedraftRosterPlayer).toHaveBeenCalledTimes(1)
    expect(createRedraftRosterPlayer.mock.calls[0][0].data).toMatchObject({ playerId: 'p2', isKept: true })
    expect(createKeeperPickAdjustment).toHaveBeenCalledTimes(1)
    expect(createKeeperPickAdjustment.mock.calls[0][0].data).toMatchObject({ keeperRecordId: 'keeper-2', pickRoundForfeited: 7 })
    expect(createKeeperAuditLog).toHaveBeenCalledTimes(1)
    expect(result.totalKept).toBe(2)

    // Everything is there now: a third run writes nothing at all.
    vi.clearAllMocks()
    findManyRedraftRoster.mockResolvedValue([{ id: 'roster-1', teamName: 'Team A' }])
    findManyRosterPlayer.mockResolvedValue([{ rosterId: 'roster-1', playerId: 'p1' }, { rosterId: 'roster-1', playerId: 'p2' }])
    findManyAdjustment.mockResolvedValue([{ keeperRecordId: 'keeper-1' }, { keeperRecordId: 'keeper-2' }])
    findFirstAuditLog.mockResolvedValue({ id: 'done' })
    await executeSeasonCarryover('league-1', 'season-1', 'season-2')
    expect(createRedraftRosterPlayer).not.toHaveBeenCalled()
    expect(createKeeperPickAdjustment).not.toHaveBeenCalled()
    expect(createKeeperAuditLog).not.toHaveBeenCalled()
  })
})
