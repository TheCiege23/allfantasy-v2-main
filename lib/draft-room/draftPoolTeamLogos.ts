/**
 * Team logos for the draft pool, from the team rows we have already ingested (`SportsTeam.logo`).
 *
 * 🛑 The pool used to take every logo from the static registry, which never returns empty: a
 * value it does not know becomes an ESPN URL built from the raw string. Outside NFL the pool's team
 * value is not an abbreviation — Rolling Insights sends "Memphis Grizzlies", "Auburn University",
 * or, for soccer, a numeric team id — so those became `nba/500/memphisgrizzlies.png` and 404'd into
 * a blank badge. Measured on the test DB 2026-09-24: stored logos exist for every NBA, MLB, NHL and
 * NFL team (and match the pool's team names exactly), ~870 college football, ~380 college
 * basketball and the English Premier League.
 *
 * Matching, strictest first:
 *   1. exact name / short name / "city name" (all pro leagues);
 *   2. the same after dropping "University of", "University", "College", "FC" and punctuation
 *      (college and soccer naming differs by source);
 *   3. soccer's numeric id → that club's name on its Rolling Insights team row → 1 or 2;
 *   4. for a college name that still missed, CFBD's spelling and then the logo-only spellings
 *      (`collegeLogoNameCandidates`) — tried after 1–3, so they fill blanks and never move a crest.
 *      Measured 2026-10-01 on the test DB: 1,065 college football and 2,368 college basketball
 *      players had no crest; every school with a stored crest under any spelling is now reached.
 * No prefix or fuzzy matching: "Miami University" is not "Miami", and a wrong crest is worse than
 * the placeholder.
 */
import { prisma } from '@/lib/prisma'
import { loadSoccerClubNames, type SoccerClub } from '@/lib/soccer/soccerClubNames'
import type { NormalizedDraftEntry } from '@/lib/draft-sports-models/types'
import { collegeLogoNameCandidates, exactKey, looseTeamKey } from '@/lib/sports-data/collegeTeamNames'
import { TEAM_IMAGE_TYPE_LOGO } from '@/lib/sport-teams/teamImageStore'

/** Sources whose logos are real crests, best first. */
const LOGO_SOURCE_ORDER = ['thesportsdb', 'api_football', 'cfbd', 'api_sports', 'rolling_insights']

type TeamRow = {
  externalId: string
  name: string
  shortName: string | null
  city: string | null
  logo: string | null
  source: string
}

