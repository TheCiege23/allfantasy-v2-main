import { identityNameKey } from '@/lib/redraft/rosterGameLogIdBridge'

/**
 * Soccer youth prospects ("soccer devy") for a dynasty ROOKIE draft. Owner's decision 2026-11-30: build on the
 * 2024 rosters for now, because the account's API-Football key is on the Free plan, which serves seasons
 * 2022–2024 only (`contracts/api-sports/README.md`, "Soccer youth / devy coverage").
 *
 * WHERE THE DATA COMES FROM. England's Premier League 2 Division One (API-Football league 702) — the U21
 * league of the Premier League and Championship academies — season 2024, i.e. 2024-25. The scheduled writer
 * `ingestSoccerYouthProspects.ts` pages `/players` into one `sportsDataCache` row; this module only READS that
 * row. It is DB-first and calls no provider.
 *
 * THE RULE. A row is a prospect when ALL of these hold:
 *   1. a birth date is present and the birth YEAR is at least `now's year − SOCCER_YOUTH_MAX_AGE`. 🛑 A PL2
 *      squad is not a prospect list: page 1 of the 2024 capture is first-team veterans who played U21
 *      minutes (Kieran Trippier, born 1990; Tom Heaton, born 1986). Age is the only test that separates them,
 *      so a row with no birth date is refused, never guessed;
 *   2. its position is a playing position (Goalkeeper, Defender, Midfielder, Attacker or Forward);
 *   3. its name is not already on the league's pool (the draft-pool caller passes every name on the board),
 *      so a youngster who has since broken into a first team is listed once, as the pro he is;
 *   4. no other candidate shares its name (neither could be told apart later): both are dropped.
 *
 * ⚠ THE AGE IS MEASURED TODAY, NOT IN 2024. A 2004-born player was a U21 in 2024-25 and is 22 now; the cut
 * keeps him and drops anyone older. The club and minutes are 2024-25's, so a player who has since moved club
 * is shown at his old academy — the cost of the Free plan, stated in the tooltip.
 *
 * ORDER AND CAP. Most 2024-25 PL2 minutes first, then youngest, then name; at most SOCCER_YOUTH_PROSPECT_LIMIT.
 *
 * IDS. A prospect is drafted as `apifootball:<API-Football player id>`. Nothing maps that id to a pro game log
 * yet, so he scores nothing until promoted; he goes to taxi (`placeDraftedRookiesOnTaxi.ts`).
 */

export const SOCCER_YOUTH_PROSPECT_ID_PREFIX = 'apifootball:'
/** API-Football Premier League 2 Division One. */
export const SOCCER_YOUTH_LEAGUE_ID = 702
/** Owner, 2026-11-30: the Free plan's newest season. Change with the plan, not before. */
export const SOCCER_YOUTH_SEASON = 2024
export const SOCCER_YOUTH_CACHE_KEY = `soccer:youth-prospects:apifootball:${SOCCER_YOUTH_LEAGUE_ID}:${SOCCER_YOUTH_SEASON}`
/** Oldest a prospect may be, by birth year, this calendar year. */
export const SOCCER_YOUTH_MAX_AGE = 22
export const SOCCER_YOUTH_PROSPECT_LIMIT = 600

export const isSoccerYouthProspectId = (id: string | null | undefined): boolean =>
  String(id ?? '').startsWith(SOCCER_YOUTH_PROSPECT_ID_PREFIX)

export type SoccerYouthPosition = 'GK' | 'DEF' | 'MID' | 'FWD'

/** Stored shape: `[apiFootballId, displayName, birthDate (YYYY-MM-DD), club, position, minutes]`. */
export type SoccerYouthRow = [string, string, string, string, string, number]

export type SoccerYouthSnapshot = {
  league: number
  season: number
  at: string
  /** Last `/players` page written; the writer resumes after it. */
  pagesDone: number
  totalPages: number | null
  complete: boolean
  rows: SoccerYouthRow[]
}

