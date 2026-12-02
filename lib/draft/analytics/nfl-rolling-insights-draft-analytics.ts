/**
 * Merge `PlayerAnalyticsSnapshot` (default) with Rolling Insights season stats when identity + freshness rules pass.
 * Single resolved analytics object per player for draft pool rows — no silent field-by-field mixing.
 */

import { prisma } from '@/lib/prisma'
import { sharedRead } from '@/lib/af-projections/sharedReadCache'
import { looksLikeSleeperExternalId } from '@/lib/draft-sports-models/player-asset-resolver'
import { canonicalName } from '@/lib/draft-room/player-canonical-identity'

/** RI must be at least this many ms newer than snapshot.updatedAt to replace PPG (default 60s). */
export const RI_MIN_LEAD_OVER_SNAPSHOT_MS = Number(
  process.env.DRAFT_RI_MIN_LEAD_MS ?? 60_000,
)

/** Minimum games played on RI row before FPPG can replace snapshot (default 1). */
export const RI_MIN_GAMES_PLAYED = Number(process.env.DRAFT_RI_MIN_GAMES ?? 1)

export type SnapshotAnalyticsSlice = {
  fantasyPointsPerGame: number | null
  lifetimeValue: number | null
  updatedAt: Date | null
}

export type RollingInsightsSeasonSlice = {
  /** Box score from this exact selected season, including identity-checked fallback rows. */
  stats?: unknown
  fantasyPointsPerGame: number | null
  fantasyPointsSeason: number | null
  gamesPlayed: number | null
  season: string | null
  updatedAt: Date
}

export type ResolvedNflDraftPoolAnalytics = {
  fantasyPointsPerGame: number | null
  lifetimeValue: number | null
  primarySource: 'snapshot' | 'rolling_insights'
  /** When RI did not win override, optional RI numbers for UI/debug (supplemental only). */
  rollingInsightsSupplemental?: {
    fantasyPointsPerGame?: number | null
    gamesPlayed?: number | null
    season?: string | null
  }
}

type RiSeasonRowLike = {
  playerId: string
  season: string | null
  fantasyPointsPerGame: number | null
  gamesPlayed: number | null
  updatedAt: Date
}

/**
 * One Rolling Insights season row per player: the NEWEST SEASON that can actually supply a
 * PPG (non-null `fantasyPointsPerGame`, at least `RI_MIN_GAMES_PLAYED` games), else the newest
 * season at all. Ties within a season go to the most recently written row.
 *
 * 🛑 NOT "the most recently written row". That was the rule, and a backfill that re-touched
 * old seasons made it pick them: on production 2026-10-06 the 2024 rows were rewritten on
 * Sep 19, after the 2025 rows (Sep 11), so 996 players resolved to 2024. The pool then
 * correctly refused a two-season-old PPG and showed a flat position placeholder instead:
 * every fallback RB at 8.65, Josh Jacobs (17.95 in 2024) included. Choosing by season, players
 * with a usable 2025/2026 PPG went from 509 to 721.
 *
 * Why "can supply a PPG" before "newest": 960 of the 1,400 2026 rows carry no PPG yet (no
 * games played). Taking those blindly would discard a usable 2025 row for nothing.
 */
export function pickRiSeasonRowPerPlayer<T extends RiSeasonRowLike>(rows: T[]): Map<string, T> {
  const seasonNum = (r: T) => {
    const n = Number(r.season)
    return Number.isFinite(n) ? n : -Infinity
  }
  const usable = (r: T) =>
    r.fantasyPointsPerGame != null &&
    Number.isFinite(Number(r.fantasyPointsPerGame)) &&
    (r.gamesPlayed ?? 0) >= RI_MIN_GAMES_PLAYED
  const sorted = [...rows].sort(
    (a, b) =>
      Number(usable(b)) - Number(usable(a)) ||
      seasonNum(b) - seasonNum(a) ||
      b.updatedAt.getTime() - a.updatedAt.getTime(),
  )
  const out = new Map<string, T>()
  for (const row of sorted) if (!out.has(row.playerId)) out.set(row.playerId, row)
  return out
}

