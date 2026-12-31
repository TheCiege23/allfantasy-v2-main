import 'server-only'

import { prisma } from '@/lib/prisma'
import { normalizePlayerName } from '@/lib/player-identity/playerIdentityResolution'
import { CURRENT_PROJECTION_FIRST, currentProjectionSeason } from './currentProjectionSeason'

/**
 * DB-first read layer for `AFProjectionSnapshot` — the LIST shape.
 *
 * ── WHY THIS IS NOT `loadAfProjectionRows` ─────────────────────────────────────────────────
 * That one answers "what are these specific players projected for", keyed on a set of ids for the
 * trade path. This answers "who is projected highest in this sport right now", which is a
 * different query with different ordering and its own dedupe. Sharing would mean one function
 * with two unrelated modes; the DEDUPE RULE is what actually matters and it is stated once here
 * and matches that reader exactly.
 *
 * ── 🛑 ONE PLAYER HOLDS SEVERAL ROWS, AND PICKING THE WRONG ONE IS SILENT ──────────────────
 * The unique key is `${playerId}|${season}|${week ?? 'w'}|${eventId ?? 'none'}`, so a player has a
 * season-long baseline row (`week: null`) AND a row per scored week. Rendering all of them shows
 * the same player five times at five numbers; picking arbitrarily shows a stale week as though it
 * were current. Week-scoped first, then freshest — the same order `loadAfProjectionRows` uses.
 *
 * ── 🛑 TWO DIFFERENT UNITS LIVE IN THIS TABLE ──────────────────────────────────────────────
 * `afProjection` is PER GAME. `rosProjection` is REST OF SEASON. Confusing them understates a
 * player by roughly the number of weeks remaining — the exact 17× error the whole projections
 * audit began with. They are returned as separate named fields and a consumer that renders them
 * in one column is reintroducing that bug.
 */

export interface AfProjectionListRow {
  playerId: string
  playerName: string
  position: string
  sport: string
  season: number
  /** The week this row is scoped to, or null for the season-long baseline. */
  week: number | null
  /** PER GAME. */
  afProjection: number
  /** The projection before weather. Per game, same unit as `afProjection`. */
  baselineProjection: number
  /**
   * Points weather moved it by.
   *
   * 🛑 ZERO DOES NOT MEAN "CONSIDERED, NO CHANGE" — READ `weatherConsidered` FOR THAT. This comment
   * previously said it did, and that was false for effectively every row: the scheduled engine
   * (`writeAfProjectionSnapshots.ts`) writes `weatherAdjustment: 0` with no weather layer at all,
   * and says so honestly at its own write site. Only the readers claimed otherwise, and Chimmy
   * turned this line into a sentence users saw — "weather was considered and moved it by nothing".
   *
   * A 0 here means one of two things and by itself cannot distinguish them: nothing looked, or
   * something looked and found no effect.
   */
  weatherAdjustment: number
  /**
   * Whether a weather lookup genuinely happened for this row.
   *
   * True only when `weatherCacheId` is set, which `lib/weather/afProjectionService.ts` writes with
   * the cache key of the forecast it used. False means no weather has ever been applied — the state
   * of every row the scheduled engine writes, which today is nearly all of them.
   *
   * ⚠ Surfaces must not narrate weather off `isOutdoorGame`. That column defaults to `true` and is
   * written `false` by exactly one unrelated service, so it says "this is probably outdoors", never
   * "we checked the forecast".
   */
  weatherConsidered: boolean
  /**
   * REST OF SEASON, or null when it was never computed.
   *
   * 🛑 NULL MUST NOT RENDER AS 0. Zero is a real claim — "this player will score nothing" — and
   * the value engine acts on it. The census found this null on all 19,556 rows before the writer
   * was fixed, so a surface that shows `0` here would have told every manager their whole league
   * was worthless.
   */
  rosProjection: number | null
  /** Weeks `rosProjection` covers. Without it a LOW total is indistinguishable from a LATE one. */
  rosWeeksRemaining: number | null
  confidenceLevel: string
  /** Why the number moved, when the engine recorded a reason. */
  adjustmentReason: string | null
  isOutdoorGame: boolean
  computedAt: Date
}

