/**
 * Trades are refused while a finished week's chop is pending — the same window waivers and free-agent adds are held
 * for — so the team about to be chopped cannot trade its players away first. A commissioner's approval
 * (`ignoreClosed`) does not bypass it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  league: { findUnique: vi.fn() },
  roster: { findMany: vi.fn(), count: vi.fn() },
  guillotineRosterState: { count: vi.fn() },
}))
const gate = vi.hoisted(() => ({ guillotineChopPendingForWaivers: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/guillotine/chopBeforeWaivers', () => gate)

import { guillotineTradeRefusal } from '@/lib/guillotine/guillotineTrades'

beforeEach(() => {
  vi.clearAllMocks()
  db.league.findUnique.mockResolvedValue({
    guillotineMode: true,
    platform: 'allfantasy',
    leagueType: 'guillotine',
    leagueVariant: 'guillotine',
    settings: { guillotineSettings: { tradesAllowed: true } },
  })
  db.roster.findMany.mockResolvedValue([{ id: 'r1' }, { id: 'r2' }])
  db.guillotineRosterState.count.mockResolvedValue(0)
})

describe('guillotineTradeRefusal while a chop is pending', () => {
  it('🛑 refuses a trade between two alive teams while week 5’s chop has not landed', async () => {
    gate.guillotineChopPendingForWaivers.mockResolvedValue({ hold: true, week: 5, message: 'x' })
    expect(await guillotineTradeRefusal('L', ['a', 'b'])).toMatch(/week 5's chop/)
  })

  it('a commissioner approval does not bypass it', async () => {
    gate.guillotineChopPendingForWaivers.mockResolvedValue({ hold: true, week: 5, message: 'x' })
    expect(await guillotineTradeRefusal('L', ['a', 'b'], { ignoreClosed: true })).toMatch(/week 5's chop/)
  })

  it('[control] no chop pending: the trade goes ahead', async () => {
    gate.guillotineChopPendingForWaivers.mockResolvedValue({ hold: false })
    expect(await guillotineTradeRefusal('L', ['a', 'b'])).toBeNull()
  })
})