/** Default NFL season key for stats rows (e.g. training camp through draft). */
export function defaultNflPlayerStatsSeason(): string {
  const y = new Date()
  const yy = y.getFullYear()
  const m = y.getMonth()
  return m >= 6 ? String(yy) : String(yy - 1)
}

function seasonAllowedForStatsOverride(
  riSeason: string | null,
  currentStatsSeason: string,
): boolean {
  if (!riSeason) return false
  const prev = String(Number(currentStatsSeason) - 1)
  return riSeason === currentStatsSeason || riSeason === prev
}

/**
 * Resolve one player’s displayed PPG/LTV for the draft pool.
 * LTV stays on snapshot unless a future RI metric is wired; not mixed from RI in v1.
 */
export function resolveNflDraftPoolAnalytics(params: {
  snapshot: SnapshotAnalyticsSlice | null
  rollingInsights: RollingInsightsSeasonSlice | null
  identityMatchConfidence: 'high' | 'none'
  currentStatsSeason: string
}): ResolvedNflDraftPoolAnalytics {
  const fppgSnap = params.snapshot?.fantasyPointsPerGame ?? null
  const ltv = params.snapshot?.lifetimeValue ?? null
  const snapAt = params.snapshot?.updatedAt?.getTime() ?? 0

  const ri = params.rollingInsights
  if (!ri || params.identityMatchConfidence !== 'high') {
    if (ri && params.identityMatchConfidence === 'none') {
      return {
        fantasyPointsPerGame: fppgSnap,
        lifetimeValue: ltv,
        primarySource: 'snapshot',
        rollingInsightsSupplemental:
          ri.fantasyPointsPerGame != null
            ? {
                fantasyPointsPerGame: ri.fantasyPointsPerGame,
                gamesPlayed: ri.gamesPlayed,
                season: ri.season,
              }
            : undefined,
      }
    }
    return {
      fantasyPointsPerGame: fppgSnap,
      lifetimeValue: ltv,
      primarySource: 'snapshot',
    }
  }

  const riFppg = ri.fantasyPointsPerGame
  const gamesOk = (ri.gamesPlayed ?? 0) >= RI_MIN_GAMES_PLAYED
  const riFppgOk = riFppg != null && Number.isFinite(Number(riFppg))
  const seasonOk = seasonAllowedForStatsOverride(ri.season, params.currentStatsSeason)
  const riNewer = params.snapshot
    ? ri.updatedAt.getTime() >= snapAt + RI_MIN_LEAD_OVER_SNAPSHOT_MS
    : true

  const supplemental =
    riFppgOk || ri.gamesPlayed != null
      ? {
          fantasyPointsPerGame: riFppgOk ? riFppg : null,
          gamesPlayed: ri.gamesPlayed,
          season: ri.season,
        }
      : undefined

  if (riNewer && gamesOk && riFppgOk && seasonOk) {
    return {
      fantasyPointsPerGame: Number(riFppg),
      lifetimeValue: ltv,
      primarySource: 'rolling_insights',
      rollingInsightsSupplemental: supplemental,
    }
  }

  return {
    fantasyPointsPerGame: fppgSnap,
    lifetimeValue: ltv,
    primarySource: 'snapshot',
    rollingInsightsSupplemental: supplemental,
  }
}

export type DraftPoolRiLookupKey = string

export type RollingInsightsDraftIdentity = {
  rollingInsightsPlayerId: string
  confidence: 'high'
}

/**
 * Batch-load Rolling Insights season rows for NFL draft pool rows (identity via PlayerIdentityMap).
 */