export interface ListAfProjectionsArgs {
  sport: string
  /** Omit to use the newest season present for this sport. */
  season?: number | null
  /** Omit for all positions. Matched case-insensitively against the stored value. */
  position?: string | null
  /**
   * The week in scope. A week-scoped row for THIS week outranks the season baseline; omit and
   * only baseline rows are considered.
   */
  week?: number | null
  limit?: number
}

const MAX_LIMIT = 200

/**
 * The season this sport was projected for last, or null when we hold no rows. The rule and its reason are in
 * ./currentProjectionSeason.ts: the highest season on file can be a leftover nothing refreshes.
 *
 * ⚠ READ, NEVER ASSUMED FROM THE CALENDAR. A September date does not mean September rows exist —
 * the compute cron silently wrote nothing for 13 days, which is what the projections audit found.
 * Defaulting to `new Date().getFullYear()` would have returned an empty list and looked like "no
 * players projected" rather than "we are looking at the wrong year".
 */
export async function newestProjectionSeason(sport: string): Promise<number | null> {
  return currentProjectionSeason(prisma, sport)
}

/**
 * Highest-projected players for a sport, one row per player.
 *
 * Returns `{ rows: [], season: null }` when nothing is stored — an empty list is a real answer and
 * the caller must be able to tell it apart from an error.
 */
export async function listAfProjections(
  args: ListAfProjectionsArgs,
): Promise<{ rows: AfProjectionListRow[]; season: number | null }> {
  const sport = args.sport.trim().toUpperCase()
  if (!sport) return { rows: [], season: null }

  const season = args.season ?? (await newestProjectionSeason(sport))
  if (season == null) return { rows: [], season: null }

  const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(args.limit ?? 100)))
  const position = args.position?.trim()

  /*
   * ⚠ OVER-FETCHED ON PURPOSE. The dedupe below collapses several rows per player, so slicing to
   * `limit` in SQL would return fewer than `limit` players. Three rows per player is generous for
   * a table keyed by week; the cap keeps a pathological case bounded.
   */
  const rows = await prisma.aFProjectionSnapshot.findMany({
    where: {
      sport,
      season,
      ...(position && position.toLowerCase() !== 'all'
        ? { position: { equals: position, mode: 'insensitive' as const } }
        : {}),
      ...(args.week != null ? { OR: [{ week: args.week }, { week: null }] } : { week: null }),
    },
    /*
     * Week-scoped first, then freshest, then by size — so the first row seen per player is the
     * best-informed one, and the final list reads high-to-low.
     *
     * 🛑 `nulls: 'last'` IS LOAD-BEARING AND WAS MISSING. `week` is NULL for the season-long
     * baseline, and Postgres sorts NULLS FIRST on a DESC order — so the bare `week: 'desc'` this
     * used to carry floated the BASELINE above the week-scoped row and did the exact opposite of
     * the line above it. `lib/core-app/playerFinder.ts` records the same trap, measured on
     * DeVonta Smith, where it silently picked a row with no stats attached.
     */
    orderBy: [{ week: { sort: 'desc', nulls: 'last' } }, { computedAt: 'desc' }, { afProjection: 'desc' }],
    take: Math.min(MAX_LIMIT * 3, limit * 3),
    select: {
      playerId: true,
      playerName: true,
      position: true,
      sport: true,
      season: true,
      week: true,
      afProjection: true,
      baselineProjection: true,
      weatherAdjustment: true,
      rosProjection: true,
      rosWeeksRemaining: true,
      confidenceLevel: true,
      adjustmentReason: true,
      isOutdoorGame: true,
      weatherCacheId: true,
      computedAt: true,
    },
  })

  const seen = new Set<string>()
  const deduped: AfProjectionListRow[] = []
  for (const r of rows) {
    if (seen.has(r.playerId)) continue
    seen.add(r.playerId)
    /*
     * `weatherCacheId` is the storage detail; `weatherConsidered` is the question every caller
     * actually has. Translating here means no surface has to know that a null cache id is what
     * distinguishes "no weather effect" from "no weather lookup".
     */
    const { weatherCacheId, ...rest } = r
    deduped.push({ ...rest, weatherConsidered: weatherCacheId != null })
  }

  /*
   * Sorted by the per-game number AFTER dedupe. Sorting in SQL would rank a player by whichever of
   * his rows happened to be largest rather than by the one actually shown.
   */
  deduped.sort((a, b) => b.afProjection - a.afProjection)

  return { rows: deduped.slice(0, limit), season }
}

