/**
 * Decision OS — Trade Learning Phase 10: Canonical Season Resolution.
 *
 * The single source of truth for "what season should trade-learning
 * calibration operate on right now." Replaces five independent hardcoded
 * `2025` constants/defaults previously scattered across
 * lib/trade-engine/{accept-calibration,auto-recalibration,isotonic-calibrator,
 * drift-detection,diagnostics,trade-event-logger}.ts and lib/trade-learning.ts.
 *
 * Discovered via real staging validation (Trade Learning Phase 9,
 * docs/TRADE_LEARNING_PRE_ENABLEMENT_AUDIT.md §10.4): real trade capture
 * correctly writes `League.season` (currently 2026), while every
 * calibration function still defaulted to a hardcoded `2025` — meaning real
 * captured data would silently never be found by any calibration query
 * invoked without an explicit season override.
 *
 * Primary source: the newest season that has real, valued trades in `LeagueTrade`.
 *
 * 🛑 IT USED TO BE `MAX(League.season)`, AND ONE LEAGUE CREATED EARLY MOVED THE WHOLE JOB (2026-12-30). A single
 * league made for 2028 meant every pass asked for 2028 trades, found none and reported success, while 29,397
 * valued 2026 trades sat unread. A league row says which season somebody set up; only trades say which season has
 * something to learn from. `MIN_TRADES_FOR_SEASON` keeps a stray few from doing the same thing.
 *
 * Fallback (no season has that many valued trades yet, or the query fails): a deterministic, provider-agnostic
 * date-based computation. Fails safe, never throws.
 */
import { prisma } from '../prisma'

/**
 * Deterministic, database-free fallback. Exported for direct testing and
 * for any caller that cannot or should not query the database.
 *
 * NFL-style season-year convention: a season "belongs" to the calendar year
 * it starts in (September), through the following year's offseason
 * (August) — so January–August resolves to the PRIOR calendar year's
 * season number. This is a documented convention, not a guess: it matches
 * how `League.season` is already used elsewhere in the platform (a season
 * that started in September 2026 and runs through early 2027 is still
 * "season 2026").
 */
export function computeSeasonFromDate(date: Date = new Date()): number {
  const month = date.getUTCMonth() // 0 = January ... 11 = December
  const year = date.getUTCFullYear()
  return month >= 8 ? year : year - 1
}

/** Valued trades a season needs before it counts as the one being played. */
export const MIN_TRADES_FOR_SEASON = 25

let cachedSeason: number | null = null
let cachedAt = 0
const CACHE_TTL_MS = 60 * 60 * 1000 // matches accept-calibration.ts's own CACHE_TTL_MS convention

/**
 * The one canonical season-resolution path for all of trade-learning.
 * Every function that used to default to a hardcoded season constant now
 * calls this when no explicit season is passed. Cached for an hour — real
 * season data changes far less often than every calibration call.
 */
export async function resolveCurrentTradeLearningSeason(): Promise<number> {
  const now = Date.now()
  if (cachedSeason !== null && now - cachedAt < CACHE_TTL_MS) {
    return cachedSeason
  }

  try {
    const [newest] = await prisma.leagueTrade.groupBy({
      by: ['season'],
      where: { analyzed: true },
      having: { season: { _count: { gte: MIN_TRADES_FOR_SEASON } } },
      orderBy: { season: 'desc' },
      take: 1,
    })
    const resolved = newest?.season ?? computeSeasonFromDate()
    cachedSeason = resolved
    cachedAt = now
    return resolved
  } catch (err) {
    console.error(
      '[SeasonResolver] Failed to resolve season from trade data, falling back to date-based computation:',
      err,
    )
    return computeSeasonFromDate()
  }
}

/** Test/ops utility — forces the next resolution to re-query rather than use the cached value. */
export function invalidateSeasonResolverCache(): void {
  cachedSeason = null
  cachedAt = 0
}
