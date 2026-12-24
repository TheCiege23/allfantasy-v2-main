import { reconcileCurrentProRows } from '@/lib/draft-room/currentProRoster'
import { loadPlayedThisSeasonIds } from '@/lib/draft-room/playedThisSeason'
/**
 * Resolves player pool by sport so leagues only load players for their sport.
 * Uses SportsPlayer and PlayerIdentityMap; draft room and waiver wire filter by league sport.
 *
 * Soccer: sport_type = SOCCER only. Positions: GKP/GK, DEF, MID, FWD (use options.position to filter). Soccer leagues load only soccer teams and players.
 * NFL IDP: same pool as NFL (sport_type = NFL). Include defensive players (DE, DT, LB, CB, S) in ingestion so they appear; use options.position (e.g. DE, DT, LB, CB, S) for position filter. Eligibility by slot uses PositionEligibilityResolver with formatType IDP.
 */
import { toImageUrl } from '@/lib/media/imageUrl'
import type { LeagueSport } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { SportType, PoolPlayerRecord } from './types'
import { leagueSportToSportType } from '@/lib/multi-sport/SportConfigResolver'
import { getTeamIdByAbbreviationMap } from './SportTeamMetadataRegistry'
import { formatNflTeamDefenseName } from '@/lib/redraft/teamDefenseIdentity'
import { cachedFetch, cacheKey } from '@/lib/api-cache'
import { dbFirstMode } from '@/lib/db-first-mode'
import { createTtlMemo } from '@/lib/ttl-memo'
import { filterPoolByCollegeScope, loadCollegeTeamConferences, loadLeagueCollegeScope } from '@/lib/college/collegeTeamConferences'
import { loadNcaabSeasonBoxes, type NcaabSeasonBoxes } from './ncaabSeasonBoxes'
import { currentNcaabSeasonYear, readEspnNcaabHeadshots } from '@/lib/espn/ncaabRosterSnapshot'
import { buildNcaabTransferPhotoIndex, ncaabPoolRowImage, ncaabPoolRowVerdict, ncaabProductionPerGame } from './ncaabPlayerPoolRules'
import { isDailyStatSport } from '@/lib/scoring-runtime/dailySportStatNormalization'
import { resolveCurrentInjuryDesignations } from '@/lib/injuries/currentInjuryDesignations'
import { buildPlayerKey, normalizeStoredPlayerKey } from '@/lib/adp/computeAllFantasyAdp'
import { normalizeTeamAbbrev } from '@/lib/team-abbrev'
import { mergeKnownYearsExp } from '@/lib/draft-room/nonNflRookieFields'
import { normalizeMatchName, sideOfBall } from '@/lib/player-match/verifiedNameMatch'
import { rowsDescribeSamePlayer, selectAuthoritativePlayerRow } from '@/lib/player-match/authoritativePlayerRow'
import { isSleeperPlaceholderName } from '@/lib/sleeper/placeholderPlayers'
import { isEspnProHeadshot } from '@/lib/espn/espnProHeadshots'

/**
 * In-process memos in front of the DB-backed cache. That cache saved CPU but not egress: the NFL
 * pool's row is 13 MB, and every HIT transferred all of it out of Neon (measured 2026-09-21 as
 * most of the project's network transfer). Same TTL as the DB cache, so staleness is unchanged.
 * Only non-empty results are memoised — the same never-cache-a-miss rule as the DB cache below.
 */
const poolTtlMs = () => dbFirstMode.draftPoolCacheTtlSeconds * 1000
const playerPoolMemo = createTtlMemo<PoolPlayerRecord[]>({ ttlMs: poolTtlMs, maxEntries: 64 })
const adpRankMemo = createTtlMemo<Map<string, number>>({ ttlMs: poolTtlMs, maxEntries: 16 })

/** The SportsPlayer columns this module reads. Everything else was fetched, cached and discarded. */
const POOL_PLAYER_SELECT = {
  id: true,
  name: true,
  position: true,
  team: true,
  teamId: true,
  status: true,
  dob: true,
  fetchedAt: true,
  expiresAt: true,
  sleeperId: true,
  externalId: true,
  age: true,
  imageUrl: true,
  // The jersey number: with the name, what matches a college basketball row to its ESPN roster entry.
  number: true,
  source: true,
  // `0` is a rookie, NULL is unknown — carried as `experience` for every sport (see nonNflRookieFields).
  yearsExp: true,
} as const

const SPORT_STR: Record<LeagueSport, string> = {
  NFL: 'NFL',
  NBA: 'NBA',
  MLB: 'MLB',
  NHL: 'NHL',
  NCAAF: 'NCAAF',
  NCAAB: 'NCAAB',
  SOCCER: 'SOCCER',
}

const NFL_IDP_GROUP_MAP: Record<string, string[]> = {
  OFFENSE: ['QB', 'RB', 'WR', 'TE', 'K', 'DST'],
  DL: ['DE', 'DT'],
  DB: ['CB', 'S'],
  IDP_FLEX: ['DE', 'DT', 'LB', 'CB', 'S'],
}

const NFL_IDP_POSITION_ALIASES: Record<string, string> = {
  EDGE: 'DE',
  OLB: 'LB',
  ILB: 'LB',
  MLB: 'LB',
  SS: 'S',
  FS: 'S',
  NT: 'DT',
}

const NFL_IDP_QUERY_EXPANSION: Record<string, string[]> = {
  DE: ['DE', 'EDGE'],
  DT: ['DT', 'NT'],
  LB: ['LB', 'OLB', 'ILB', 'MLB'],
  S: ['S', 'SS', 'FS'],
  CB: ['CB'],
}

function normalizeNflIdpPosition(position: string): string {
  return NFL_IDP_POSITION_ALIASES[position] ?? position
}

function normalizeNflGroupFilter(position: string): string {
  const compact = position.replace(/[\s-]+/g, '_').toUpperCase()
  if (compact === 'IDPFLEX') return 'IDP_FLEX'
  return compact
}

function expandNflIdpPositions(positions: string[]): string[] {
  const expanded = new Set<string>()
  for (const position of positions) {
    const canonical = normalizeNflIdpPosition(position)
    expanded.add(canonical)
    const aliases = NFL_IDP_QUERY_EXPANSION[canonical]
    if (aliases && aliases.length > 0) {
      for (const alias of aliases) expanded.add(alias)
    }
  }
  return [...expanded]
}

