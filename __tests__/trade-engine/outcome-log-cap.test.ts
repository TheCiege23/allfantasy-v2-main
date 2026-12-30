/**
 * One pass of the hourly job writes a bounded number of rows. On 2026-12-30 there were 11,958 trades waiting, and
 * the job writes one at a time inside a cron with a 300 second limit.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ trades: 0, logged: new Set<string>(), seasons: [] as unknown[] }))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    leagueTrade: {
      findMany: vi.fn(async ({ where }: { where: { season: number } }) => {
        db.seasons.push(where.season)
        return Array.from({ length: db.trades }, (_, i) => ({ id: `t${i}`, historyId: 'h1', week: 3, season: where.season, tradeDate: null, createdAt: new Date(0) }))
      }),
    },
    leagueTradeHistory: { findMany: vi.fn(async () => [{ id: 'h1', sleeperLeagueId: 'lg' }]) },
    tradeOutcomeEvent: {
      findMany: vi.fn(async () => [...db.logged].map((leagueTradeId) => ({ leagueTradeId }))),
      create: vi.fn(async ({ data }: { data: { leagueTradeId: string } }) => {
        db.logged.add(data.leagueTradeId)
        return { id: `o-${data.leagueTradeId}` }
      }),
    },
  },
}))

import { logAcceptedTradesAsOutcomes, MAX_OUTCOMES_PER_PASS } from '@/lib/trade-engine/trade-event-logger'

describe('logAcceptedTradesAsOutcomes', () => {
  beforeEach(() => {
    db.logged.clear()
    db.seasons.length = 0
  })

  it('🛑 stops at the limit, and later passes finish the rest without writing one twice', async () => {
    db.trades = MAX_OUTCOMES_PER_PASS + 7
    expect(await logAcceptedTradesAsOutcomes(2026)).toBe(MAX_OUTCOMES_PER_PASS)
    expect(await logAcceptedTradesAsOutcomes(2026)).toBe(7)
    expect(await logAcceptedTradesAsOutcomes(2026)).toBe(0)
    expect(db.logged.size).toBe(MAX_OUTCOMES_PER_PASS + 7)
    expect(db.seasons).toEqual([2026, 2026, 2026])
  })
})