export type SoccerYouthProspect = {
  playerId: string
  apiFootballId: string
  name: string
  position: SoccerYouthPosition
  /** Parent club of his 2024-25 academy side ("Arsenal" for "Arsenal U21"). */
  club: string
  birthDate: string
  minutes: number
}

/** ⚠ BOTH "Attacker" AND "Forward" occur in the 2024 PL2 capture (E. Dennis and A. Vidigal are "Forward"). */
const POSITION: Record<string, SoccerYouthPosition> = { goalkeeper: 'GK', defender: 'DEF', midfielder: 'MID', attacker: 'FWD', forward: 'FWD' }

export function soccerYouthPosition(raw: unknown): SoccerYouthPosition | null {
  return POSITION[String(raw ?? '').trim().toLowerCase()] ?? null
}

/** "Arsenal U21" → "Arsenal". Academy suffixes only; the rest of the name is kept as the provider wrote it. */
export function parentClubName(team: unknown): string {
  return String(team ?? '').trim().replace(/\s+U-?(1[6-9]|2[0-3])s?$/i, '').trim()
}

/** First given name + surname ("Robert Samuel" + "Holding" → "Robert Holding"); the short name as a fallback. */
function displayName(player: { name?: unknown; firstname?: unknown; lastname?: unknown }): string {
  const first = String(player.firstname ?? '').trim().split(/\s+/)[0] ?? ''
  const last = String(player.lastname ?? '').trim()
  if (first && last) return `${first} ${last}`
  return String(player.name ?? '').trim()
}

type ApiPlayerEntry = {
  player?: { id?: unknown; name?: unknown; firstname?: unknown; lastname?: unknown; birth?: { date?: unknown } }
  statistics?: Array<{ team?: { name?: unknown }; league?: { id?: unknown }; games?: { minutes?: unknown; position?: unknown } }>
}

/** One `/players` page compacted for storage. Rows without an id or a name are skipped; age is judged at READ time. */
export function compactSoccerYouthPage(response: readonly unknown[], league = SOCCER_YOUTH_LEAGUE_ID): SoccerYouthRow[] {
  const out: SoccerYouthRow[] = []
  for (const raw of response) {
    const entry = raw as ApiPlayerEntry
    const p = entry?.player
    const id = p?.id != null ? String(p.id).trim() : ''
    const name = p ? displayName(p) : ''
    if (!id || !name) continue
    const stats = (entry.statistics ?? []).filter((s) => Number(s?.league?.id) === league)
    const first = stats[0] ?? entry.statistics?.[0]
    const minutes = stats.reduce((sum, s) => sum + (Number.isFinite(Number(s?.games?.minutes)) ? Number(s!.games!.minutes) : 0), 0)
    const birth = typeof p?.birth?.date === 'string' ? p.birth.date.slice(0, 10) : ''
    out.push([id, name, birth, parentClubName(first?.team?.name), String(first?.games?.position ?? ''), minutes])
  }
  return out
}

export function parseSoccerYouthSnapshot(data: unknown): SoccerYouthSnapshot | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const d = data as Partial<SoccerYouthSnapshot>
  if (!Array.isArray(d.rows)) return null
  const rows = d.rows.filter(
    (r): r is SoccerYouthRow => Array.isArray(r) && r.length >= 6 && r.slice(0, 5).every((v) => typeof v === 'string') && typeof r[5] === 'number',
  )
  return {
    league: Number(d.league) || SOCCER_YOUTH_LEAGUE_ID,
    season: Number(d.season) || SOCCER_YOUTH_SEASON,
    at: typeof d.at === 'string' ? d.at : '',
    pagesDone: Number.isFinite(Number(d.pagesDone)) ? Number(d.pagesDone) : 0,
    totalPages: Number.isFinite(Number(d.totalPages)) && d.totalPages != null ? Number(d.totalPages) : null,
    complete: d.complete === true,
    rows,
  }
}

export type SoccerYouthCounts = { universe: number; prospects: number; tooOld: number; noBirthDate: number; badRow: number; inPool: number; sameName: number; overLimit: number }