/**
 * 🛑 ROLLING INSIGHTS SENDS SOCCER POSITIONS AS WORDS, AND THE DRAFT ONLY ACCEPTS GKP / DEF / MID / FWD.
 * Measured on production 2026-11-27: of 4,331 Rolling Insights soccer players, 1,396 were "Defender",
 * 1,305 "Midfielder", 1,098 "Forward", 531 "Goalkeeper" and ONE "FWD". The draft's position filter
 * dropped every word-labelled row, so a new soccer league's pool held exactly one player (Viktor
 * Gyökeres, the one "FWD"). Only Rolling Insights rows reach a soccer pool (`scorableSoccerRowsOnly`).
 */
export const SOCCER_POSITION_WORDS: Readonly<Record<string, 'GKP' | 'DEF' | 'MID' | 'FWD'>> = {
  GK: 'GKP', GOALKEEPER: 'GKP', KEEPER: 'GKP',
  DEFENDER: 'DEF', DEFENCE: 'DEF', DEFENSE: 'DEF',
  MIDFIELDER: 'MID', MIDFIELD: 'MID',
  FORWARD: 'FWD', ATTACKER: 'FWD', STRIKER: 'FWD',
}

/**
 * 🛑 COLLEGE FOOTBALL: A ROW ITS OWN SOURCE MARKS INACTIVE IS A FORMER PLAYER, NOT A DRAFTABLE ONE.
 * Rolling Insights keeps every man who ever played as a row: measured on production 2026-11-27, 54,189
 * of its 69,338 NCAAF rows were "INACT" (14,991 "ACT"), beside CFBD's 7,158 current ones. The pool
 * query reads the table in NAME order and cuts at its limit, so a new college football league's pool
 * was 1,547 rows of which 462 started with "A", with a man listed once per school he ever played for
 * (A.J. Barner at Indiana and Michigan — now in the NFL) and none of them ranked. College basketball
 * already drops departed players (ncaabPlayerPoolRules.ts); this is football's equivalent. Only a
 * status the source itself wrote is read: a row with no status stays.
 */
export function isFormerCollegeFootballRow(sport: string, row: { source?: string | null; status?: string | null }): boolean {
  if (String(sport).trim().toUpperCase() !== 'NCAAF') return false
  const source = String(row.source ?? '').trim().toLowerCase()
  const status = String(row.status ?? '').trim().toUpperCase()
  if (!status) return false
  if (source === 'rolling_insights') return status === 'INACT'
  if (source === 'thesportsdb') return status !== 'ACTIVE'
  return false
}

export function normalizePoolPosition(sport: string, position: string | null): string {
  const raw = String(position ?? '').trim().toUpperCase()
  if (!raw) return ''
  if (sport === 'SOCCER') return SOCCER_POSITION_WORDS[raw] ?? raw
  if (sport === 'NFL') return normalizeNflIdpPosition(raw)
  return raw
}

function isHttpImage(url: string | null | undefined): boolean {
  return /^https?:\/\//i.test(String(url ?? '').trim())
}

function sourceRank(source: string | null | undefined): number {
  const s = String(source ?? '').trim().toLowerCase()
  // CFBD is the authoritative current-season source for NCAAF rosters, so a
  // fresh CFBD row should win dedup over a stale rolling_insights duplicate.
  if (s === 'cfbd') return 7
  if (s === 'thesportsdb') return 6
  if (s === 'clearsports') return 5
  if (s === 'api_sports' || s === 'api-sports') return 4
  if (s === 'rolling_insights') return 3
  if (s === 'sleeper') return 2
  if (s === 'backfill') return 1
  return 0
}

/**
 * Whether the id a draft hands out for this row can ever be SCORED.
 *
 * 🛑 A DAILY SPORT IS SCORED ONLY THROUGH A NUMERIC ROLLING INSIGHTS ID. Its game logs are keyed on
 * `PlayerIdentityMap.id`, reached from a roster id through `rollingInsightsId`
 * (`lib/redraft/rosterGameLogIdBridge.ts`) — which maps numeric ids and nothing else. A `tsdb_…`
 * id finds no game log, so a player drafted under it scores zero every week with no error; with
 * enough of them on starters a week never reaches the finalizer's coverage floor and the season
 * never advances. The tie-break below gave TheSportsDB rows (+60, and +100 for a photo) the win
 * over Rolling Insights rows (+30) for the same name, position and team.
 */
export function isScorablePoolId(
  sport: string,
  row: { sleeperId?: string | null; externalId?: string | null; source?: string | null },
): boolean {
  if (!isDailyStatSport(sport)) return true
  // 🛑 SOCCER: NUMERIC IS NOT ENOUGH. api_football ids are numeric too, in a DIFFERENT id space, and
  // the bridge reads any numeric id as a Rolling Insights one — measured on production 2026-09-28,
  // 110 of 737 api_football ids equal a DIFFERENT player's Rolling Insights id, so drafting one would
  // score someone else. Only a Rolling Insights row is scorable.
  if (String(sport).trim().toUpperCase() === 'SOCCER' && String(row.source ?? '').trim().toLowerCase() !== 'rolling_insights') {
    return false
  }
  return /^\d+$/.test(String(row.sleeperId ?? row.externalId ?? '').trim())
}

/**
 * 🛑 A SOCCER POOL IS ITS SCORABLE ROWS ONLY. No other sport's sources are this far apart: team,
 * position and name spellings differ across all three soccer sources, so the (name, position, team)
 * dedupe below never merges them and the tie-break above never fires. Measured on production
 * 2026-09-28, the SOCCER pool held 4,267 Rolling Insights players (all mapped to their game logs) plus
 * 677 TheSportsDB rows (unscorable, and including coaches, owners, a CEO and a chairman) and 736
 * api_football rows (unscorable or, for 110, scoring a different player) — 524 and 92 of them second
 * copies of a Rolling Insights player. So for soccer the unscorable rows are dropped, not out-ranked.
 *
 * Falls back to every row if no scorable row exists at all, so a missing Rolling Insights sync leaves a
 * draftable room rather than an empty one; that room could not score, which is today's state.
 */
export function scorableSoccerRowsOnly<T extends { sleeperId?: string | null; externalId?: string | null; source?: string | null }>(
  sport: string,
  rows: T[],
): T[] {
  if (String(sport).trim().toUpperCase() !== 'SOCCER') return rows
  const scorable = rows.filter((row) => isScorablePoolId(sport, row))
  return scorable.length > 0 ? scorable : rows
}