export async function loadRollingInsightsSeasonByDraftPoolKey(options: {
  rows: Array<{
    nk: string
    pk: string
    sleeperCandidate: string | null
  }>
}): Promise<{
  identityByPoolKey: Map<DraftPoolRiLookupKey, RollingInsightsDraftIdentity>
  riSeasonByPlayerId: Map<string, RollingInsightsSeasonSlice>
}> {
  const sport = 'NFL'
  const identityByPoolKey = new Map<DraftPoolRiLookupKey, RollingInsightsDraftIdentity>()

  const sleeperIds = [
    ...new Set(
      options.rows
        .map((r) => r.sleeperCandidate)
        .filter((id): id is string => Boolean(id && looksLikeSleeperExternalId(id))),
    ),
  ]

  const nkSet = [...new Set(options.rows.map((r) => r.nk).filter(Boolean))]

  const [bySleeper, byName] = await Promise.all([
    sleeperIds.length
      ? prisma.playerIdentityMap.findMany({
          where: { sport, sleeperId: { in: sleeperIds }, rollingInsightsId: { not: null } },
          select: { sleeperId: true, rollingInsightsId: true },
        })
      : [],
    nkSet.length
      ? prisma.playerIdentityMap.findMany({
          where: { sport, normalizedName: { in: nkSet }, rollingInsightsId: { not: null } },
          select: {
            normalizedName: true,
            position: true,
            rollingInsightsId: true,
          },
        })
      : [],
  ])

  const sleeperToRi = new Map<string, string>()
  for (const m of bySleeper) {
    if (m.sleeperId && m.rollingInsightsId) sleeperToRi.set(m.sleeperId, m.rollingInsightsId)
  }

  // E.3: detect ambiguous (name, position) pairs in PlayerIdentityMap to skip collisions.
  // If multiple RI players match the same (normalizedName, position), skip to avoid silent data loss.
  const namePosToRi = new Map<string, string>()
  const namePosAmbiguous = new Set<string>()
  for (const m of byName) {
    /** E.2 bug fix: pool callers normalize pk via toLowerCase() (see getResolvedDraftPoolForLeague.ts
     * `normalizeKeyPart`), so storing keys with `.toUpperCase()` here meant `namePosToRi.get(...)` at
     * line 203 below never matched even when PlayerIdentityMap had the right rows. The audit found
     * 0/146 mappings — partly because of empty source tables, partly because of THIS bug. Aligning
     * to lowercase guarantees that once ingestion populates PlayerIdentityMap, matches will fire. */
    const nk = (m.normalizedName ?? '').trim().toLowerCase()
    const pk = (m.position ?? '').trim().toLowerCase()
    if (nk && pk && m.rollingInsightsId) {
      const k = `${nk}|${pk}`
      if (namePosToRi.has(k)) {
        // Collision: multiple identity rows share this (name, position) key.
        // Mark ambiguous and remove from map to prevent silent data loss.
        namePosAmbiguous.add(k)
        namePosToRi.delete(k)
      } else if (!namePosAmbiguous.has(k)) {
        // Safe to add (no collision yet known).
        namePosToRi.set(k, m.rollingInsightsId)
      }
    }
  }

  let exactIdHits = 0
  let nameFallbackHits = 0
  let ambiguousSkips = 0

  for (const r of options.rows) {
    const key = `${r.nk}|${r.pk}`
    let riId: string | null = null
    if (r.sleeperCandidate && looksLikeSleeperExternalId(r.sleeperCandidate)) {
      riId = sleeperToRi.get(r.sleeperCandidate) ?? null
      if (riId) exactIdHits += 1
    }
    if (!riId) {
      if (namePosAmbiguous.has(`${r.nk}|${r.pk}`)) {
        ambiguousSkips += 1
      } else {
        riId = namePosToRi.get(`${r.nk}|${r.pk}`) ?? null
        if (riId) nameFallbackHits += 1
      }
    }
    if (riId) {
      identityByPoolKey.set(key, { rollingInsightsPlayerId: riId, confidence: 'high' })
    }
  }

  const riPlayerIds = [...new Set([...identityByPoolKey.values()].map((v) => v.rollingInsightsPlayerId))]
  const riSeasonByPlayerId = new Map<string, RollingInsightsSeasonSlice>()

  if (riPlayerIds.length === 0) {
    return { identityByPoolKey, riSeasonByPlayerId }
  }

  const statsRows = await prisma.playerSeasonStats.findMany({
    where: {
      sport,
      source: 'rolling_insights',
      seasonType: 'regular',
      playerId: { in: riPlayerIds },
    },
    select: {
      playerId: true,
      season: true,
      fantasyPointsPerGame: true,
      fantasyPoints: true,
      gamesPlayed: true,
      updatedAt: true,
    },
  })

  for (const row of pickRiSeasonRowPerPlayer(statsRows).values()) {
    riSeasonByPlayerId.set(row.playerId, {
      fantasyPointsPerGame: row.fantasyPointsPerGame ?? null,
      fantasyPointsSeason: row.fantasyPoints ?? null,
      gamesPlayed: row.gamesPlayed ?? null,
      season: row.season ?? null,
      updatedAt: row.updatedAt,
    })
  }

  return { identityByPoolKey, riSeasonByPlayerId }
}

