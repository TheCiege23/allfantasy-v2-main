import { describe, expect, it } from 'vitest'

import {
  loadDraftPoolCacheBody,
  loadLatestDraftPoolCacheHeaders,
  type DraftPoolCacheBody,
  type DraftPoolCacheBodyQuery,
  type DraftPoolCacheHeader,
  type DraftPoolCacheHeaderQuery,
} from '@/lib/draft-room/draftPoolSweepLoader'

/**
 * The nightly sweep crashed for days with "Failed to convert rust `String` into napi `string`":
 * it read 500 cache rows WITH their payloads in one query. These tests pin the split read.
 */

function header(id: string, leagueId: string, syncedAt: string): DraftPoolCacheHeader {
  return { id, leagueId, cacheKey: `draft_pool:${leagueId}:${id}`, sport: 'NFL', syncedAt: new Date(syncedAt), entryCount: 3 }
}

function fakeDb(headers: DraftPoolCacheHeader[], bodies: Record<string, DraftPoolCacheBody>) {
  const headerQueries: DraftPoolCacheHeaderQuery[] = []
  const bodyQueries: DraftPoolCacheBodyQuery[] = []
  return {
    headerQueries,
    bodyQueries,
    async findMany(args: DraftPoolCacheHeaderQuery) {
      headerQueries.push(args)
      return headers
    },
    async findUnique(args: DraftPoolCacheBodyQuery) {
      bodyQueries.push(args)
      return bodies[args.where.id] ?? null
    },
  }
}

describe('draft pool sweep loader', () => {
  it('reads every cache row without its payload', async () => {
    const db = fakeDb([header('a1', 'league-a', '2026-12-20T10:00:00Z')], {})

    await loadLatestDraftPoolCacheHeaders(db)

    expect(db.headerQueries).toHaveLength(1)
    const select = db.headerQueries[0].select as Record<string, unknown>
    expect(select.payload).toBeUndefined()
    expect(Object.keys(select).sort()).toEqual(['cacheKey', 'entryCount', 'id', 'leagueId', 'sport', 'syncedAt'])
    expect(db.headerQueries[0].where).toEqual({ cacheKey: { contains: 'draft_pool:' } })
    expect(db.headerQueries[0].orderBy).toEqual({ syncedAt: 'desc' })
    expect(db.headerQueries[0].take).toBe(500)
    expect(db.bodyQueries).toHaveLength(0)
  })

  it('keeps the newest row of each league', async () => {
    // Rows arrive newest first, as the query orders them.
    const db = fakeDb(
      [
        header('a2', 'league-a', '2026-12-21T10:00:00Z'),
        header('b1', 'league-b', '2026-12-20T10:00:00Z'),
        header('a1', 'league-a', '2026-12-19T10:00:00Z'),
      ],
      {},
    )

    const latest = await loadLatestDraftPoolCacheHeaders(db)

    expect([...latest.keys()]).toEqual(['league-a', 'league-b'])
    expect(latest.get('league-a')?.id).toBe('a2')
    expect(latest.get('league-b')?.id).toBe('b1')
  })

  it('reads one payload at a time, by row id', async () => {
    const body: DraftPoolCacheBody = {
      cacheKey: 'draft_pool:league-a:a2',
      syncedAt: new Date('2026-12-21T10:00:00Z'),
      entryCount: 2,
      payload: { entries: [{ name: 'One' }, { name: 'Two' }] },
    }
    const db = fakeDb([], { a2: body })

    const loaded = await loadDraftPoolCacheBody(db, 'a2')

    expect(loaded).toBe(body)
    expect(db.bodyQueries).toEqual([
      { where: { id: 'a2' }, select: { cacheKey: true, syncedAt: true, entryCount: true, payload: true } },
    ])
  })

  it('returns null for a row deleted after the header read', async () => {
    const db = fakeDb([], {})

    expect(await loadDraftPoolCacheBody(db, 'gone')).toBeNull()
  })
})