type PoolSourceRow = {
  name: string
  position: string | null
  team: string | null
  status: string | null
  sleeperId: string | null
  externalId: string | null
  imageUrl: string | null
  source: string | null
}

/**
 * 🛑 NFL: ONE ROW PER SLEEPER PLAYER, AND IT IS THE SLEEPER ROW (2026-10-12).
 *
 * The (name, position, team) de-dup below cannot merge a vendor row whose club is stale or spelled
 * differently, so on production the same man was listed two or three times: A.J. Brown as a backfill
 * "Philadelphia Eagles" row beside the Sleeper "New England Patriots" one; Kaytron Allen as Sleeper
 * MIA, Rolling Insights MIN and TheSportsDB WAS. Of 12,188 non-Sleeper NFL rows, 9,202 carry no
 * Sleeper id but share a name with exactly one Sleeper player; 5,614 of those sit beside a Sleeper
 * row with NO team (sampled: retired men — Janikowski, Alex Mack — the vendor holding the last club).
 *
 * So a vendor row collapses onto the Sleeper row it describes, and the Sleeper row speaks for the
 * group (`selectAuthoritativePlayerRow`: team never filled from a vendor). A vendor row describes a
 * Sleeper player when
 *   1. its own Sleeper stamp names a Sleeper row that agrees on name and position group; or
 *   2. it has no stamp, and the one Sleeper player of that name agrees on position group; or
 *   3. among same-name Sleeper players agreeing on position group, exactly one is on its club.
 * A stamp the named Sleeper row CONTRADICTS is void: TheSportsDB "Byron Murphy DT Seattle" carries
 * 5864, the Vikings CB, and lands by rule 3 on 11668, the Seattle DL. A stamp whose Sleeper row is
 * not in this query (a position filter can exclude it) cannot be judged and is left as it was.
 * Rule 2 does not ask for an agreeing club the way `vendorRowMayCarrySleeperId` does: that rule
 * decides whether to WRITE a stamp; here a stale vendor club is exactly the duplicate being removed,
 * and the club shown comes from Sleeper either way.
 *
 * The best photo in the group is still carried to the Sleeper row when it has none.
 */
function collapseNflRowsOntoSleeper<T extends PoolSourceRow>(rows: readonly T[]): T[] {
  const sleeperById = new Map<string, T>()
  const sleeperByName = new Map<string, T[]>()
  for (const row of rows) {
    const sid = String(row.sleeperId ?? '').trim().toLowerCase()
    if (row.source !== 'sleeper' || !sid) continue
    sleeperById.set(sid, row)
    const name = normalizeMatchName(row.name)
    if (!name) continue
    const bucket = sleeperByName.get(name)
    if (bucket) bucket.push(row)
    else sleeperByName.set(name, [row])
  }
  if (sleeperById.size === 0) return [...rows]

  const isSleeperRow = (row: T) =>
    row.source === 'sleeper' && sleeperById.get(String(row.sleeperId ?? '').trim().toLowerCase()) === row

  const sleeperRowFor = (row: T): T | null => {
    const stamp = String(row.sleeperId ?? '').trim().toLowerCase()
    if (stamp) {
      const stamped = sleeperById.get(stamp)
      if (!stamped) return null
      if (rowsDescribeSamePlayer(stamped, row)) return stamped
    }
    const namesakes = sleeperByName.get(normalizeMatchName(row.name)) ?? []
    const candidates = namesakes.filter((s) => rowsDescribeSamePlayer(s, row))
    if (candidates.length === 1 && namesakes.length === 1) return candidates[0]!
    const club = normalizeTeamAbbrev(row.team)
    if (!club || club === 'FA') return null
    const sameClub = candidates.filter((s) => normalizeTeamAbbrev(s.team) === club)
    return sameClub.length === 1 ? sameClub[0]! : null
  }

  const groups = new Map<T, T[]>()
  const collapsed = new Set<T>()
  const voidStamp = new Set<T>()
  for (const row of rows) {
    if (isSleeperRow(row)) {
      if (!groups.has(row)) groups.set(row, [row])
      continue
    }
    const target = sleeperRowFor(row)
    if (target) {
      const group = groups.get(target)
      if (group) group.push(row)
      else groups.set(target, [target, row])
      collapsed.add(row)
    } else if (row.sleeperId && sleeperById.has(String(row.sleeperId).trim().toLowerCase())) {
      voidStamp.add(row)
    }
  }

  const out: T[] = []
  for (const row of rows) {
    if (collapsed.has(row)) continue
    if (voidStamp.has(row)) {
      out.push({ ...row, sleeperId: null } as T)
      continue
    }
    const group = isSleeperRow(row) ? groups.get(row) : undefined
    if (!group || group.length === 1) {
      out.push(row)
      continue
    }
    const picked = selectAuthoritativePlayerRow(group)!
    let imageUrl = row.imageUrl
    if (!isHttpImage(imageUrl)) {
      let bestQuality = -1
      for (const member of group) {
        const quality = sportsPlayerQuality(member)
        if (isHttpImage(member.imageUrl) && quality > bestQuality) {
          bestQuality = quality
          imageUrl = member.imageUrl
        }
      }
    }
    // `status` stays Sleeper's: a vendor's "INACT" or a stale aggregator 'out' is not a roster status.
    out.push({ ...picked.row, status: row.status, imageUrl } as T)
  }
  return out
}

function sportsPlayerQuality(row: {
  imageUrl?: string | null
  sleeperId?: string | null
  source?: string | null
}): number {
  let score = 0
  if (isHttpImage(row.imageUrl)) score += 100
  // A current-team ESPN headshot (GAPS E-08) outranks any other photo: TheSportsDB keeps a traded player's old jersey.
  if (isEspnProHeadshot(row.imageUrl)) score += 200
  if (String(row.sleeperId ?? '').trim()) score += 50
  score += sourceRank(row.source) * 10
  return score
}

/**
 * Relevance for players with no ADP — every player outside NFL, whose sports have no ADP feed.
 *
 * Without it the no-ADP tier kept the table's alphabetical order and the caller's cut
 * (2,400–4,500 rows) fell on names from A to roughly D: NCAAF carries ~74,000 rows, NCAAB
 * ~18,000, MLB ~8,500. A player on a current team outranks a free agent, and one with a real
 * photo outranks one without — the photo sources (TheSportsDB, CFBD, API-Football) carry the
 * players people actually draft (CFBD's ~5,100 college football photos are its FBS rosters).
 * Ties keep alphabetical order (the sort is stable).
 *
 * A COLLEGE DEFENDER'S PHOTO DOES NOT COUNT. He has had one only since 2026-12-24, and thousands of
 * them tying with the offensive players would push those off every size-limited college list.
 */
