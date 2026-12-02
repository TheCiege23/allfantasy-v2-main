/**
 * The phase-3 "every RI regular-season row" read in loadPlayerSeasonStatsFallback is shared for 5 minutes
 * per sport (2026-12-02, Neon egress — it was ~10,800 rows of ~500 B per pool build). These pin the three
 * properties that make sharing it safe: one read for back-to-back builds, no cached failures, and the cache
 * off under Vitest unless a suite opts in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ stats: vi.fn(), identities: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { playerSeasonStats: { findMany: mocks.stats }, playerIdentityMap: { findMany: mocks.identities } } }))

import { loadPlayerSeasonStatsFallback } from '@/lib/draft/analytics/nfl-rolling-insights-draft-analytics'
import { setSharedReadCacheForTests } from '@/lib/af-projections/sharedReadCache'
import { canonicalName } from '@/lib/draft-room/player-canonical-identity'

const riRow = {
  playerId: 'ri-1', playerName: 'Jalen Example', position: 'WR', season: '2026',
  fantasyPointsPerGame: 12.5, stats: { receptions: 40 }, fantasyPoints: 150, gamesPlayed: 12,
  updatedAt: new Date('2026-11-30T00:00:00Z'),
}
// No sleeper candidate, so phase 1 is skipped; phase 2 finds no identity; phase 3 matches by name.
const poolRow = { poolKey: 'k1', nk: canonicalName('Jalen Example'), pk: 'wr', sleeperCandidate: null, existingRiId: null }
const fullReads = () => mocks.stats.mock.calls.filter(([args]) => !(args as { where: { playerId?: unknown } }).where.playerId).length

describe('phase-3 RI season rows are a shared read', () => {
  beforeEach(() => {
    mocks.stats.mockReset().mockResolvedValue([riRow])
    mocks.identities.mockReset().mockResolvedValue([])
  })
  afterEach(() => setSharedReadCacheForTests(false))

  it('reads once for back-to-back pool builds and both resolve the player', async () => {
    setSharedReadCacheForTests(true)
    const a = await loadPlayerSeasonStatsFallback({ rows: [poolRow] })
    const b = await loadPlayerSeasonStatsFallback({ rows: [poolRow] })
    expect(fullReads()).toBe(1)
    expect(a.seasonByPoolKey.get('k1')?.fantasyPointsPerGame).toBe(12.5)
    expect(b.seasonByPoolKey.get('k1')?.fantasyPointsPerGame).toBe(12.5)
  })

  it('does not cache a failed read', async () => {
    setSharedReadCacheForTests(true)
    mocks.stats.mockRejectedValueOnce(new Error('connection reset'))
    await expect(loadPlayerSeasonStatsFallback({ rows: [poolRow] })).rejects.toThrow('connection reset')
    const b = await loadPlayerSeasonStatsFallback({ rows: [poolRow] })
    expect(fullReads()).toBe(2)
    expect(b.seasonByPoolKey.get('k1')?.fantasyPointsPerGame).toBe(12.5)
  })

  it('is off under Vitest unless a suite turns it on', async () => {
    await loadPlayerSeasonStatsFallback({ rows: [poolRow] })
    await loadPlayerSeasonStatsFallback({ rows: [poolRow] })
    expect(fullReads()).toBe(2)
  })
})
