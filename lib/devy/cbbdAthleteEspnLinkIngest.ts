import { prisma } from '@/lib/prisma'
import { getCbbdTeamRoster, type CbbdRosterTeam } from '@/lib/cbbd/cbbdFetch'
import { describeCfbdFailure } from '@/lib/cfbd-fetch'
import { cfbdBackgroundAllowed } from '@/lib/cfbd-quota'
import { CBBD_ATHLETE_ESPN_KEY_PREFIX, type AthleteEspnReadDb, type StoredAthleteEspnLinks } from '@/lib/devy/cbbdAthleteEspnLinkStore'

/**
 * CBBD athlete id -> ESPN athlete id, for one college basketball season. INGESTION: it imports the CBBD adapter.
 *
 * WHY. A recruiting row (`cbbd:recruits:v1:<classYear>`) knows a player by CBBD's athlete id. A league holds a
 * college prospect as `espn:ncaab:<ESPN athlete id>`. The only id bridge is a CBBD team roster
 * (`contracts/cbbd/GAPS.md` B-01, measured on `fixtures/roster-*.json`): `players[].id` is the athlete id and
 * `players[].sourceId` is the ESPN athlete id, a string. Never a name.
 *
 * ONE CALL PER SCHOOL per season (`/teams/roster?season=S&team=<name>`). The school names come from stored
 * recruiting rows (`committedTo`), which are CBBD's own team names, so the parameter is one CBBD recognises.
 * A transfer is found on whichever of those rosters he is on now.
 *
 * STORED under `cbbd:athlete-espn:v1:<season>` as `StoredAthleteEspnLinks` (shape and reader:
 * `lib/devy/cbbdAthleteEspnLinkStore.ts`), one row per season. It is replaced
 * whole by a later run for the same season; a past season's row is history and stays.
 *
 * ⚠ A LINK IS DROPPED, NOT GUESSED, when one athlete id shows two ESPN ids or one ESPN id shows two athlete ids
 * across the rosters read. Either would price one player from another's recruiting rank.
 *
 * COST. The quota is CFBD football's (same key, same month). The run stops at the shared background reserve,
 * paces its calls, and refuses more than `MAX_LINK_SCHOOLS` schools. The key is never in a result or a log.
 */

export const MAX_LINK_SCHOOLS = 450
export const DEFAULT_LINK_DELAY_MS = 1_500
/** A run that could not read this share of its schools writes nothing: the row would look complete and not be. */
export const MAX_UNREAD_SCHOOL_SHARE = 0.1
const EXPIRES_AT = new Date(Date.UTC(2100, 0, 1))

/** Pure: rosters -> links. Skips a player without both ids and drops every id that has two partners. */
export function linksFromRosters(rosters: ReadonlyArray<CbbdRosterTeam | null>): { links: Array<[number, string]>; conflicts: number } {
  const byAthlete = new Map<number, Set<string>>()
  const byEspn = new Map<string, Set<number>>()
  for (const team of rosters) {
    for (const p of team?.players ?? []) {
      const espn = typeof p?.sourceId === 'string' ? p.sourceId.trim() : ''
      if (!Number.isInteger(p?.id) || !/^\d{1,12}$/.test(espn)) continue
      byAthlete.set(p.id, (byAthlete.get(p.id) ?? new Set()).add(espn))
      byEspn.set(espn, (byEspn.get(espn) ?? new Set()).add(p.id))
    }
  }
  const links: Array<[number, string]> = []
  let conflicts = 0
  for (const [athleteId, espnIds] of byAthlete) {
    const [espn] = espnIds
    if (espnIds.size !== 1 || byEspn.get(espn!)!.size !== 1) {
      conflicts++
      continue
    }
    links.push([athleteId, espn!])
  }
  links.sort((a, b) => a[0] - b[0])
  return { links, conflicts }
}

type ReadDb = AthleteEspnReadDb
type WriteDb = ReadDb & {
  sportsDataCache: {
    upsert(args: { where: { cacheKey: string }; create: { cacheKey: string; data: never; expiresAt: Date }; update: { data: never; expiresAt: Date } }): Promise<unknown>
  }
}