export function rosteredPlayerSignal(
  row: { team?: string | null; imageUrl?: string | null; position?: string | null },
  sport?: string,
): number {
  const team = String(row.team ?? '').trim().toUpperCase()
  const onTeam = team !== '' && team !== 'FA' && team !== 'FREE AGENT' ? 2 : 0
  const photoCounts = !(sport === 'NCAAF' && sideOfBall(row.position) === 'D')
  return onTeam + (photoCounts && isHttpImage(row.imageUrl) ? 1 : 0)
}

/**
 * Real, provider-agnostic fantasy-relevance signal for pool selection priority
 * (Phase 27, refined Phase 28). Returns a Map of `playerKey` (the
 * `buildPlayerKey` shape, re-keyed from the stored key on read) to that
 * player's BEST (lowest/most-relevant) real `averageOverallPick` across all
 * league/scoring contexts -- deliberately broad, not scoped to one specific
 * league's exact settings, since the goal here is only "how fantasy-relevant
 * is this player," not "what is their ADP in this exact format."
 * `averageOverallPick` is a non-nullable schema field (verified this phase),
 * so every real ADP row always carries a usable rank. A player with multiple
 * snapshot rows (one per tracked context) is deliberately represented by
 * their single best real rank, not an average-of-averages -- a simple,
 * deterministic, real-data-only choice. Never throws: a query failure
 * degrades to an empty map, which makes the caller's sort a no-op (pure
 * alphabetical, matching pre-Phase-27 behavior) rather than a hard error.
 */
async function loadAdpRankByPlayerKey(sport: string): Promise<Map<string, number>> {
  const memoised = adpRankMemo.get(sport)
  if (memoised) return memoised
  try {
    // The minimum is taken in Postgres: one row per player instead of every snapshot row
    // (~58,000 for NFL, on every pool request), for the identical best-rank-per-key result.
    const rows = await prisma.allFantasyAdpSnapshot.groupBy({
      by: ['playerKey'],
      where: { sport },
      _min: { averageOverallPick: true },
    })
    // Stored keys are re-keyed to the suffix-insensitive `buildPlayerKey`; spelling variants of
    // one player (`james cook iii|rb`, `james cook|rb`) join this same best-rank minimum.
    const bestRankByKey = new Map<string, number>()
    for (const row of rows) {
      const best = row._min.averageOverallPick
      if (best == null) continue
      const key = normalizeStoredPlayerKey(row.playerKey)
      const prev = bestRankByKey.get(key)
      if (prev == null || best < prev) bestRankByKey.set(key, best)
    }
    if (bestRankByKey.size > 0) adpRankMemo.set(sport, bestRankByKey)
    return bestRankByKey
  } catch {
    return new Map()
  }
}

function normalizePositionFilter(sport: string, position?: string): string[] | null {
  const raw = position?.trim()
  if (!raw) return null
  const upper = raw.toUpperCase()
  if (sport === 'SOCCER' && (upper === 'GK' || upper === 'GKP')) return ['GK', 'GKP']
  if (sport === 'NFL') {
    const groupKey = normalizeNflGroupFilter(upper)
    if (NFL_IDP_GROUP_MAP[groupKey]) return NFL_IDP_GROUP_MAP[groupKey]
  }
  if (sport === 'NFL') return [normalizeNflIdpPosition(upper)]
  return [upper]
}

/**
 * Get player pool for a sport from SportsPlayer table (sport-scoped).
 *
 * Memoised in-process for the draft-pool TTL. Each call returns a deep copy, because callers
 * receive a mutable array of mutable records and a shared cached instance would let one request's
 * edits leak into the next.
 */
export async function getPlayerPoolForSport(
  sportType: SportType | LeagueSport | string,
  options?: { limit?: number; teamId?: string; position?: string; currentRosterOnly?: boolean }
): Promise<PoolPlayerRecord[]> {
  const memoKey = JSON.stringify([
    normalizeSport(sportType),
    options?.limit ?? null,
    options?.teamId?.trim() || null,
    options?.position?.trim() || null,
    options?.currentRosterOnly === true,
  ])
  const memoised = playerPoolMemo.get(memoKey)
  if (memoised) return structuredClone(memoised)

  const pool = await buildPlayerPoolForSport(sportType, options)
  if (pool.length > 0) playerPoolMemo.set(memoKey, structuredClone(pool))
  return pool
}

/**
 * 🛑 `injury_status` IS THE INJURY FEED'S CURRENT DESIGNATION, NOT `SportsPlayer.status` (2026-10-11).
 * That column is Sleeper's ROSTER status on Sleeper's rows ("Active" for an Out player), Rolling
 * Insights' "ACT"/"INACT" on its own, and on some provider rows an 'out' that `PlayerStatusAggregator`
 * wrote and nothing clears — so the waiver badges and the "injured" filter missed every
 * Out/Questionable/Doubtful player and kept flagging some who had long recovered. A Sleeper roster
 * absence ("Injured Reserve") still counts when no fresh feed fact says otherwise. One batched read
 * for the whole pool, inside the pool's own memo TTL. `status` keeps the raw roster value.
 */
async function buildPlayerPoolForSport(
  sportType: SportType | LeagueSport | string,
  options?: { limit?: number; teamId?: string; position?: string; currentRosterOnly?: boolean }
): Promise<PoolPlayerRecord[]> {
  const rosterStatusById = new Map<string, string | null>()
  const pool = await buildPlayerPoolRecords(sportType, options, rosterStatusById)
  const lookups = pool.filter((p) => p.metadata?.source !== 'synthetic_team_defense')
  if (lookups.length === 0) return pool
  const designations = await resolveCurrentInjuryDesignations({
    sport: normalizeSport(sportType),
    players: lookups.map((p) => ({
      key: p.player_id,
      name: p.full_name,
      team: p.team ?? p.team_abbreviation ?? null,
      position: p.position,
      rosterStatus: rosterStatusById.get(p.player_id) ?? null,
    })),
  })
  for (const p of pool) p.injury_status = designations.get(p.player_id)?.status ?? null
  return pool
}