export type RollingInsightsStatsDetailRow = {
  stats: unknown
  fantasyPoints: number | null
  fantasyPointsPerGame: number | null
  /** The season this box describes. Every row in one load carries the same season. */
  season?: string | null
  gamesPlayed?: number | null
  updatedAt?: Date
}

/**
 * ONE season for the whole pool's stat columns.
 *
 * 🛑 Choosing per player mixed seasons in one column. Measured on production 2026-11-19:
 * Justin Fields' 2026 row (2 games, no PPG) lost to his 2025 row, so the pool showed his
 * 2025 rushing (71 att, 383 yds) beside Josh Allen's 2026 (60 att, 275 yds) — and Fields
 * looked like the better runner. A column is only comparable when every row is one season.
 *
 * Newest candidate wins once it has genuinely started: at least 30% as many of these players
 * have games in it as in the season before (so a preseason draft still reads last year).
 */
export function pickPoolStatSeason(
  rows: Array<{ playerId: string; season: string | null; gamesPlayed: number | null }>,
  candidateSeasons: string[],
): string | null {
  const played = new Map<string, Set<string>>()
  for (const r of rows) {
    if (!r.season || !((r.gamesPlayed ?? 0) > 0)) continue
    const set = played.get(r.season) ?? new Set<string>()
    set.add(r.playerId)
    played.set(r.season, set)
  }
  const ordered = [...candidateSeasons].sort((a, b) => Number(b) - Number(a))
  for (const season of ordered) {
    const n = played.get(season)?.size ?? 0
    if (n === 0) continue
    const prior = played.get(String(Number(season) - 1))?.size ?? 0
    if (n >= Math.max(1, prior * 0.3)) return season
  }
  return null
}

/**
 * Full RI season row (including `stats` JSON splits) keyed by Rolling Insights player id.
 * The SAME row the season slice loader picks (`pickRiSeasonRowPerPlayer`), so the splits and
 * the PPG beside them describe one season.
 */