/**
 * The longest run of letters in a name, used to narrow the SQL query before matching properly.
 *
 * ⚠ SPLIT ON NON-LETTERS, NOT ON SPACES. `playerName` is stored raw — "Ja'Marr Chase",
 * "A.J. Brown", "Patrick O'Brien" — and a `contains` on the user's punctuation would miss all
 * three. Taking the longest LETTER run gives "Chase", "Brown" and "Brien", each of which is a
 * substring of the stored value whichever way the apostrophes and periods fall.
 *
 * Returns '' when the input has no letters, which the caller treats as "cannot narrow".
 */
function longestLetterRun(raw: string): string {
  const parts = String(raw).split(/[^A-Za-z]+/).filter(Boolean)
  return parts.reduce((best, p) => (p.length > best.length ? p : best), '')
}

/**
 * Every projection row for ONE player, found by name.
 *
 * ── 🛑 NARROWED IN SQL, MATCHED IN JS, AND THE SPLIT IS DELIBERATE ─────────────────────────
 * `AFProjectionSnapshot` has no index on `playerName` — only `[playerId, week, season]` and
 * `[sport, week, season]` — so a name query alone is a scan. Narrowing on the indexed
 * `sport` + `season` first, then a `contains` on one letter-run, cuts it to a handful of rows.
 *
 * The final match is `normalizePlayerName`, in JavaScript, because that is where the identity
 * rules live: apostrophes and periods stripped, adjacent single letters collapsed, and
 * generational suffixes KEPT so Marvin Harrison Jr. never collapses into his father. CLAUDE.md
 * records what reimplementing that in SQL costs — a copy disagreed with the real one on 7.2% of
 * 500 rows, on exactly these cases.
 */
export async function findAfProjectionsByName(args: {
  playerName: string
  sport: string
  season?: number | null
  week?: number | null
}): Promise<{ rows: AfProjectionListRow[]; season: number | null }> {
  const sport = args.sport.trim().toUpperCase()
  const target = normalizePlayerName(args.playerName)
  if (!sport || !target) return { rows: [], season: null }

  const season = args.season ?? (await newestProjectionSeason(sport))
  if (season == null) return { rows: [], season: null }

  const token = longestLetterRun(args.playerName)
  if (!token) return { rows: [], season }

  const rows = await prisma.aFProjectionSnapshot.findMany({
    where: {
      sport,
      season,
      playerName: { contains: token, mode: 'insensitive' as const },
      ...(args.week != null ? { OR: [{ week: args.week }, { week: null }] } : {}),
    },
    // Same order as the list reader, INCLUDING `nulls: 'last'` — see the note there.
    orderBy: [{ week: { sort: 'desc', nulls: 'last' } }, { computedAt: 'desc' }],
    take: 50,
    select: {
      playerId: true,
      playerName: true,
      position: true,
      sport: true,
      season: true,
      week: true,
      afProjection: true,
      baselineProjection: true,
      weatherAdjustment: true,
      rosProjection: true,
      rosWeeksRemaining: true,
      confidenceLevel: true,
      adjustmentReason: true,
      isOutdoorGame: true,
      weatherCacheId: true,
      computedAt: true,
    },
  })

  /*
   * ⚠ THE `contains` IS A NET, NOT AN ANSWER. Searching "Chase" also returns "Chase Brown" and
   * "Chase Young"; only the normalized comparison decides. Returning the SQL hits directly would
   * answer a question about a different player, confidently.
   */
  const matched = rows.filter((r) => normalizePlayerName(r.playerName) === target)

  const seen = new Set<string>()
  const deduped: AfProjectionListRow[] = []
  for (const r of matched) {
    if (seen.has(r.playerId)) continue
    seen.add(r.playerId)
    /*
     * `weatherCacheId` is the storage detail; `weatherConsidered` is the question every caller
     * actually has. Translating here means no surface has to know that a null cache id is what
     * distinguishes "no weather effect" from "no weather lookup".
     */
    const { weatherCacheId, ...rest } = r
    deduped.push({ ...rest, weatherConsidered: weatherCacheId != null })
  }

  return { rows: deduped, season }
}

