/**
 * Auction keepers (audit, 2026-12-02): the saved auction cost was ignored. Every keeper was priced
 * from a constant $40 and every team started the auction with its full budget.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ league: vi.fn(), rosters: vi.fn(), picks: vi.fn(), keeps: vi.fn(), draft: vi.fn(), upsert: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findFirst: m.league },
    redraftRoster: { findMany: m.rosters },
    draftPick: { findMany: m.picks },
    keeperRecord: { findMany: m.keeps },
    draftSession: { findFirst: m.draft },
    keeperEligibility: { upsert: m.upsert },
  },
}))

import { applyKeeperBudgetDeductions, auctionKeeperCost, readAuctionKeepers } from '@/lib/keeper/auctionKeeperCost'
import { computeKeeperEligibility } from '@/lib/keeper/eligibilityEngine'

describe('what an auction keeper costs', () => {
  it('is what he was won for plus the league raise, not a flat $40', () => {
    expect(auctionKeeperCost({ wonFor: 50, pctIncrease: 0.2 })).toBe(60)
    expect(auctionKeeperCost({ wonFor: 3, pctIncrease: 0.2 })).toBe(4)
    expect(auctionKeeperCost({ wonFor: 25, pctIncrease: 0 })).toBe(25)
    // No raise stored: the league default, 20%.
    expect(auctionKeeperCost({ wonFor: 10 })).toBe(12)
  })

  it('a player kept before is raised from what he cost last season', () => {
    expect(auctionKeeperCost({ wonFor: 50, lastKeeperCost: 60, pctIncrease: 0.2 })).toBe(72)
  })

  it('a pickup nobody bid on is priced from the $1 minimum', () => {
    expect(auctionKeeperCost({ wonFor: null, pctIncrease: 0.2 })).toBe(1)
    expect(auctionKeeperCost({ wonFor: 0, pctIncrease: 1 })).toBe(2)
  })
})

describe('the auction budget each team starts with', () => {
  const budgets = { A: 200, B: 200, C: 200 }

  it('is the budget minus that team’s locked keepers; a team with none keeps all of it', () => {
    expect(applyKeeperBudgetDeductions(budgets, [
      { rosterId: 'A', cost: 60 },
      { rosterId: 'A', cost: 12 },
      { rosterId: 'B', cost: 1 },
    ])).toEqual({ A: 128, B: 199, C: 200 })
  })

  it('never goes below zero, ignores a team that is not in the auction, and leaves the input alone', () => {
    expect(applyKeeperBudgetDeductions(budgets, [{ rosterId: 'A', cost: 500 }, { rosterId: 'Z', cost: 40 }, { rosterId: 'B', cost: Number.NaN }])).toEqual({ A: 0, B: 200, C: 200 })
    expect(budgets).toEqual({ A: 200, B: 200, C: 200 })
  })

  it('reads the keepers the lock wrote on the draft, and nothing else', () => {
    expect(readAuctionKeepers({ maxKeepers: 2, auctionKeepers: [{ rosterId: 'A', playerId: 'p1', playerName: 'Ace', position: 'RB', team: 'KC', cost: 60 }, { nope: true }, null] })).toEqual([
      { rosterId: 'A', playerId: 'p1', playerName: 'Ace', position: 'RB', team: 'KC', cost: 60 },
    ])
    expect(readAuctionKeepers(null)).toEqual([])
    expect(readAuctionKeepers({ maxKeepers: 2 })).toEqual([])
  })
})

describe('eligibility prices an auction keeper from the league’s own auction', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    m.league.mockResolvedValue({ id: 'L', keeperCostSystem: 'auction_value', keeperAuctionPctIncrease: 0.1, keeperMaxYears: 3, keeperWaiverAllowed: true, settings: {} })
    m.rosters.mockResolvedValue([{ id: 'r1', players: [
      { playerId: 'star', playerName: 'Star', position: 'RB', acquisitionType: 'drafted', droppedAt: null },
      { playerId: 'cheap', playerName: 'Cheap', position: 'WR', acquisitionType: 'drafted', droppedAt: null },
      { playerId: 'kept', playerName: 'Kept', position: 'QB', acquisitionType: 'drafted', droppedAt: null },
      { playerId: 'pickup', playerName: 'Pickup', position: 'TE', acquisitionType: 'waiver', droppedAt: null },
    ] }])
    m.picks.mockResolvedValue([
      { playerId: 'star', playerName: 'Star', position: 'RB', round: 1, amount: 70 },
      { playerId: 'cheap', playerName: 'Cheap', position: 'WR', round: 9, amount: 2 },
      { playerId: 'kept', playerName: 'Kept', position: 'QB', round: 3, amount: 20 },
    ])
    m.keeps.mockResolvedValue([{ playerId: 'kept', playerName: 'Kept', position: 'QB', costRound: null, costAuctionValue: 30, seasonId: 's1' }])
    m.draft.mockResolvedValue({ rounds: 15 })
    m.upsert.mockImplementation(async ({ create }: { create: Record<string, unknown> }) => create)
  })

  it('a $70 player and a $2 player no longer cost the same', async () => {
    const rows = await computeKeeperEligibility('L', 's1')
    const price = Object.fromEntries(rows.map((r) => [r.playerId, r.projectedCostAuction]))
    expect(price).toEqual({ star: 77, cheap: 2, kept: 33, pickup: 1 })
    expect(rows.find((r) => r.playerId === 'star')).toMatchObject({ projectedCost: '$77', projectedCostRound: null })
  })
})
