/**
 * The hourly keeper sweep finishes what a lock could not (audit, 2026-12-02):
 *   - the carryover ran after the lock, outside a transaction, and a failure was never retried;
 *   - keepers reached the draft board only for paid leagues with auto-place on.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  sessions: vi.fn(),
  outgoing: vi.fn(),
  carryover: vi.fn(),
  complete: vi.fn(),
  place: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    keeperSelectionSession: { findMany: m.sessions },
    redraftSeason: { findFirst: m.outgoing },
  },
}))
vi.mock('@/lib/keeper/carryoverEngine', () => ({ executeSeasonCarryover: m.carryover, isSeasonCarryoverComplete: m.complete }))
vi.mock('@/lib/keeper/keeperAutoBoard', () => ({ autoPlaceKeepersIfEnabled: m.place }))
vi.mock('@/lib/keeper/eligibilityEngine', () => ({ computeKeeperEligibility: vi.fn() }))
vi.mock('@/lib/keeper/missedDeadlineService', () => ({ KEEPER_SUBMITTED_NONE: 'none', applyMissedDeadlineRule: vi.fn(), preloadMissedDeadlineRanks: vi.fn() }))

import { processKeeperDeadlines } from '@/lib/keeper/selectionEngine'

const locked = { id: 'K1', leagueId: 'L', seasonId: 'S2' }

beforeEach(() => {
  vi.clearAllMocks()
  // First read: open windows past their deadline (none). Second: recently locked windows.
  m.sessions.mockImplementation(async ({ where }: { where: { status: string } }) => (where.status === 'open' ? [] : [locked]))
  m.outgoing.mockResolvedValue({ id: 'S1' })
  m.carryover.mockResolvedValue({ totalKept: 2, byTeam: [] })
  m.place.mockResolvedValue({ ok: true })
})

describe('the hourly sweep repairs a locked keeper window', () => {
  it('🛑 re-runs a carryover that never completed', async () => {
    m.complete.mockResolvedValue(false)
    await processKeeperDeadlines()
    expect(m.carryover).toHaveBeenCalledWith('L', 'S1', 'S2')
  })

  it('CONTROL: a completed carryover is not run again (a kept player traded since would come back)', async () => {
    m.complete.mockResolvedValue(true)
    await processKeeperDeadlines()
    expect(m.carryover).not.toHaveBeenCalled()
  })

  it('puts the keepers on a board that never got them, for that window’s season only, without redoing a placed board', async () => {
    m.complete.mockResolvedValue(true)
    await processKeeperDeadlines()
    expect(m.place).toHaveBeenCalledWith('L', { seasonId: 'S2', onlyIfNeverPlaced: true })
  })

  it('only looks at windows locked in the last 30 days', async () => {
    m.complete.mockResolvedValue(true)
    const before = Date.now()
    await processKeeperDeadlines()
    const where = m.sessions.mock.calls[1][0].where
    expect(where.status).toBe('locked')
    const days = (before - where.lockedAt.gte.getTime()) / 86_400_000
    expect(days).toBeGreaterThan(29.9)
    expect(days).toBeLessThan(30.1)
  })

  it('a carryover that fails again does not stop the board placement or the next league', async () => {
    m.sessions.mockImplementation(async ({ where }: { where: { status: string } }) => (where.status === 'open' ? [] : [locked, { id: 'K2', leagueId: 'L2', seasonId: 'T2' }]))
    m.complete.mockResolvedValue(false)
    m.carryover.mockRejectedValueOnce(new Error('boom'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(processKeeperDeadlines()).resolves.toEqual({ locked: [] })
    expect(m.place).toHaveBeenCalledTimes(2)
    expect(m.carryover).toHaveBeenCalledTimes(2)
    err.mockRestore()
  })
})