/** A player's season-baseline AF projection, for surfaces that hold Rolling Insights ids. */
export interface AfBaselineProjection {
  /** PER GAME (DraftKings-style scoring for MLB/NHL — see `categoryScoring.ts`), never a season total. */
  afProjection: number
  season: number
  computedAt: Date
}

/**
 * Batch: Rolling Insights player id → that player's season-baseline (`week: null`) projection calculated last,
 * at or before `season`.
 *
 * `AFProjectionSnapshot.playerId` is a `PlayerIdentityMap.id`, so the join goes through
 * `PlayerIdentityMap.rollingInsightsId`. An RI id claimed by more than one identity is dropped —
 * picking one would hand a player a stranger's projection.
 */
/**
 * College football season projections, by CFBD athlete id.
 *
 * The NCAAF engine keys `AFProjectionSnapshot.playerId` on the CFBD athlete id itself (`5079574`), not
 * on a `PlayerIdentityMap` id, so the Rolling Insights join above finds none of them (measured
 * 2026-11-27: 0 of 17,160). Read by the CFBD id the pool row carries; 3,609 of CFBD's 7,158 pool rows
 * have one. Positive values only, the row calculated last first.
 */
export async function loadAfBaselineProjectionsByCfbdIds(args: {
  cfbdIds: string[]
  season?: number | null
}): Promise<Map<string, AfBaselineProjection>> {
  const out = new Map<string, AfBaselineProjection>()
  const ids = [...new Set(args.cfbdIds.map((id) => String(id ?? '').trim()).filter((id) => /^\d+$/.test(id)))]
  if (ids.length === 0) return out
  const rows = await prisma.aFProjectionSnapshot.findMany({
    where: { sport: 'NCAAF', week: null, playerId: { in: ids }, ...(args.season != null ? { season: { lte: args.season } } : {}) },
    orderBy: CURRENT_PROJECTION_FIRST,
    select: { playerId: true, afProjection: true, season: true, computedAt: true },
  })
  for (const row of rows) {
    if (out.has(row.playerId)) continue
    if (!Number.isFinite(row.afProjection) || row.afProjection <= 0) continue
    out.set(row.playerId, { afProjection: row.afProjection, season: row.season, computedAt: row.computedAt })
  }
  return out
}

export async function loadAfBaselineProjectionsByRollingInsightsIds(args: {
  sport: string
  rollingInsightsIds: string[]
  /** Upper bound on the season read; omit for the newest available. */
  season?: number | null
}): Promise<Map<string, AfBaselineProjection>> {
  const sport = args.sport.trim().toUpperCase()
  const out = new Map<string, AfBaselineProjection>()
  const riIds = [...new Set(args.rollingInsightsIds.map((id) => String(id ?? '').trim()).filter(Boolean))]
  if (!sport || riIds.length === 0) return out

  const identities = await prisma.playerIdentityMap.findMany({
    where: { sport, rollingInsightsId: { in: riIds } },
    select: { id: true, rollingInsightsId: true },
  })
  const identityByRi = new Map<string, string | null>()
  for (const identity of identities) {
    const ri = String(identity.rollingInsightsId ?? '').trim()
    if (!ri) continue
    identityByRi.set(ri, identityByRi.has(ri) ? null : identity.id)
  }
  const riByIdentity = new Map<string, string>()
  for (const [ri, identityId] of identityByRi) if (identityId) riByIdentity.set(identityId, ri)
  if (riByIdentity.size === 0) return out

  const rows = await prisma.aFProjectionSnapshot.findMany({
    where: {
      sport,
      week: null,
      playerId: { in: [...riByIdentity.keys()] },
      ...(args.season != null ? { season: { lte: args.season } } : {}),
    },
    orderBy: CURRENT_PROJECTION_FIRST,
    select: { playerId: true, afProjection: true, season: true, computedAt: true },
  })
  for (const row of rows) {
    const ri = riByIdentity.get(row.playerId)
    if (!ri || out.has(ri)) continue
    if (!Number.isFinite(row.afProjection) || row.afProjection <= 0) continue
    out.set(ri, { afProjection: row.afProjection, season: row.season, computedAt: row.computedAt })
  }
  return out
}