async function buildPlayerPoolRecords(
  sportType: SportType | LeagueSport | string,
  options: { limit?: number; teamId?: string; position?: string; currentRosterOnly?: boolean } | undefined,
  rosterStatusById: Map<string, string | null>,
): Promise<PoolPlayerRecord[]> {
  const sport = normalizeSport(sportType)
  const teamIdByAbbrev = getTeamIdByAbbreviationMap(sport)
  const normalizedPositions = normalizePositionFilter(sport, options?.position)
  const dbPositionFilters =
    sport === 'NFL' && normalizedPositions
      ? expandNflIdpPositions(normalizedPositions)
      : normalizedPositions
  const where: {
    sport: string
    team?: string
    position?: string
    OR?: Array<{ position: string }>
  } = { sport }
  if (options?.teamId?.trim()) where.team = options.teamId.trim()
  if (dbPositionFilters && dbPositionFilters.length === 1) {
    where.position = dbPositionFilters[0]
  } else if (dbPositionFilters && dbPositionFilters.length > 1) {
    where.OR = dbPositionFilters.map((p) => ({ position: p }))
  }

  const requestedTake = options?.limit ?? 2000

  // Phase 26 fix: do NOT cap raw rows at requestedTake before dedup. SportsPlayer
  // has heavy cross-source duplication (measured in production: 17,257 raw NFL
  // rows for only 12,004 distinct names, across up to 7 known import sources --
  // see sourceRank() below). An alphabetically-ordered `take` applied BEFORE
  // dedup can be entirely consumed by duplicate rows for names sharing an early
  // alphabetical range, silently excluding the majority of the real roster
  // (measured: a take:800 query never advanced past "Anthony Jones"). Fetch all
  // matching rows instead, dedupe fully, then apply the requested limit to the
  // deduplicated, distinct-player result below. All real sport row counts are
  // bounded (largest measured: NCAAF at ~45,000 rows) -- a safe volume for a
  // single query.
  //
  // ⚠ CACHED (2026-09-04): this unbounded, no-select findMany was measured via
  // pg_stat_statements firing ~2000 times in 15 minutes (several/sec, sustained)
  // with zero caching -- the dominant, continuous load on a shared 2-CU Neon
  // compute, and a plausible direct cause of unrelated requests (e.g. /admin)
  // occasionally stalling for 8-12s. `where` has at most a few dozen distinct
  // shapes in practice (7 sports x optional team/position), so a short TTL
  // collapses the sustained call rate into a handful of DB reads per window.
  // Uses the same AF_DRAFT_POOL_CACHE_TTL_SECONDS convention as the sibling
  // draft-pool caches (mock-draft-pool-cache.ts, specialty-draft-pool-cache.ts,
  // ensureDraftPoolReady.ts) rather than inventing a new knob. DB-backed (not
  // in-memory): this process's memory usage is already under separate watch,
  // and a DB-backed cache still turns a multi-thousand-row scan+sort into a
  // single indexed lookup on a hit. Safe to round-trip through JSON here only
  // because nothing below reads a Date-typed field off `rows` -- only name,
  // position, team, id, teamId, status, sleeperId, externalId, age, imageUrl.
  //
  // ⚠ NEVER CACHE AN EMPTY RESULT, per this repo's weather-geocode precedent:
  // writing a miss turns one transient gap into a long-lived wrong answer for
  // everyone on this key until the TTL expires -- here, an empty draft room and
  // waiver wire for up to draftPoolCacheTtlSeconds where today it self-heals on
  // the next request.
  //
  // 🛑 AND AN EMPTY-CHECK IS NECESSARY BUT NOT SUFFICIENT -- MEASURED, NOT
  // ASSUMED. The dangerous window is a by-SOURCE delete, which leaves the pool
  // POPULATED BUT INCOMPLETE, and `length > 0` waves that straight through.
  // Every sport carries rows from 2-6 sources (production, 2026-09-04), and the
  // largest single source is a large fraction of its sport:
  //     NFL    sleeper           11,960 rows  49.6% of the sport
  //     NCAAF  rolling_insights  68,642 rows  92.9% of the sport
  // So a single-source delete window would cache a half-empty NFL pool, or a
  // 7%-complete NCAAF one, and `length > 0` would not notice.
  //
  // A minimum-count guard is NOT the fix: this function is called with team and
  // position filters whose legitimate results are genuinely small (one NFL team's
  // kickers is a handful of rows), so any threshold that catches a half-deleted
  // pool would also reject real narrow queries.
  //
  // WHAT MAKES THIS SAFE TODAY IS A PRECONDITION, SO STATE IT RATHER THAN IMPLY
  // IT: no scheduled writer performs a by-source delete-then-recreate against
  // this table. The one writer shaped that way, SleeperPlayerSeedService
  // (deleteMany({sport, source}) then createMany, not in a transaction), has no
  // caller at all -- no route, no cron, no script -- and
  // __tests__/sleeper-player-row-refresh.test.ts exists to pin that, along with
  // why it was never given one. The scheduled path (refreshSleeperPlayerRows)
  // upserts per row and has its own test asserting its source never contains
  // sportsPlayer.deleteMany. scripts/refresh-ncaaf-pool-cfbd.ts prunes by source
  // only AFTER its upsert loop, and is not wired to any schedule.
  //
  // ⚠ IF THAT PRECONDITION EVER BREAKS -- if anyone gives a by-source
  // delete-then-recreate writer a scheduled caller -- this cache must be
  // revisited at the same time: make that writer transactional, or have it
  // invalidate this key, or the pool it half-deletes gets frozen here for a full
  // TTL. The empty guard below does not cover that case and is not meant to.
  const cachedRows = await cachedFetch(
    cacheKey('sportsPlayerPoolV2', where),
    dbFirstMode.draftPoolCacheTtlSeconds,
    () => prisma.sportsPlayer.findMany({
      where,
      orderBy: { name: 'asc' },
      select: POOL_PLAYER_SELECT,
    }),
    (result) => result.length > 0,
  )
  // Sleeper's placeholder entries ("Duplicate Player", "Player Invalid") are not players; they
  // never reach a draft pool or waiver wire. After the cache, so the cached set stays the table.
  const rows = cachedRows.filter((row) => !isSleeperPlaceholderName(row.name) && !isFormerCollegeFootballRow(sport, row))

  // De-dupe by (name, position, team), preferring rows that have real image URLs
  // and explicit sleeper IDs. Some imports write duplicate players across sources,
  // and a low-quality duplicate can otherwise shadow a better row.
  //
  // A scorable id wins before any quality signal (see `isScorablePoolId`), and the photo is not
  // lost with the row it came on: the best image among a player's duplicates is carried to the
  // row that won.
  // Filtered here, after the cache, so the cached row set stays the whole table for every caller.
  const isNfl = sport === 'NFL'
  /*
   * College basketball (ncaabPlayerPoolRules.ts): departed players leave the pool, a row's photo
   * is ESPN's or none, and this season's production decides who a size-limited pool keeps. A
   * failed box-score read changes nothing but the photos.
   */
  const isNcaab = sport === 'NCAAB'
  const ncaabBoxes: NcaabSeasonBoxes | null = isNcaab
    ? await loadNcaabSeasonBoxes().catch((err) => {
        console.warn('[player-pool] NCAAB box scores unavailable:', err instanceof Error ? err.message : String(err))
        return null
      })
    : null
  const ncaabPlayed = ncaabBoxes?.season != null
    ? new Set([...ncaabBoxes.byRiId].flatMap(([riId, lines]) => (lines.current ? [riId] : [])))
    : null
  const ncaabPhotoOnlyIds = new Set<string>()
  // A player's ESPN photo, found by ESPN id through his current ESPN roster entry (buildNcaabTransferPhotoIndex).
  // The photo comes from a stored row (a transfer's old school) OR from ESPN's own roster snapshot: measured on
  // production 2026-11-28, ESPN sent a photo for 5,278 of 5,526 roster athletes, yet 284 of a 3,977-player pool
  // showed a placeholder because only photos already on a vendor row were looked up. A failed read carries
  // nothing: the pool keeps what it had.
  const ncaabTransferPhoto = isNcaab
    ? await (async () => {
        const now = new Date()
        const [roster, snapshotPhotos] = await Promise.all([
          prisma.devyPlayer
            .findMany({ where: { sport: 'NCAAB', source: 'espn_ncaab_roster' }, select: { id: true, name: true, jerseyNumber: true } })
            .catch(() => []),
          readEspnNcaabHeadshots(prisma, currentNcaabSeasonYear(now), now).catch(() => new Map<string, string>()),
        ])
        return buildNcaabTransferPhotoIndex({
          roster,
          storedImageUrls: [...rows.map((row) => row.imageUrl), ...snapshotPhotos.values()],
        })
      })()
    : null
  const ncaabRows = isNcaab
    ? rows.flatMap((row) => {
        const verdict = ncaabPoolRowVerdict(row, ncaabPlayed)
        if (verdict === 'drop') return []
        if (verdict === 'photo_only') ncaabPhotoOnlyIds.add(row.id)
        const own = ncaabPoolRowImage(row.imageUrl)
        const carried = !own && verdict === 'keep' ? ncaabTransferPhoto?.(row as { name?: string | null; number?: number | null }) ?? null : null
        return [{ ...row, imageUrl: own ?? carried }]
      })
    : null
  const sourceRows = isNfl ? collapseNflRowsOntoSleeper(rows) : ncaabRows ?? scorableSoccerRowsOnly(sport, rows)
  // Who has played this season, for the current-roster filter. A failed read is "no such evidence":
  // the pool is then what it was before this evidence existed, never an error.
  const playedThisSeason = options?.currentRosterOnly === true
    ? await loadPlayedThisSeasonIds(sport).catch(() => new Set<string>())
    : new Set<string>()
  const poolRows = reconcileCurrentProRows(sport, sourceRows, rows, options?.currentRosterOnly === true, Date.now(), playedThisSeason)
  // NFL keys on the club CODE, so the vendor rows left over after the collapse still merge across
  // "PHI" / "Philadelphia Eagles"; other sports' team strings are not NFL clubs and stay as they are.
  const teamKeyOf = (team: string | null) =>
    (isNfl ? normalizeTeamAbbrev(team) : String(team ?? '').trim().toUpperCase()) ?? ''
  // College defenders: CFBD says "DL" where Rolling Insights says "DE", so one man would be listed twice.
  const positionKeyOf = (position: string | null) =>
    sport === 'NCAAF' && sideOfBall(position) === 'D' ? 'DEFENDER' : String(position ?? '').trim().toUpperCase()
  // NFL: the Sleeper row speaks for its key; no photo or source rank outranks it.
  const isAuthoritative = (row: { source?: string | null }) => isNfl && row.source === 'sleeper'
  const bestByKey = new Map<string, (typeof rows)[number]>()
  const bestImageByKey = new Map<string, { url: string; quality: number }>()
  // Experience is carried like the photo: the winning duplicate may be the one source that lacks it.
  const yearsExpValuesByKey = new Map<string, unknown[]>()
  for (const row of poolRows) {
    const key = `${String(row.name ?? '').trim().toLowerCase()}|${positionKeyOf(row.position)}|${teamKeyOf(row.team)}`
    const ye = (row as { yearsExp?: number | null }).yearsExp
    if (ye != null) yearsExpValuesByKey.set(key, [...(yearsExpValuesByKey.get(key) ?? []), ye])
    const quality = sportsPlayerQuality(row)
    if (isHttpImage(row.imageUrl) && quality > (bestImageByKey.get(key)?.quality ?? -1)) {
      bestImageByKey.set(key, { url: String(row.imageUrl), quality })
    }
    // Its photo was offered above; the row itself is never a player the pool offers.
    if (ncaabPhotoOnlyIds.has(row.id)) continue
    const current = bestByKey.get(key)
    const rowScorable = isScorablePoolId(sport, row)
    const currentScorable = current ? isScorablePoolId(sport, current) : false
    const rowAuthoritative = isAuthoritative(row)
    const currentAuthoritative = current ? isAuthoritative(current) : false
    if (
      !current ||
      (rowAuthoritative && !currentAuthoritative) ||
      (rowAuthoritative === currentAuthoritative &&
        ((rowScorable && !currentScorable) ||
          (rowScorable === currentScorable && quality > sportsPlayerQuality(current))))
    ) {
      bestByKey.set(key, row)
    }
  }
  for (const [key, row] of bestByKey) {
    const image = bestImageByKey.get(key)
    const withImage = image && !isHttpImage(row.imageUrl) ? { ...row, imageUrl: image.url } : row
    const knownValues = yearsExpValuesByKey.get(key)
    bestByKey.set(key, knownValues ? { ...withImage, yearsExp: mergeKnownYearsExp(knownValues) } : withImage)
  }

  // Phase 27 fix: alphabetical order alone is not a fantasy-relevance signal.
  // Measured in production: with 12,004 distinct NFL names and a limit of 800,
  // the pool never reached past "Arjen Colquhoun" -- real, ADP-tracked stars
  // (Saquon Barkley, Justin Jefferson, etc.) never appeared, regardless of
  // dedup correctness (Phase 26 fixed dedup; this fixes selection). Prioritize
  // players with a real AllFantasy ADP entry (AllFantasy's own aggregated,
  // provider-agnostic signal -- not tied to Sleeper/ESPN/any single provider)
  // ahead of players without one.
  //
  // Phase 28 refinement: Phase 27's alphabetical tiebreak WITHIN the ADP tier
  // itself could still exclude a real top-ADP late-alphabet star at a
  // constrained limit (measured: Saquon Barkley excluded at limit:250, a real
  // Waiver-shaped call, while lower-relevance early-alphabet ADP players filled
  // the budget first). Now sorts the ADP tier by real ADP rank (best/lowest
  // averageOverallPick first) instead of alphabetically. Tier 2 (no ADP entry)
  // still falls back to alphabetical order -- both as the tiebreak within Tier 1
  // (ties on identical rank preserve insertion/alphabetical order, since sort
  // is stable) and as the complete fallback when a sport has no ADP data at all.
  const adpRankByKey = await loadAdpRankByPlayerKey(sport)
  const dedupedRows = [...bestByKey.values()]
    .sort((a, b) => {
      if (ncaabBoxes) {
        const aProduction = ncaabProductionPerGame(ncaabBoxes.byRiId.get(String(a.externalId ?? ''))?.current?.rates)
        const bProduction = ncaabProductionPerGame(ncaabBoxes.byRiId.get(String(b.externalId ?? ''))?.current?.rates)
        if (aProduction !== bProduction) return bProduction - aProduction
      }
      const aRank = adpRankByKey.get(buildPlayerKey(String(a.name ?? ''), a.position))
      const bRank = adpRankByKey.get(buildPlayerKey(String(b.name ?? ''), b.position))
      if (aRank === undefined && bRank === undefined) return rosteredPlayerSignal(b, sport) - rosteredPlayerSignal(a, sport)
      if (aRank === undefined) return 1
      if (bRank === undefined) return -1
      return aRank - bRank
    })
    .slice(0, requestedTake)

  for (const r of dedupedRows) rosterStatusById.set(r.id, r.source === 'sleeper' ? r.status ?? null : null)

  /*
   * 🛑 NFL `SportsPlayer.team` IS A DISPLAY NAME ("Arizona Cardinals") SINCE THE SLEEPER WRITER
   * MOVED TO IT (refreshSleeperPlayerRows, 2026-09-06); the club map is keyed on codes. Measured
   * 2026-10-12: 0 of 24,148 NFL rows carry a code-shaped team outside 9 backfill rows. So every
   * `team_id` lookup missed, and `team_abbreviation` carried the display name to consumers that
   * key on a code (the waiver pool's bye-week map, the draft room's ADP team match). NFL gets the
   * code; `team` keeps the stored value. A team that is no NFL club (none, "FA") passes through.
   */
  const clubCodeOf = (team: string | null): string | null => {
    if (!isNfl) return team ? team.toUpperCase() : null
    const code = normalizeTeamAbbrev(team)
    return code && teamIdByAbbrev.has(code) ? code : null
  }
  /*
   * 🛑 NFL `external_source_id` IS THE SLEEPER ID OR A PREFIXED PROVIDER ID, NEVER A BARE VENDOR
   * NUMBER. It used to be `sleeperId ?? externalId`, and a Rolling Insights row with no Sleeper id
   * put its RI number there — in Sleeper's range: A.J. Brown's backfill row carried 4876, which is
   * Sleeper's id for Bradley Northnagel (LS). Measured 2026-10-12: 7,340 unstamped vendor NFL rows had a numeric
   * externalId equal to SOME Sleeper id, so the waiver route's rostered filter hid (or showed) the
   * wrong player and every `external_source_id ?? player_id` draft consumer stored a Sleeper-looking
   * number for him. The numeric id is dropped and consumers fall back to `player_id`, the rule the
   * draft room already applies (`nflPoolRowIdResolver`). `tsdb_…` / `name:…` ids cannot collide and
   * are kept, so ids already stored from them still match.
   */
  const externalSourceIdOf = (r: { sleeperId: string | null; externalId: string | null }): string | null => {
    if (r.sleeperId) return r.sleeperId
    if (!isNfl) return r.externalId ?? null
    const ext = String(r.externalId ?? '').trim()
    return ext === '' || /^\d+$/.test(ext) ? null : ext
  }

  const primary = dedupedRows.map((r) => ({
    team_abbreviation: isNfl ? clubCodeOf(r.team) ?? r.team ?? null : r.team ?? null,
    player_id: r.id,
    sport_type: sport as SportType,
    league_variant: null,
    team_id:
      r.teamId ??
      (r.team ? teamIdByAbbrev.get(clubCodeOf(r.team) ?? '') ?? null : null),
    team: r.team ?? null,
    full_name: r.name,
    position: normalizePoolPosition(sport, r.position),
    status: r.status ?? null,
    injury_status: null as string | null, // filled from the injury feed by buildPlayerPoolForSport
    external_source_id: externalSourceIdOf(r),
    // Kept SEPARATE from `external_source_id`: outside NFL that is still the coalesce above and so
    // cannot tell a Sleeper id from a provider id that merely looks like one.
    sleeper_id: r.sleeperId ?? null,
    age: r.age ?? null,
    experience: (r as { yearsExp?: number | null }).yearsExp ?? null,
    secondary_positions: [],
    metadata: { source: r.source },
    image_url: toImageUrl((r as { imageUrl?: string | null }).imageUrl),
  }))

  const IDP_INDIVIDUAL_POSITIONS = new Set(['DE', 'DT', 'LB', 'CB', 'S'])
  const isIdpOnlyFilter =
    normalizedPositions !== null &&
    normalizedPositions.every((p) => IDP_INDIVIDUAL_POSITIONS.has(p) || p === 'IDP_FLEX')

  if (sport === 'NFL' && !isIdpOnlyFilter) {
    // Normalized, because the Sleeper DEF row's team is "Arizona Cardinals": compared raw it never
    // matched "ARI", and every club got a synthetic `nfl:def:ARI` beside the real one — two of each
    // defense, and one still "available" in a league that rostered Sleeper's ARI.
    const existingDefTeams = new Set(
      primary
        .filter((p) => ['DEF', 'DST'].includes(String(p.position ?? '').trim().toUpperCase()))
        .map((p) => normalizeTeamAbbrev(p.team_abbreviation ?? p.team) ?? '')
        .filter(Boolean),
    )
    for (const [abbr, teamId] of teamIdByAbbrev.entries()) {
      if (existingDefTeams.has(abbr)) continue
      primary.push({
        team_abbreviation: abbr,
        player_id: `nfl:def:${abbr}`,
        sport_type: sport as SportType,
        league_variant: null,
        team_id: teamId ?? null,
        team: abbr,
        full_name: formatNflTeamDefenseName(abbr),
        position: 'DEF',
        status: null,
        injury_status: null,
        external_source_id: `nfl:def:${abbr}`,
        // Synthetic team defense — Sleeper has no player id for it.
        sleeper_id: null,
        age: null,
        experience: null,
        secondary_positions: [],
        metadata: { source: 'synthetic_team_defense' },
        image_url: null,
      })
    }
  }

  const limit = requestedTake
  const canFallbackIdpFromIdentity =
    sport === 'NFL' &&
    (normalizedPositions == null ||
      normalizedPositions.some((p) => IDP_INDIVIDUAL_POSITIONS.has(p) || p === 'IDP_FLEX'))

  if (options?.currentRosterOnly || !canFallbackIdpFromIdentity || primary.length >= limit) {
    return primary
  }

  const remaining = Math.max(0, limit - primary.length)
  if (remaining === 0) return primary

  const identityWhere: {
    sport: string
    position?: { in: string[] }
    currentTeam?: string
  } = { sport }
  if (normalizedPositions && normalizedPositions.length > 0) {
    identityWhere.position = {
      in: sport === 'NFL' ? expandNflIdpPositions(normalizedPositions) : normalizedPositions,
    }
  } else {
    identityWhere.position = { in: expandNflIdpPositions(['DE', 'DT', 'LB', 'CB', 'S']) }
  }
  if (options?.teamId?.trim()) identityWhere.currentTeam = options.teamId.trim()

  const identityRows = await prisma.playerIdentityMap.findMany({
    where: identityWhere,
    take: remaining,
    orderBy: { canonicalName: 'asc' },
  })

  const existingExternalIds = new Set(primary.map((p) => String(p.external_source_id ?? '')))
  const existingKeys = new Set(primary.map((p) => `${p.full_name.toLowerCase()}::${p.position.toUpperCase()}`))
  for (const row of identityRows) {
    const externalId = row.sleeperId ?? row.apiSportsId ?? row.fantasyCalcId ?? row.id
    const position = normalizePoolPosition(sport, row.position ?? null)
    const fullName = row.canonicalName
    if (!fullName || !position) continue
    if (existingExternalIds.has(String(externalId))) continue
    const dedupeKey = `${fullName.toLowerCase()}::${position}`
    if (existingKeys.has(dedupeKey)) continue

    const abbr = row.currentTeam?.toUpperCase() ?? null
    primary.push({
      team_abbreviation: abbr,
      player_id: row.id,
      sport_type: sport as SportType,
      league_variant: null,
      team_id: abbr ? teamIdByAbbrev.get(abbr) ?? null : null,
      team: abbr,
      full_name: fullName,
      position,
      status: row.status ?? null,
      injury_status: null, // filled from the injury feed by buildPlayerPoolForSport
      external_source_id: String(externalId),
      // `externalId` above falls back through apiSports/fantasyCalc/row id, so only
      // the Sleeper column answers "is this addressable by the NFL scoring path".
      sleeper_id: row.sleeperId ?? null,
      age: null,
      experience: null,
      secondary_positions: [],
      image_url: null,
      metadata: { source: 'identity_fallback' },
    })
    existingExternalIds.add(String(externalId))
    existingKeys.add(dedupeKey)
    if (primary.length >= limit) break
  }

  return primary
}