export type AthleteEspnLinkResult =
  | { season: number; status: 'stored'; schoolsRead: number; schoolsUnread: string[]; links: number; conflicts: number; calls: number }
  | { season: number; status: 'dry-run'; schools: number }
  | { season: number; status: 'refused' | 'stopped'; reason: string; calls: number }

export type AthleteEspnLinkDeps = {
  db?: WriteDb
  fetchRoster?: typeof getCbbdTeamRoster
  quotaAllowed?: () => Promise<{ allowed: boolean; reason: string | null }>
  sleep?: (ms: number) => Promise<void>
}

/**
 * Read one roster per school and store the season's links. Writes ONE row, and only when the run finished: a run
 * stopped by the quota reserve, a rejected key or too many unread schools writes nothing, so a stored row is
 * never a half-read season. A school with no roster or a failed call is listed in `schoolsUnread` and skipped.
 */
export async function refreshCbbdAthleteEspnLinks(opts: {
  season: number
  schools: readonly string[]
  now?: Date
  delayMs?: number
  dryRun?: boolean
  deps?: AthleteEspnLinkDeps
}): Promise<AthleteEspnLinkResult> {
  const now = opts.now ?? new Date()
  const { season } = opts
  const schools = [...new Set(opts.schools.map((s) => s.trim()).filter(Boolean))].sort()
  if (!Number.isInteger(season) || season < 2003 || season > now.getUTCFullYear() + 1) return { season, status: 'refused', reason: 'season is not a plausible season end year', calls: 0 }
  if (schools.length === 0) return { season, status: 'refused', reason: 'no schools to read', calls: 0 }
  if (schools.length > MAX_LINK_SCHOOLS) return { season, status: 'refused', reason: `${schools.length} schools is more than the ${MAX_LINK_SCHOOLS} one run may read`, calls: 0 }
  if (opts.dryRun) return { season, status: 'dry-run', schools: schools.length }

  const db = opts.deps?.db ?? (prisma as unknown as WriteDb)
  const fetchRoster = opts.deps?.fetchRoster ?? getCbbdTeamRoster
  const quotaAllowed = opts.deps?.quotaAllowed ?? (() => cfbdBackgroundAllowed(now))
  const sleep = opts.deps?.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const delayMs = Math.max(0, opts.delayMs ?? DEFAULT_LINK_DELAY_MS)

  const rosters: CbbdRosterTeam[] = []
  const schoolsUnread: string[] = []
  let calls = 0
  for (const school of schools) {
    const gate = await quotaAllowed()
    if (!gate.allowed) return { season, status: 'stopped', reason: gate.reason ?? 'CFBD quota reserve', calls }
    if (calls > 0 && delayMs > 0) await sleep(delayMs)
    calls++
    const res = await fetchRoster(season, school)
    if (!res.ok) {
      // A rejected key or a spent quota will fail every later call too: stop rather than burn them.
      if (res.failure.kind === 'unauthorized' || res.failure.kind === 'quota') return { season, status: 'stopped', reason: describeCfbdFailure(res.failure), calls }
      schoolsUnread.push(school)
      continue
    }
    const team = Array.isArray(res.data) ? res.data[0] : null
    // Trust a roster only when it is for the season asked: another season's players would link the wrong year.
    if (!team || team.season !== season || !Array.isArray(team.players) || team.players.length === 0) {
      schoolsUnread.push(school)
      continue
    }
    rosters.push(team)
  }
  if (schoolsUnread.length > schools.length * MAX_UNREAD_SCHOOL_SHARE) {
    return { season, status: 'stopped', reason: `${schoolsUnread.length} of ${schools.length} schools could not be read; nothing was stored`, calls }
  }
  const { links, conflicts } = linksFromRosters(rosters)
  const data: StoredAthleteEspnLinks = { season, fetchedAt: now.toISOString(), schoolsRead: rosters.length, schoolsUnread, links, conflicts }
  const cacheKey = `${CBBD_ATHLETE_ESPN_KEY_PREFIX}${season}`
  await db.sportsDataCache.upsert({ where: { cacheKey }, create: { cacheKey, data: data as never, expiresAt: EXPIRES_AT }, update: { data: data as never, expiresAt: EXPIRES_AT } })
  return { season, status: 'stored', schoolsRead: rosters.length, schoolsUnread, links: links.length, conflicts, calls }
}
