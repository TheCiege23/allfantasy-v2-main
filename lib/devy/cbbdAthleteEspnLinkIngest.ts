import { prisma } from '@/lib/prisma'
import { getCbbdTeamRoster, type CbbdRosterTeam } from '@/lib/cbbd/cbbdFetch'
import { describeCfbdFailure, type CfbdFailure } from '@/lib/cfbd-fetch'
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
 * RUN BY HAND (`scripts/backfill-cbbd-athlete-espn-links.ts`, one sitting) or by the weekly upkeep, which reads the
 * same rosters in slices across cron ticks (`lib/devy/cbbdRecruitingRefresh.ts`) through the helpers below.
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

/** Pure: one roster's [CBBD athlete id, ESPN athlete id] pairs. Skips a player without both ids. */
export function linkPairsFromRoster(team: CbbdRosterTeam | null): Array<[number, string]> {
  const pairs: Array<[number, string]> = []
  for (const p of team?.players ?? []) {
    const espn = typeof p?.sourceId === 'string' ? p.sourceId.trim() : ''
    if (Number.isInteger(p?.id) && /^\d{1,12}$/.test(espn)) pairs.push([p.id, espn])
  }
  return pairs
}

/** Pure: rosters -> links. */
export function linksFromRosters(rosters: ReadonlyArray<CbbdRosterTeam | null>): { links: Array<[number, string]>; conflicts: number } {
  return linksFromPairs(rosters.flatMap(linkPairsFromRoster))
}

/** Pure: every roster's pairs -> links. Drops every id that has two partners. */
export function linksFromPairs(pairs: ReadonlyArray<readonly [number, string]>): { links: Array<[number, string]>; conflicts: number } {
  const byAthlete = new Map<number, Set<string>>()
  const byEspn = new Map<string, Set<number>>()
  for (const [id, espn] of pairs) {
    byAthlete.set(id, (byAthlete.get(id) ?? new Set()).add(espn))
    byEspn.set(espn, (byEspn.get(espn) ?? new Set()).add(id))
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
type UpsertDb = {
  sportsDataCache: {
    upsert(args: { where: { cacheKey: string }; create: { cacheKey: string; data: never; expiresAt: Date }; update: { data: never; expiresAt: Date } }): Promise<unknown>
  }
}
type WriteDb = ReadDb & UpsertDb

/** One school's roster for one season. `failure` is set when the call failed, and absent when CBBD had nothing usable. */
export async function readSchoolRoster(
  season: number,
  school: string,
  fetchRoster: typeof getCbbdTeamRoster = getCbbdTeamRoster,
): Promise<{ ok: true; team: CbbdRosterTeam } | { ok: false; failure?: CfbdFailure }> {
  const res = await fetchRoster(season, school)
  if (!res.ok) return { ok: false, failure: res.failure }
  const team = Array.isArray(res.data) ? res.data[0] : null
  // Trust a roster only when it is for the season asked: another season's players would link the wrong year.
  if (!team || team.season !== season || !Array.isArray(team.players) || team.players.length === 0) return { ok: false }
  return { ok: true, team }
}

/** Write one season's links. Upsert of that season's key only: no other row is touched. */
export async function writeAthleteEspnLinks(data: StoredAthleteEspnLinks, db: UpsertDb): Promise<void> {
  const cacheKey = `${CBBD_ATHLETE_ESPN_KEY_PREFIX}${data.season}`
  await db.sportsDataCache.upsert({ where: { cacheKey }, create: { cacheKey, data: data as never, expiresAt: EXPIRES_AT }, update: { data: data as never, expiresAt: EXPIRES_AT } })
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
    const read = await readSchoolRoster(season, school, fetchRoster)
    if (read.ok) {
      rosters.push(read.team)
      continue
    }
    // A rejected key or a spent quota will fail every later call too: stop rather than burn them.
    if (read.failure?.kind === 'unauthorized' || read.failure?.kind === 'quota') return { season, status: 'stopped', reason: describeCfbdFailure(read.failure), calls }
    schoolsUnread.push(school)
  }
  if (schoolsUnread.length > schools.length * MAX_UNREAD_SCHOOL_SHARE) {
    return { season, status: 'stopped', reason: `${schoolsUnread.length} of ${schools.length} schools could not be read; nothing was stored`, calls }
  }
  const { links, conflicts } = linksFromRosters(rosters)
  await writeAthleteEspnLinks({ season, fetchedAt: now.toISOString(), schoolsRead: rosters.length, schoolsUnread, links, conflicts }, db)
  return { season, status: 'stored', schoolsRead: rosters.length, schoolsUnread, links: links.length, conflicts, calls }
}
