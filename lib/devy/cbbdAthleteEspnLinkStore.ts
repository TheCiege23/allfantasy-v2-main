import { prisma } from '@/lib/prisma'

/**
 * CBBD athlete id -> ESPN athlete id, one stored row per college basketball season. READ SIDE only: this file
 * imports no provider adapter, so a request path may read it. The WRITER, and why the link exists, is
 * `lib/devy/cbbdAthleteEspnLinkIngest.ts`.
 *
 * Stored under `cbbd:athlete-espn:v1:<season>` (season END year: 2027 is 2026-27).
 */

export const CBBD_ATHLETE_ESPN_KEY_PREFIX = 'cbbd:athlete-espn:v1:'
export type StoredAthleteEspnLinks = {
  /** Season END year: 2027 is 2026-27. */
  season: number
  fetchedAt: string
  schoolsRead: number
  /** Schools CBBD returned no roster for, or whose call failed. Their players are simply not linked. */
  schoolsUnread: string[]
  /** [CBBD athlete id, ESPN athlete id]. */
  links: Array<[number, string]>
  /** Links dropped because an id appeared with two partners. */
  conflicts: number
}

/** A stored row read back, or null when absent or not this shape. A malformed pair is dropped, never coerced. */
export function parseStoredAthleteEspnLinks(data: unknown): StoredAthleteEspnLinks | null {
  const d = data as Partial<StoredAthleteEspnLinks> | null
  if (!d || !Number.isInteger(d.season) || typeof d.fetchedAt !== 'string' || !Array.isArray(d.links)) return null
  const links = d.links.filter(
    (l): l is [number, string] => Array.isArray(l) && l.length === 2 && Number.isInteger(l[0]) && typeof l[1] === 'string' && /^\d{1,12}$/.test(l[1]),
  )
  return {
    season: d.season as number,
    fetchedAt: d.fetchedAt,
    schoolsRead: Number.isInteger(d.schoolsRead) ? (d.schoolsRead as number) : 0,
    schoolsUnread: Array.isArray(d.schoolsUnread) ? d.schoolsUnread.filter((s): s is string => typeof s === 'string') : [],
    links,
    conflicts: Number.isInteger(d.conflicts) ? (d.conflicts as number) : 0,
  }
}

export type AthleteEspnReadDb = { sportsDataCache: { findUnique(args: { where: { cacheKey: string }; select: { data: true } }): Promise<{ data: unknown } | null> } }

/** READ SIDE (Postgres only): the stored links for a season, or null when that season was never linked. */
export async function readAthleteEspnLinks(season: number, db: AthleteEspnReadDb = prisma as unknown as AthleteEspnReadDb): Promise<StoredAthleteEspnLinks | null> {
  const row = await db.sportsDataCache.findUnique({ where: { cacheKey: `${CBBD_ATHLETE_ESPN_KEY_PREFIX}${season}` }, select: { data: true } })
  return parseStoredAthleteEspnLinks(row?.data)
}
