import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * A chopped Guilly team cannot EDIT a waiver claim (2026-12-15). `createClaim` already refused a chopped
 * roster, but `updateClaim` did not, so a team could rewrite a claim it filed before the chop — a new
 * player, a higher bid. Cancelling stays allowed: withdrawing a claim is always safe.
 */

const h = vi.hoisted(() => ({
  findFirst: vi.fn(),
  updateMany: vi.fn(),
  findUnique: vi.fn(),
  rosterFindFirst: vi.fn(),
  chopped: vi.fn(),
  eligibility: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    waiverClaim: { findFirst: h.findFirst, updateMany: h.updateMany, findUnique: h.findUnique },
    roster: { findFirst: h.rosterFindFirst },
  },
}))
vi.mock('@/lib/ai-learning-system/recordEvent', () => ({ recordAfLearningEvent: vi.fn() }))
vi.mock('@/lib/guillotine/guillotineGuard', () => ({ isRosterChopped: h.chopped }))
vi.mock('@/lib/survivor/SurvivorRosterState', () => ({ isRosterCurrentlyEliminated: async () => false }))
vi.mock('@/lib/devy/waiver/DevyWaiverRules', () => ({ validateDevyWaiverClaim: async () => ({ allowed: true }) }))
vi.mock('@/lib/survivor/SurvivorEffectEngine', () => ({ isWaiverFrozenForRoster: async () => false }))
vi.mock('@/lib/waiver-wire/settings-service', () => ({ getEffectiveLeagueWaiverSettings: async () => ({}) }))
vi.mock('@/lib/waiver-wire/waiver-state-service', () => ({ getLeagueWaiverState: async () => null }))
vi.mock('@/lib/waiver-wire/transaction-eligibility', () => ({ assertWaiverClaimEligibility: h.eligibility }))
vi.mock('@/lib/waiver-wire/daily-schedule-gate', () => ({ loadDailyTransactionPolicy: async () => null }))
vi.mock('@/lib/waiver-wire/season-phase-gate', () => ({ loadWaiverPhasePolicy: async () => null }))

import { cancelClaim, createClaim, updateClaim } from '@/lib/waiver-wire/claim-service'

const pendingRow = { id: 'c1', leagueId: 'L', rosterId: 'R', addPlayerId: 'X', dropPlayerId: null, faabBid: 5, status: 'pending', metadata: null }

beforeEach(() => {
  vi.clearAllMocks()
  h.findFirst.mockResolvedValue(pendingRow)
  h.updateMany.mockResolvedValue({ count: 1 })
  h.findUnique.mockResolvedValue({ ...pendingRow, faabBid: 60 })
  h.rosterFindFirst.mockResolvedValue({ id: 'R', platformUserId: 'u1' })
  h.eligibility.mockResolvedValue(undefined)
  h.chopped.mockResolvedValue(true)
})

describe('a chopped team and its pending waiver claim', () => {
  it('cannot raise the bid or change the player: the edit is refused and nothing is written', async () => {
    await expect(updateClaim('c1', 'L', 'R', { faabBid: 60 })).rejects.toThrow('This team has been eliminated and cannot edit waiver claims')
    await expect(updateClaim('c1', 'L', 'R', { addPlayerId: 'Y' })).rejects.toThrow(/cannot edit waiver claims/)
    expect(h.chopped).toHaveBeenCalledWith('L', 'R')
    expect(h.updateMany).not.toHaveBeenCalled()
    // Refused before the eligibility rules are even consulted, like createClaim.
    expect(h.eligibility).not.toHaveBeenCalled()
  })

  it('is refused the same way createClaim refuses it', async () => {
    await expect(createClaim('L', 'R', { addPlayerId: 'X', faabBid: 5 })).rejects.toThrow('This team has been eliminated and cannot submit waiver claims')
  })

  it('can still cancel the claim', async () => {
    expect(await cancelClaim('c1', 'L', 'R')).toBe(true)
    expect(h.updateMany).toHaveBeenCalledWith({ where: { id: 'c1', leagueId: 'L', rosterId: 'R', status: 'pending' }, data: { status: 'cancelled' } })
    // Cancelling never asks whether the team was chopped.
    expect(h.chopped).not.toHaveBeenCalled()
  })

  it('CONTROL: a team still alive edits its claim as before', async () => {
    h.chopped.mockResolvedValue(false)
    expect(await updateClaim('c1', 'L', 'R', { faabBid: 60 })).toMatchObject({ faabBid: 60 })
    expect(h.updateMany.mock.calls[0]![0]).toMatchObject({ where: { id: 'c1', status: 'pending' }, data: { faabBid: 60 } })
  })
})