export async function loadRollingInsightsStatsDetailByPlayerIds(
  playerIds: string[],
  options?: { candidateSeasons?: string[] },
): Promise<Map<string, RollingInsightsStatsDetailRow>> {
  const out = new Map<string, RollingInsightsStatsDetailRow>()
  if (playerIds.length === 0) return out

  const statsRows = await prisma.playerSeasonStats.findMany({
    where: {
      sport: 'NFL',
      source: 'rolling_insights',
      seasonType: 'regular',
      playerId: { in: playerIds },
    },
    select: {
      playerId: true,
      season: true,
      stats: true,
      fantasyPoints: true,
      fantasyPointsPerGame: true,
      gamesPlayed: true,
      updatedAt: true,
    },
  })

  const poolSeason = options?.candidateSeasons?.length
    ? pickPoolStatSeason(statsRows, options.candidateSeasons)
    : null
  if (options?.candidateSeasons?.length) {
    // One season for everyone; a player with no games in it has no line (em dash), never
    // another season's numbers.
    if (!poolSeason) return out
    const inSeason = statsRows
      .filter((r) => r.season === poolSeason && (r.gamesPlayed ?? 0) > 0)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
    for (const row of inSeason) {
      if (out.has(row.playerId)) continue
      out.set(row.playerId, {
        stats: row.stats,
        fantasyPoints: row.fantasyPoints ?? null,
        fantasyPointsPerGame: row.fantasyPointsPerGame ?? null,
        season: row.season ?? null,
        gamesPlayed: row.gamesPlayed ?? null,
        updatedAt: row.updatedAt,
      })
    }
    return out
  }
  for (const row of pickRiSeasonRowPerPlayer(statsRows).values()) {
    out.set(row.playerId, {
      stats: row.stats,
      fantasyPoints: row.fantasyPoints ?? null,
      fantasyPointsPerGame: row.fantasyPointsPerGame ?? null,
      season: row.season ?? null,
      gamesPlayed: row.gamesPlayed ?? null,
      updatedAt: row.updatedAt,
    })
  }
  return out
}

/**
 * Fallback: load PlayerSeasonStats for pool rows that don't have RI identity mapping yet.
 * Uses safe heuristics: exact ID match first, then name+position (only if unambiguous).
 * Returns both season slices and diagnostic counters.
 */
/**
 * Every Rolling Insights regular-season row for one sport — the phase-3 name match below.
 *
 * ⚠ THIS WAS THE #6 READ BY ROWS RETURNED (pg_stat_statements, 2026-12-02): ~10,800 rows of ~500 B
 * (the `stats` JSON dominates) on every unmatched pool build, ~1,500 times a day — roughly 8 GB/day of
 * Neon egress for a table the import crons rewrite a few times a day. Shared for 5 minutes per sport per
 * process through `sharedRead`, so concurrent and back-to-back draft-pool builds read it once.
 *
 * Each caller gets its own shallow copy of the array and rows; the `stats` JSON is shared and is only
 * ever read. A failed read is not cached (`sharedRead` drops it). Off under Vitest unless a test turns it
 * on, so suites that mock `playerSeasonStats.findMany` per test keep seeing their own rows.
 */
const RI_ALL_SEASON_ROWS_TTL_MS = 5 * 60_000

async function loadAllRiRegularSeasonRows(sport: string) {
  const rows = await sharedRead('ri-season-stats-all-regular', sport, RI_ALL_SEASON_ROWS_TTL_MS, () => readAllRiRegularSeasonRows(sport))
  return rows.map((row) => ({ ...row }))
}

async function readAllRiRegularSeasonRows(sport: string) {
  return prisma.playerSeasonStats.findMany({
    where: {
      sport,
      source: 'rolling_insights',
      seasonType: 'regular',
    },
    select: {
      playerId: true,
      playerName: true,
      position: true,
      season: true,
      fantasyPointsPerGame: true,
      stats: true,
      fantasyPoints: true,
      gamesPlayed: true,
      updatedAt: true,
    },
    orderBy: [{ playerId: 'asc' }, { season: 'desc' }, { updatedAt: 'desc' }],
  })
}

