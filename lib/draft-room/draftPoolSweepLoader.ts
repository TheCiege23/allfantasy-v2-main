/**
 * How the nightly draft-pool sweep reads `draft_pool_cache`.
 *
 * The sweep used to read the newest 500 rows WITH their `payload` in one query. A payload is a
 * whole league's player pool, so 500 of them came back as one string larger than the database
 * driver can hand to Node, and the run died with
 * "Failed to convert rust `String` into napi `string`" before it checked a single league.
 *
 * So the read is split: one query for the small header columns of every row, then one payload at
 * a time for the leagues the sweep will actually judge. The reader is passed in so the split can
 * be tested without a database.
 */

export const DRAFT_POOL_CACHE_HEADER_LIMIT = 500

/** Header columns only. `payload` must never be added here: see the note above. */
export const DRAFT_POOL_CACHE_HEADER_SELECT = {
  id: true,
  leagueId: true,
  cacheKey: true,
  sport: true,
  syncedAt: true,
  entryCount: true,
} as const

export const DRAFT_POOL_CACHE_BODY_SELECT = {
  cacheKey: true,
  syncedAt: true,
  entryCount: true,
  payload: true,
} as const

export type DraftPoolCacheHeader = {
  id: string
  leagueId: string
  cacheKey: string
  sport: string | null
  syncedAt: Date
  entryCount: number
}

export type DraftPoolCacheBody = {
  cacheKey: string
  syncedAt: Date
  entryCount: number
  payload: unknown
}

export type DraftPoolCacheHeaderQuery = {
  where: { cacheKey: { contains: string } }
  select: typeof DRAFT_POOL_CACHE_HEADER_SELECT
  orderBy: { syncedAt: 'desc' }
  take: number
}

export type DraftPoolCacheBodyQuery = {
  where: { id: string }
  select: typeof DRAFT_POOL_CACHE_BODY_SELECT
}

export type DraftPoolCacheReader = {
  findMany(args: DraftPoolCacheHeaderQuery): Promise<DraftPoolCacheHeader[]>
  findUnique(args: DraftPoolCacheBodyQuery): Promise<DraftPoolCacheBody | null>
}

/** The newest cache row of each league, headers only. */
export async function loadLatestDraftPoolCacheHeaders(
  db: Pick<DraftPoolCacheReader, 'findMany'>,
  take: number = DRAFT_POOL_CACHE_HEADER_LIMIT,
): Promise<Map<string, DraftPoolCacheHeader>> {
  const rows = await db.findMany({
    where: { cacheKey: { contains: 'draft_pool:' } },
    select: DRAFT_POOL_CACHE_HEADER_SELECT,
    orderBy: { syncedAt: 'desc' },
    take,
  })
  const latestByLeague = new Map<string, DraftPoolCacheHeader>()
  for (const row of rows) {
    if (!latestByLeague.has(row.leagueId)) latestByLeague.set(row.leagueId, row)
  }
  return latestByLeague
}

/**
 * One league's pool. Returns null when the row was deleted after the header read (a cache row
 * can expire mid-sweep); the caller counts that as skipped rather than failing the league.
 */
export async function loadDraftPoolCacheBody(
  db: Pick<DraftPoolCacheReader, 'findUnique'>,
  id: string,
): Promise<DraftPoolCacheBody | null> {
  return db.findUnique({ where: { id }, select: DRAFT_POOL_CACHE_BODY_SELECT })
}

export type LeagueIdReader = {
  findMany(args: { where: { id: { in: string[] } }; select: { id: true } }): Promise<Array<{ id: string }>>
}

/**
 * Split cached pools into leagues that still exist and leagues that were deleted. A pool outlives
 * its league (nothing removes the cache row), and nobody can open a draft room on a deleted one.
 */
export async function splitDeletedLeagues(
  db: LeagueIdReader,
  leagueIds: string[],
): Promise<{ existing: string[]; deleted: string[] }> {
  if (leagueIds.length === 0) return { existing: [], deleted: [] }
  const rows = await db.findMany({ where: { id: { in: leagueIds } }, select: { id: true } })
  const found = new Set(rows.map((row) => row.id))
  return {
    existing: leagueIds.filter((id) => found.has(id)),
    deleted: leagueIds.filter((id) => !found.has(id)),
  }
}