/**
 * Get player pool for a league (sport = league.sport). Use for draft room and waiver pool.
 * For NFL IDP leagues, pass same leagueSport (NFL); pool includes all NFL players when no position filter; use options.position to filter by DE, DT, LB, CB, S when needed.
 */
export async function getPlayerPoolForLeague(
  leagueId: string,
  leagueSport: LeagueSport,
  options?: { limit?: number; teamId?: string; position?: string; currentRosterOnly?: boolean }
): Promise<PoolPlayerRecord[]> {
  const sportType = leagueSportToSportType(leagueSport)
  const sportStr = SPORT_STR[leagueSport] ?? sportType
  /*
   * A college league can draft from a subset of schools (Power 4, Group of 6, FBS only, or the
   * commissioner's conferences: lib/college/conferenceScope.ts). Filtering here covers the draft room,
   * autopick and the waiver wire at once. The limit is applied AFTER the filter: limiting first would
   * take the best N players from every school and leave a Big Ten + SEC league a fraction of them.
   * An unreadable setting drafts from every school rather than failing the pool.
   */
  const scoped = await loadLeagueCollegeScope(leagueId, String(sportStr)).catch(() => null)
  if (!scoped) return getPlayerPoolForSport(sportStr, options)
  const { limit, ...rest } = options ?? {}
  const [pool, index] = await Promise.all([
    getPlayerPoolForSport(sportStr, rest),
    loadCollegeTeamConferences(scoped.sport),
  ])
  const inScope = filterPoolByCollegeScope(pool, scoped.sport, scoped.scope, index)
  return limit != null && limit > 0 ? inScope.slice(0, limit) : inScope
}

/**
 * Check if a player belongs to a given sport (by SportsPlayer or PlayerIdentityMap).
 */
export async function isPlayerInSportPool(
  playerIdOrExternalId: string,
  sportType: SportType | LeagueSport | string
): Promise<boolean> {
  const sport = normalizeSport(sportType)
  const bySports = await prisma.sportsPlayer.findFirst({
    where: {
      sport,
      OR: [{ id: playerIdOrExternalId }, { externalId: playerIdOrExternalId }, { sleeperId: playerIdOrExternalId }],
    },
  })
  if (bySports) return true
  const byIdentity = await prisma.playerIdentityMap.findFirst({
    where: {
      sport,
      OR: [
        { sleeperId: playerIdOrExternalId },
        { fantasyCalcId: playerIdOrExternalId },
        { apiSportsId: playerIdOrExternalId },
      ],
    },
  })
  return !!byIdentity
}

function normalizeSport(s: SportType | LeagueSport | string): string {
  if (typeof s !== 'string') return (s as string).toString()
  return s.toUpperCase()
}
