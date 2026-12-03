/**
 * The chop-night auction's waiver hold (lib/guillotine/chopAuctionHold.ts): while an auction is scheduled or live its
 * unsold players are held, the gap between the chop and the auction opening is held, a stale chop is not, and a league
 * without the rule reads nothing at all.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { buildChopAuction, CHOP_AUCTION_KEY, closeLot, OPEN_WINDOW_MS } from '@/lib/guillotine/chopAuction'
import { CHOP_AUCTION_WAIVER_MESSAGE, loadChopAuctionHeldPlayerIds } from '@/lib/guillotine/chopAuctionHold'

const NOW = new Date('2026-12-03T12:00:00.000Z')
const ON = { [CHOP_AUCTION_KEY]: { enabled: true, minutesPerPlayer: 2, startDelayMinutes: 0 } }
const players = ['p1', 'p2', 'p3'].map((id) => ({ playerId: id, playerName: id, position: 'RB', team: null }))

function fakeDb(opts: { states?: unknown[]; latest?: { scoringPeriod: number; seasonId: string; availableAt: Date } | null; released?: string[] }) {
  const calls = { release: 0, events: 0 }
  return {
    calls,
    db: {
      guillotineWaiverRelease: {
        findFirst: async () => {
          calls.release += 1
          return opts.latest ?? null
        },
        findMany: async () => (opts.released ?? []).map((playerId) => ({ playerId })),
      },
      guillotineEventLog: {
        findMany: async () => {
          calls.events += 1
          return (opts.states ?? []).map((metadata) => ({ metadata }))
        },
      },
    } as never,
  }
}

describe('loadChopAuctionHeldPlayerIds', () => {
  it('reads nothing for a league without the rule', async () => {
    const { db, calls } = fakeDb({})
    expect((await loadChopAuctionHeldPlayerIds('L1', {}, { db, now: NOW })).size).toBe(0)
    expect(calls).toEqual({ release: 0, events: 0 })
  })

  it("holds a live auction's unsold players only", async () => {
    let state = buildChopAuction({ week: 5, guillotineSeasonId: 'G1', rule: ON[CHOP_AUCTION_KEY], players, now: NOW })
    state = closeLot(state, 0, { winner: { rosterId: 'r1', amount: 3, dropPlayerId: null }, note: null }, NOW)
    const { db } = fakeDb({ states: [state], latest: { scoringPeriod: 5, seasonId: 'G1', availableAt: NOW }, released: ['p1', 'p2', 'p3'] })
    expect([...(await loadChopAuctionHeldPlayerIds('L1', ON, { db, now: NOW }))].sort()).toEqual(['p2', 'p3'])
  })

  it('holds the latest chop’s players while its auction has not opened yet', async () => {
    const { db } = fakeDb({ states: [], latest: { scoringPeriod: 6, seasonId: 'G1', availableAt: new Date(NOW.getTime() - 60_000) }, released: ['p7', 'p8'] })
    expect([...(await loadChopAuctionHeldPlayerIds('L1', ON, { db, now: NOW }))].sort()).toEqual(['p7', 'p8'])
  })

  it('stops holding an unopened chop after the open window', async () => {
    const { db } = fakeDb({ states: [], latest: { scoringPeriod: 6, seasonId: 'G1', availableAt: new Date(NOW.getTime() - OPEN_WINDOW_MS) }, released: ['p7'] })
    expect((await loadChopAuctionHeldPlayerIds('L1', ON, { db, now: NOW })).size).toBe(0)
  })

  it('holds nothing once the week’s auction is done', async () => {
    const done = { ...buildChopAuction({ week: 6, guillotineSeasonId: 'G1', rule: ON[CHOP_AUCTION_KEY], players: [], now: NOW }), cancelledReason: 'not_faab' }
    const { db } = fakeDb({ states: [done], latest: { scoringPeriod: 6, seasonId: 'G1', availableAt: NOW }, released: ['p7'] })
    expect((await loadChopAuctionHeldPlayerIds('L1', ON, { db, now: NOW })).size).toBe(0)
  })

  it('the refusal says where to go', () => {
    expect(CHOP_AUCTION_WAIVER_MESSAGE).toMatch(/auction room/)
  })
})
