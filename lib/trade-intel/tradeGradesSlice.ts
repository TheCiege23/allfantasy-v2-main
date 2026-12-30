import 'server-only'

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { TRADE_GRADES_CACHE_PREFIX, type GradedTrade } from '@/lib/trade-intel/sleeperTradeGradeService'

/**
 * Part of each league's graded-trade ledger (`trade-grades:v2:<Sleeper league id>`), cut down in the database.
 *
 * ⚠ WHY NOT `findMany` (2026-12-25). A ledger row holds every trade a league ever made, across every season. The home
 * page read all of them whole, twice per visit, and threw nearly all of it away: measured on a 97-league account,
 * 12.7 MB per read, of which the trades card shows the last 14 days (15 KB) and the receipts card your own trades
 * (2.5 MB). Those two reads were about half of everything the page took from the database, and decoding them held the
 * web server's one thread, so every other card waited too.
 *
 * The rows come back in the shape `findMany` gave (`cacheKey` and `data.version` / `data.sport` / `data.trades`, trades in their
 * stored order), with two differences: `data` holds nothing else, and a league with no matching trade has no row.
 * They are in league order, so trades accepted at the very same moment in two leagues keep one order between visits.
 *
 * ⚠ IT NARROWS, IT DOES NOT DECIDE. Callers keep their own date and owner checks.
 */
export type TradeGradesSliceRow = { cacheKey: string; data: { version: number; sport?: string | null; trades: GradedTrade[] } }

export type TradeGradesSliceFilter =
  /** Trades completed at or after this moment. */
  | { since: Date }
  /** Trades this Sleeper user was a side of. */
  | { ownerId: string }

/** Rejects when the read fails, so a caller can tell "no trades" from "could not look". */
export async function readTradeGradesSlice(
  platformLeagueIds: Iterable<string>,
  filter: TradeGradesSliceFilter,
): Promise<TradeGradesSliceRow[]> {
  const keys = [...new Set(platformLeagueIds)].filter(Boolean).map((id) => `${TRADE_GRADES_CACHE_PREFIX}${id}`)
  if (keys.length === 0) return []
  /*
   * `createdIso` is always written by `toISOString()`, so text order is time order; "C" keeps that true whatever the
   * database's own sorting rules are. `@>` finds the owner on any side of the trade.
   */
  const matches =
    'since' in filter
      ? Prisma.sql`(t.trade->>'createdIso') COLLATE "C" >= ${filter.since.toISOString()}::text`
      : Prisma.sql`t.trade @> jsonb_build_object('sides', jsonb_build_array(jsonb_build_object('ownerId', ${filter.ownerId}::text)))`
  return prisma.$queryRaw<TradeGradesSliceRow[]>(Prisma.sql`
    SELECT c."key" AS "cacheKey",
           jsonb_build_object('version', c.data->'version', 'sport', c.data->'sport', 'trades', jsonb_agg(t.trade ORDER BY t.ord)) AS "data"
    FROM "SportsDataCache" c
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(c.data->'trades') = 'array' THEN c.data->'trades' ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS t(trade, ord)
    WHERE c."key" = ANY(${keys}::text[]) AND ${matches}
    GROUP BY c."key"
    ORDER BY c."key"
  `)
}