/** The rule in the header, as a pure function. `poolNames` holds `identityNameKey` forms. */
export function selectSoccerYouthProspects(
  rows: readonly SoccerYouthRow[],
  opts: { now?: Date; poolNames?: ReadonlySet<string>; limit?: number } = {},
): { prospects: SoccerYouthProspect[]; counts: SoccerYouthCounts } {
  const counts: SoccerYouthCounts = { universe: rows.length, prospects: 0, tooOld: 0, noBirthDate: 0, badRow: 0, inPool: 0, sameName: 0, overLimit: 0 }
  const minBirthYear = (opts.now ?? new Date()).getUTCFullYear() - SOCCER_YOUTH_MAX_AGE
  const seen = new Set<string>()
  const candidates: SoccerYouthProspect[] = []
  for (const [rawId, rawName, birthDate, club, rawPosition, minutes] of rows) {
    const apiFootballId = rawId.trim()
    const name = rawName.trim()
    const position = soccerYouthPosition(rawPosition)
    const nameKey = identityNameKey(name)
    if (!apiFootballId || !nameKey || !position || seen.has(apiFootballId)) { counts.badRow++; continue }
    seen.add(apiFootballId)
    const year = /^\d{4}-\d{2}-\d{2}$/.test(birthDate) ? Number(birthDate.slice(0, 4)) : NaN
    if (!Number.isFinite(year)) { counts.noBirthDate++; continue }
    if (year < minBirthYear) { counts.tooOld++; continue }
    if (opts.poolNames?.has(nameKey)) { counts.inPool++; continue }
    candidates.push({ playerId: `${SOCCER_YOUTH_PROSPECT_ID_PREFIX}${apiFootballId}`, apiFootballId, name, position, club: club.trim(), birthDate, minutes: Math.max(0, minutes || 0) })
  }
  const byName = new Map<string, number>()
  for (const c of candidates) byName.set(identityNameKey(c.name), (byName.get(identityNameKey(c.name)) ?? 0) + 1)
  const unique = candidates.filter((c) => {
    if ((byName.get(identityNameKey(c.name)) ?? 0) === 1) return true
    counts.sameName++
    return false
  })
  unique.sort((a, b) => b.minutes - a.minutes || b.birthDate.localeCompare(a.birthDate) || a.name.localeCompare(b.name))
  const cap = Math.max(0, Math.floor(opts.limit ?? SOCCER_YOUTH_PROSPECT_LIMIT))
  counts.overLimit = Math.max(0, unique.length - cap)
  const prospects = unique.slice(0, cap)
  counts.prospects = prospects.length
  return { prospects, counts }
}

export type SoccerYouthDb = {
  sportsDataCache: {
    findUnique(args: { where: { cacheKey: string }; select: { data: true; expiresAt: true } }): Promise<{ data: unknown; expiresAt: Date | null } | null>
  }
}

/**
 * The prospects, or an empty list when the pool was never stored or has expired. A pool the writer has not
 * finished paging is still served — every row in it is a real 2024-25 PL2 player — and `complete` says so.
 */
export async function loadSoccerYouthProspects(
  db: SoccerYouthDb,
  opts: { poolNames?: ReadonlySet<string>; limit?: number; now?: Date } = {},
): Promise<{ prospects: SoccerYouthProspect[]; counts: SoccerYouthCounts | null; complete: boolean; snapshotAt: string | null }> {
  const row = await db.sportsDataCache.findUnique({ where: { cacheKey: SOCCER_YOUTH_CACHE_KEY }, select: { data: true, expiresAt: true } })
  const now = opts.now ?? new Date()
  if (!row || (row.expiresAt && row.expiresAt.getTime() <= now.getTime())) return { prospects: [], counts: null, complete: false, snapshotAt: null }
  const snapshot = parseSoccerYouthSnapshot(row.data)
  if (!snapshot || snapshot.rows.length === 0) return { prospects: [], counts: null, complete: false, snapshotAt: null }
  const { prospects, counts } = selectSoccerYouthProspects(snapshot.rows, { now, poolNames: opts.poolNames, limit: opts.limit })
  return { prospects, counts, complete: snapshot.complete, snapshotAt: snapshot.at || null }
}