/** Build a resolver from team rows — exported so it can be tested without a database. */
export function buildTeamLogoResolver(rows: readonly TeamRow[]): (team: string | null | undefined) => string | null {
  const rank = (source: string) => {
    const i = LOGO_SOURCE_ORDER.indexOf(source)
    return i === -1 ? LOGO_SOURCE_ORDER.length : i
  }
  const exact = new Map<string, { url: string; rank: number }>()
  const loose = new Map<string, { url: string; rank: number } | 'ambiguous'>()
  const put = (key: string, url: string, r: number) => {
    if (!key) return
    const cur = exact.get(key)
    if (!cur || r < cur.rank) exact.set(key, { url, rank: r })
  }
  const putLoose = (key: string, url: string, r: number) => {
    if (!key) return
    const cur = loose.get(key)
    if (cur === 'ambiguous') return
    if (!cur) return void loose.set(key, { url, rank: r })
    if (cur.url === url) return
    // Two different crests under one loose name is a collision, unless one source outranks.
    if (r < cur.rank) loose.set(key, { url, rank: r })
    else if (r === cur.rank) loose.set(key, 'ambiguous')
  }
  for (const row of rows) {
    if (!row.logo || !/^https?:\/\//i.test(row.logo)) continue
    const r = rank(row.source)
    for (const v of [row.name, row.shortName, row.city ? `${row.city} ${row.name}` : null]) {
      put(exactKey(v), row.logo, r)
      putLoose(looseTeamKey(v), row.logo, r)
    }
  }
  // Soccer rows carry a Rolling Insights team id in place of a name.
  const nameByRiId = new Map<string, string>()
  for (const row of rows) {
    if (row.source === 'rolling_insights' && row.externalId) nameByRiId.set(row.externalId.trim(), row.name)
  }

  const byName = (value: string): string | null => {
    const hit = exact.get(exactKey(value))
    if (hit) return hit.url
    const l = loose.get(looseTeamKey(value))
    return l && l !== 'ambiguous' ? l.url : null
  }

  return (team) => {
    const raw = String(team ?? '').trim()
    if (!raw) return null
    const [value, ...fallbacks] = collegeLogoNameCandidates(raw)
    const direct = byName(value)
    if (direct) return direct
    if (/^\d+$/.test(value)) {
      const name = nameByRiId.get(value)
      return name ? byName(name) : null
    }
    for (const name of fallbacks) {
      const hit = byName(name)
      if (hit) return hit
    }
    return null
  }
}

export async function loadDraftPoolTeamLogoResolver(
  sport: string,
): Promise<(team: string | null | undefined) => string | null> {
  // Logos are decoration: no stored crests (or no table) leaves each entry's own logo in place and
  // must never fail the pool. A try, not only `.catch`, so a synchronous throw is caught too.
  let rows: TeamRow[] = []
  try {
    rows = await prisma.sportsTeam.findMany({
      where: { sport: String(sport).toUpperCase() },
      select: { externalId: true, name: true, shortName: true, city: true, logo: true, source: true },
      take: 5000,
    })
  } catch {
    rows = []
  }
  return buildTeamLogoResolver(rows)
}

/** Put the stored crest on each entry that has one; entries without a match keep what they had. */
export type SoccerClubName = SoccerClub
/** The shared club lookup (lib/soccer/soccerClubNames.ts): one naming for every surface. */
export { loadSoccerClubNames }

/**
 * 🛑 DISPLAY ONLY. A Rolling Insights soccer player's `team` is the club's numeric id ("17"), and the
 * board showed it as is. This names the club on what the board SHOWS — the display team and the
 * metadata affiliation — and leaves `entry.team` alone: it is what a pick, a roster and scoring carry,
 * and a value nothing else reads would be a silent change to all of them. Run after logos, which
 * already resolve the id.
 */
export function applySoccerClubNames(
  entries: NormalizedDraftEntry[],
  clubs: ReadonlyMap<string, SoccerClubName>,
): NormalizedDraftEntry[] {
  if (clubs.size === 0) return entries
  for (const entry of entries) {
    const id = String(entry.team ?? '').trim()
    if (!/^\d+$/.test(id)) continue
    const club = clubs.get(id)
    if (!club) continue
    const team = entry.display?.team
    if (team) {
      team.displayName = club.name
      team.abbreviation = club.shortName ?? club.name
    }
    const meta = entry.display?.metadata as { teamAffiliation?: string | null; teamAbbreviation?: string | null } | undefined
    if (meta) {
      meta.teamAffiliation = club.name
      meta.teamAbbreviation = club.shortName ?? club.name
    }
  }
  return entries
}

export function applyStoredTeamLogos(
  entries: NormalizedDraftEntry[],
  resolve: (team: string | null | undefined) => string | null,
  /** Crests for the league's college sport. Asked for college prospects only (see the end of this file). */
  resolveCollege: ((team: string | null | undefined) => string | null) | null = null,
): NormalizedDraftEntry[] {
  for (const entry of entries) {
    // A prospect's school is looked up under the college sport first. The draft sport's lookup stays
    // behind it, so passing `resolveCollege` can fill a blank crest but never take one away.
    const college = resolveCollege && isCollegeDraftEntry(entry) ? resolveCollege : null
    const url =
      (college ? college(entry.team) ?? college(entry.school) : null) ??
      resolve(entry.team) ??
      resolve(entry.display?.team?.displayName)
    if (!url) continue
    // A copy: `resolvePlayerAssets` hands out the object it caches, so mutating it in place would
    // rewrite the cache entry every other request reads.
    if (entry.display?.assets) {
      entry.display.assets = { ...entry.display.assets, teamLogoUrl: url, teamLogoFallbackUsed: false }
    }
    const team = entry.display?.team
    if (team) {
      team.logoUrl = url
      team.logoFallbackUsed = false
    }
  }
  return entries
}

/*
 * ── College prospects in a pro league's pool (devy, C2C) ─────────────────────────────────────────
 *
 * Every lookup above is keyed on ONE sport, and the pool passed the draft's. So in an NBA league
 * "Tennessee Volunteers" was matched against the thirty NBA clubs, and in an NFL league "Alabama"
 * against the NFL's. Neither can match. Measured on production 2026-12-23: 0 of 361 basketball
 * schools and 0 of 51 football schools resolved, so every prospect's avatar carried three letters
 * cut from his school's name ("UCO", "NOR", "ST.") where the crest belongs.
 *
 * The crests are stored, under the COLLEGE sport, in two places that spell a school differently:
 *   1. `SportsTeam` (the matcher above). CFBD's football school names match it: 51 of 51.
 *   2. The team identity tables, which keep each provider's own display name. ESPN's ("Tennessee
 *      Volunteers") is what the basketball prospect pool stores as `school`: 361 of 361 match exactly
 *      one team, 359 of them with a logo (5,518 of 5,552 prospects).
 * `SportsTeam` goes first, so a devy league shows the crest a college league's pool already shows
 * for the same school; the identity names are reached only on a miss.
 *
 * Step 2 is EXACT names only, like everything above. Cutting the mascot off word by word turns
 * "Texas A&M-Corpus Christi Islanders" into "Texas".
 */

type TeamLogoResolver = (team: string | null | undefined) => string | null

/** A college prospect in a pro league's pool: a devy row, or a C2C / merged-pool college row. */
export function isCollegeDraftEntry(entry: Pick<NormalizedDraftEntry, 'isDevy' | 'poolType'>): boolean {
  return entry.isDevy === true || entry.poolType === 'college'
}

export type SchoolNameRow = { teamId: string | null; name: string | null }
export type SchoolLogoRow = {
  teamId: string | null
  url: string | null
  isPrimary?: boolean | null
  fetchedAt?: Date | null
}

/**
 * School name → that team's stored logo, by exact name. Exported so it can be tested without a
 * database. A name two different teams carry resolves to nothing. A team's logo is its primary one,
 * else the most recently fetched: the order `teamImageStore.readPrimaryTeamImage` reads in.
 */
export function buildSchoolIdentityLogoResolver(
  names: readonly SchoolNameRow[],
  logos: readonly SchoolLogoRow[],
): TeamLogoResolver {
  const best = new Map<string, { url: string; primary: boolean; at: number }>()
  for (const row of logos) {
    const id = row.teamId?.trim()
    const url = row.url?.trim()
    if (!id || !url || !/^https?:\/\//i.test(url)) continue
    const next = { url, primary: row.isPrimary === true, at: row.fetchedAt instanceof Date ? row.fetchedAt.getTime() : 0 }
    const cur = best.get(id)
    if (!cur || (next.primary && !cur.primary) || (next.primary === cur.primary && next.at > cur.at)) best.set(id, next)
  }
  // null marks a name that two different teams carry.
  const teamByName = new Map<string, string | null>()
  for (const row of names) {
    const id = row.teamId?.trim()
    const key = exactKey(row.name)
    if (!id || !key) continue
    const cur = teamByName.get(key)
    if (cur === undefined) teamByName.set(key, id)
    else if (cur !== id) teamByName.set(key, null)
  }
  return (school) => {
    const key = exactKey(school)
    if (!key) return null
    const id = teamByName.get(key)
    return id ? best.get(id)?.url ?? null : null
  }
}

/** The identity tables' exact names for one sport, or null when they could not be read. */
async function loadSchoolIdentityLogoResolver(sportKey: string): Promise<TeamLogoResolver | null> {
  try {
    const [identities, teams, logos] = await Promise.all([
      prisma.teamProviderIdentity.findMany({
        where: { sportKey, teamId: { not: null }, displayName: { not: null } },
        select: { teamId: true, displayName: true },
        take: 5000,
      }),
      prisma.team.findMany({ where: { sportKey }, select: { id: true, canonicalName: true }, take: 5000 }),
      prisma.teamImage.findMany({
        where: { sportKey, imageType: TEAM_IMAGE_TYPE_LOGO, teamId: { not: null } },
        select: { teamId: true, url: true, isPrimary: true, fetchedAt: true },
        take: 5000,
      }),
    ])
    return buildSchoolIdentityLogoResolver(
      [
        ...identities.map((row) => ({ teamId: row.teamId, name: row.displayName })),
        ...teams.map((row) => ({ teamId: row.id, name: row.canonicalName })),
      ],
      logos,
    )
  } catch {
    return null
  }
}

const COLLEGE_LOGO_TTL_MS = 10 * 60 * 1000
type CollegeLogoCacheEntry = { at: number; resolver: Promise<TeamLogoResolver> }
const collegeLogoCache = new Map<string, CollegeLogoCacheEntry>()

/**
 * A resolver for one college sport's school crests ('NCAAF' or 'NCAAB'): stored `SportsTeam`
 * crests, then the identity tables' exact names. Cached for ten minutes per sport, because schools
 * and crests change a few times a year and every pool build of a devy league asks. A read that
 * failed is not kept. Never throws: a crest is decoration.
 */
export function loadCollegeSchoolLogoResolver(
  collegeSport: string,
  now: number = Date.now(),
): Promise<TeamLogoResolver> {
  const sportKey = String(collegeSport ?? '').trim().toUpperCase()
  const hit = collegeLogoCache.get(sportKey)
  if (hit && now - hit.at < COLLEGE_LOGO_TTL_MS) return hit.resolver
  const entry: CollegeLogoCacheEntry = { at: now, resolver: Promise.resolve(() => null) }
  const forget = () => {
    if (collegeLogoCache.get(sportKey) === entry) collegeLogoCache.delete(sportKey)
  }
  entry.resolver = (async (): Promise<TeamLogoResolver> => {
    const [stored, identity] = await Promise.all([
      loadDraftPoolTeamLogoResolver(sportKey),
      loadSchoolIdentityLogoResolver(sportKey),
    ])
    if (!identity) forget()
    return (school) => stored(school) ?? identity?.(school) ?? null
  })().catch((): TeamLogoResolver => {
    forget()
    return () => null
  })
  collegeLogoCache.set(sportKey, entry)
  return entry.resolver
}

/** Test seam: forget cached college resolvers. */
export function clearCollegeSchoolLogoCache(): void {
  collegeLogoCache.clear()
}