export async function loadPlayerSeasonStatsFallback(options: {
  rows: Array<{
    poolKey: string
    nk: string
    pk: string
    sleeperCandidate: string | null
    existingRiId: string | null
  }>
}): Promise<{
  seasonByPoolKey: Map<string, RollingInsightsSeasonSlice>
  diagnostics: {
    exactIdHits: number
    namePositionHits: number
    ambiguousSkips: number
    misses: number
  }
}> {
  const sport = 'NFL'
  const seasonByPoolKey = new Map<string, RollingInsightsSeasonSlice>()
  const diagnostics = { exactIdHits: 0, namePositionHits: 0, ambiguousSkips: 0, misses: 0 }

  // Filter to rows without existing RI identity
  const unidentifiedRows = options.rows.filter((r) => !r.existingRiId)
  if (unidentifiedRows.length === 0) {
    return { seasonByPoolKey, diagnostics }
  }

  // Build candidate sleeper ID set for Phase 1 exact match
  const candidateSleeperIds = [
    ...new Set(
      unidentifiedRows
        .map((r) => r.sleeperCandidate)
        .filter((id): id is string => Boolean(id && looksLikeSleeperExternalId(id))),
    ),
  ]

  // Phase 1: Sleeper ID → rollingInsightsId via PlayerIdentityMap → PlayerSeasonStats
  const sleeperToRi = new Map<string, string>()
  if (candidateSleeperIds.length > 0) {
    const identityRows = await prisma.playerIdentityMap.findMany({
      where: {
        sport,
        sleeperId: { in: candidateSleeperIds },
        rollingInsightsId: { not: null },
      },
      select: { sleeperId: true, rollingInsightsId: true },
    })
    for (const row of identityRows) {
      if (row.sleeperId && row.rollingInsightsId) sleeperToRi.set(row.sleeperId, row.rollingInsightsId)
    }

    if (sleeperToRi.size > 0) {
      const riIds = [...new Set(sleeperToRi.values())]
      const statsRows = await prisma.playerSeasonStats.findMany({
        where: {
          sport,
          source: 'rolling_insights',
          seasonType: 'regular',
          playerId: { in: riIds },
        },
        select: {
          playerId: true,
          season: true,
          fantasyPointsPerGame: true,
          stats: true,
          fantasyPoints: true,
          gamesPlayed: true,
          updatedAt: true,
        },
        orderBy: [{ playerId: 'asc' }, { season: 'desc' }, { updatedAt: 'desc' }],
      })

      const statsByRiId = pickRiSeasonRowPerPlayer(statsRows)

      for (const urow of unidentifiedRows) {
        if (!urow.sleeperCandidate) continue
        const riId = sleeperToRi.get(urow.sleeperCandidate)
        if (riId && statsByRiId.has(riId)) {
          const statsRow = statsByRiId.get(riId)!
          seasonByPoolKey.set(urow.poolKey, {
            fantasyPointsPerGame: statsRow.fantasyPointsPerGame ?? null,
            fantasyPointsSeason: statsRow.fantasyPoints ?? null,
            gamesPlayed: statsRow.gamesPlayed ?? null,
            season: statsRow.season ?? null,
            updatedAt: statsRow.updatedAt,
            stats: statsRow.stats,
          })
          diagnostics.exactIdHits += 1
        }
      }
    }
  }

  // Phase 2: name+position → rollingInsightsId (unambiguous only) → PlayerSeasonStats
  const unmatched = unidentifiedRows.filter((r) => !seasonByPoolKey.has(r.poolKey))
  if (unmatched.length > 0) {
    const nkSet = [...new Set(unmatched.map((r) => r.nk).filter(Boolean))]

    if (nkSet.length > 0) {
      const identitiesByNamePos = await prisma.playerIdentityMap.findMany({
        where: {
          sport,
          normalizedName: { in: nkSet },
          rollingInsightsId: { not: null },
        },
        select: {
          normalizedName: true,
          position: true,
          rollingInsightsId: true,
        },
      })

      // Build name+position → rollingInsightsId lookup, detecting ambiguities
      const namePosToRiId = new Map<string, string>()
      const namePosAmbiguous = new Set<string>()
      for (const ident of identitiesByNamePos) {
        const nk = (ident.normalizedName ?? '').trim().toLowerCase()
        const pk = (ident.position ?? '').trim().toLowerCase()
        if (nk && pk && ident.rollingInsightsId) {
          const key = `${nk}|${pk}`
          if (namePosToRiId.has(key)) {
            namePosAmbiguous.add(key)
            namePosToRiId.delete(key)
          } else if (!namePosAmbiguous.has(key)) {
            namePosToRiId.set(key, ident.rollingInsightsId)
          }
        }
      }

      const unambiguousRiIds = [...new Set(namePosToRiId.values())]
      if (unambiguousRiIds.length > 0) {
        const fallbackStats = await prisma.playerSeasonStats.findMany({
          where: {
            sport,
            source: 'rolling_insights',
            seasonType: 'regular',
            playerId: { in: unambiguousRiIds },
          },
          select: {
            playerId: true,
            season: true,
            fantasyPointsPerGame: true,
          stats: true,
            fantasyPoints: true,
            gamesPlayed: true,
            updatedAt: true,
          },
          orderBy: [{ playerId: 'asc' }, { season: 'desc' }, { updatedAt: 'desc' }],
        })

        const statsByRiId = pickRiSeasonRowPerPlayer(fallbackStats)

        for (const urow of unmatched) {
          if (seasonByPoolKey.has(urow.poolKey)) continue
          const key = `${urow.nk}|${urow.pk}`
          if (namePosAmbiguous.has(key)) {
            diagnostics.ambiguousSkips += 1
          } else {
            const riId = namePosToRiId.get(key)
            if (riId && statsByRiId.has(riId)) {
              const statsRow = statsByRiId.get(riId)!
              seasonByPoolKey.set(urow.poolKey, {
                fantasyPointsPerGame: statsRow.fantasyPointsPerGame ?? null,
                fantasyPointsSeason: statsRow.fantasyPoints ?? null,
                gamesPlayed: statsRow.gamesPlayed ?? null,
                season: statsRow.season ?? null,
                updatedAt: statsRow.updatedAt,
            stats: statsRow.stats,
              })
              diagnostics.namePositionHits += 1
            }
          }
        }
      }
    }
  }

  // Phase 3: Direct PlayerSeasonStats.playerName normalization match (bypasses PlayerIdentityMap).
  // Loads all NFL RI regular-season rows in memory, normalizes playerName with canonicalName(),
  // and matches unidentified pool rows by normalized name+position with ambiguity detection.
  const stillUnmatched = unidentifiedRows.filter((r) => !seasonByPoolKey.has(r.poolKey))
  if (stillUnmatched.length > 0) {
    const allStatsRows = await loadAllRiRegularSeasonRows(sport)

    // Build canonical name+position → stats row map with ambiguity detection
    // Keep only the most recent row per playerId, then index by canonical key
    const latestByPlayerId = pickRiSeasonRowPerPlayer(allStatsRows)

    const directNamePosMap = new Map<string, (typeof allStatsRows)[0]>()
    const directNamePosAmbiguous = new Set<string>()
    for (const row of latestByPlayerId.values()) {
      const nk = canonicalName(row.playerName)
      const pk = (row.position ?? '').trim().toLowerCase()
      if (!nk || !pk) continue
      const key = `${nk}|${pk}`
      if (directNamePosMap.has(key)) {
        directNamePosAmbiguous.add(key)
        directNamePosMap.delete(key)
      } else if (!directNamePosAmbiguous.has(key)) {
        directNamePosMap.set(key, row)
      }
    }

    for (const urow of stillUnmatched) {
      if (seasonByPoolKey.has(urow.poolKey)) continue
      const key = `${urow.nk}|${urow.pk}`
      if (directNamePosAmbiguous.has(key)) {
        diagnostics.ambiguousSkips += 1
      } else {
        const statsRow = directNamePosMap.get(key)
        if (statsRow) {
          seasonByPoolKey.set(urow.poolKey, {
            fantasyPointsPerGame: statsRow.fantasyPointsPerGame ?? null,
            fantasyPointsSeason: statsRow.fantasyPoints ?? null,
            gamesPlayed: statsRow.gamesPlayed ?? null,
            season: statsRow.season ?? null,
            updatedAt: statsRow.updatedAt,
            stats: statsRow.stats,
          })
          diagnostics.namePositionHits += 1
        }
      }
    }
  }

  // Count remaining misses
  diagnostics.misses = unidentifiedRows.length - seasonByPoolKey.size

  return { seasonByPoolKey, diagnostics }
}
