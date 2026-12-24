/**
 * The projection-coverage report for a connected Yahoo basketball, baseball or hockey league, whose rosters hold
 * `rolling_insights:<number>`. Asked for that text in the registry's number column, it found nobody and reported the
 * whole league uncovered.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ wheres: [] as unknown[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    playerIdentityMap: { findMany: vi.fn(async ({ where }: { where: Record<string, any> }) => {
      h.wheres.push(where)
      return where.rollingInsightsId?.in.includes('55') ? [{ id: 'pim-9', cfbdId: null, sleeperId: null, canonicalName: 'Pat Point', rollingInsightsId: '55' }] : []
    }) },
    fantasyStatLine: { findMany: vi.fn(async () => []) },
    aFProjectionSnapshot: { findMany: vi.fn(async () => [{ playerId: 'pim-9', adjustmentFactors: {} }]) },
    playerGameStat: { findMany: vi.fn(async () => []) },
    sportsGame: { findMany: vi.fn(async () => []) },
  },
}))

import { loadProjectionEvidence } from '@/lib/production-health/projectionCoverageEvidence'

beforeEach(() => { h.wheres = [] })

it('links him by our number, and reports under the id the roster holds', async () => {
  const out = await loadProjectionEvidence({ sport: 'NBA', season: 2026, namespace: 'declaredRollingInsightsId', ids: ['rolling_insights:55', '466.p.7'], knownKeys: new Map(), now: new Date('2026-12-24T00:00:00Z') } as never)
  expect(h.wheres[0]).toMatchObject({ sport: 'NBA', rollingInsightsId: { in: ['55'] } })
  expect([...out]).toEqual([
    ['rolling_insights:55', { identity: 'linked', name: 'Pat Point', games: 0, hasSnapshot: true, hasPriorSnapshot: false }],
    ['466.p.7', { identity: 'missing', name: null, games: 0, hasSnapshot: false, hasPriorSnapshot: false }],
  ])
})
