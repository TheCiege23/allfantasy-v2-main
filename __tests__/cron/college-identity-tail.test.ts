/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 2026-12-17: every active college basketball player without an identity sat past row 20,000 of the id-ordered
 * scan, because the scan stopped there and started again from row one each time. Their box lines were dropped.
 */
type Source = { id: string; externalId: string; name: string; team: string }
const db = vi.hoisted(() => ({ source: [] as Source[], created: [] as Array<{ rollingInsightsId: string }> }))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    playerIdentityMap: {
      // Everyone but the last player is already known.
      findMany: vi.fn(async () => db.source.slice(0, -1).map((p) => (
        { id: `i-${p.id}`, normalizedName: p.name.toLowerCase(), position: 'G', currentTeam: p.team, rollingInsightsId: p.externalId }))),
      update: vi.fn(),
      createMany: vi.fn(async ({ data }: { data: Array<{ rollingInsightsId: string }> }) => {
        db.created.push(...data)
        return { count: data.length }
      }),
    },
    sportsPlayer: {
      findMany: vi.fn(async ({ take, cursor }: { take: number; cursor?: { id: string } }) => {
        const start = cursor ? db.source.findIndex((p) => p.id === cursor.id) + 1 : 0
        return db.source.slice(start, start + take)
      }),
    },
  },
}))
vi.mock('@/app/api/cron/_auth', () => ({ requireCronAuth: () => true }))
vi.mock('@/lib/stats/rollingInsightsPlayerStats', () => ({
  syncRollingInsightsPlayerStatsToDb: vi.fn(async () => ({ fetched: 1, written: 1, unresolved: 0, ambiguous: 0, errors: [] })),
}))
vi.mock('@/lib/stats/cfbdPlayerStats', () => ({ syncCfbdPlayerStatsToDb: vi.fn(async () => ({ written: 0, season: 2026, errors: [] })) }))
vi.mock('@/lib/sports-data/cfbdIdentityBridge', () => ({ backfillCfbdIdsForNcaaf: vi.fn() }))

import { GET } from '@/app/api/cron/import-stat-lines/route'

const run = (sport: string) => {
  const url = `https://x.test/api/cron/import-stat-lines?sport=${sport}`
  return GET({ url, nextUrl: new URL(url), headers: new Headers() } as never)
}

beforeEach(() => {
  db.created = []
  db.source = Array.from({ length: 22_060 }, (_, i) => ({
    id: String(i).padStart(6, '0'), externalId: `ri-${i}`, name: `Player ${i}`, position: 'G', team: 'Syracuse University', status: 'ACT', dob: null,
  }))
})

describe('the last players of a large college sport', () => {
  it('a college basketball player past row 20,000 gets an identity', async () => {
    await run('NCAAB')
    expect(db.created.map((p) => p.rollingInsightsId)).toEqual(['ri-22059'])
  })

  it('college football keeps its cap, and the cut is reported', async () => {
    const body = JSON.stringify(await (await run('NCAAF')).json())
    expect(db.created).toEqual([])
    expect(body).toContain('"limitReached":true')
  })
})
