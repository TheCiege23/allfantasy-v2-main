import 'server-only'

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { archiveLookback, archivedTradeReviewSelect, reviewArchivedTrades } from '@/lib/core-app/archivedTradeReview'
import { offseasonReviewSchema, type OffseasonReview } from './offseasonReview'

const PREFIX = 'trade-offseason-review:v1:'
const KEEP_CHECKPOINT = new Date('2100-01-01T00:00:00Z')
const RETRY_MS = 14 * 24 * 60 * 60 * 1000
const reviewPrefix = (leagueId: string, rowId: string) => PREFIX + leagueId + ':' + rowId + ':'

export async function readOffseasonReviews(leagueId: string, rowId: string): Promise<OffseasonReview[]> {
  const rows = await prisma.sportsDataCache.findMany({
    where: { cacheKey: { startsWith: reviewPrefix(leagueId, rowId) } },
    select: { data: true },
    orderBy: { cacheKey: 'desc' },
    take: 20,
  })
  return rows.flatMap(({ data }) => {
    const review = offseasonReviewSchema.safeParse(data)
    return review.success ? [review.data] : []
  })
}

/** `platformLeagueId` is the season the trade row belongs to; `currentPlatformLeagueId` is the league's newest season. */
type BatchRow = { leagueId: string; platformLeagueId: string; currentPlatformLeagueId: string | null; platform: string; sport: string; rowId: string; season: number }

/** The latest completed season of a linked league leaves one dated market checkpoint per imported trade side. */
export async function captureOffseasonTradeReviews(now = new Date()) {
  const since = new Date(now.getTime() - 120 * 24 * 60 * 60 * 1000)
  const queue = await prisma.$queryRaw<BatchRow[]>(Prisma.sql`
    WITH due AS (
      SELECT l."id" AS "leagueId", l."platform", l."sport"::text AS "sport", s."season",
        h."sleeperLeagueId" AS "platformLeagueId", l."platformLeagueId" AS "currentPlatformLeagueId", t."id" AS "rowId"
      FROM "league_seasons" s
      JOIN "leagues" l ON l."id" = s."leagueId"
      JOIN "LeagueTradeHistory" h ON h."sleeperLeagueId" IN (
        SELECT linked."platformLeagueId" FROM "league_seasons" linked
        WHERE linked."leagueId" = s."leagueId" AND linked."season" <= s."season"
        UNION SELECT l."platformLeagueId"
      )
      JOIN "LeagueTrade" t ON t."historyId" = h."id" AND t."season" <= s."season" AND t."platform" = lower(l."platform")
      WHERE s."status" = 'complete' AND s."updatedAt" >= ${since}
        AND s."season" BETWEEN l."season" - 1 AND l."season"
        AND NOT EXISTS (
          SELECT 1 FROM "league_seasons" newer
          WHERE newer."leagueId" = s."leagueId" AND newer."status" = 'complete' AND newer."season" > s."season"
        )
        AND NOT EXISTS (
          SELECT 1 FROM "SportsDataCache" c
          WHERE c."key" = ${PREFIX} || l."id" || ':' || t."id" || ':' || s."season"::text
            AND c."expiresAt" > ${now}
        )
      ORDER BY s."updatedAt", l."id", h."sleeperLeagueId", t."id"
      LIMIT 32
    )
    SELECT * FROM due
    WHERE ("leagueId", "platformLeagueId", "season") =
      (SELECT "leagueId", "platformLeagueId", "season" FROM due LIMIT 1)
  `)
  const batch = queue[0]
  if (!batch) return { examined: 0, captured: 0 }
  const rows = await prisma.leagueTrade.findMany({
    where: { id: { in: queue.map(({ rowId }) => rowId) } },
    select: archivedTradeReviewSelect,
  })
  // Each grader batch contains one side per transaction so mirrored rows keep their own orientation.
  const groups: Array<Map<string, typeof rows[number]>> = []
  for (const row of rows) {
    const group = groups.find((entry) => !entry.has(row.transactionId))
    if (group) group.set(row.transactionId, row)
    else groups.push(new Map([[row.transactionId, row]]))
  }
  const data = []
  for (const group of groups) {
    const sides = [...group.values()]
    // The newest season's ledger is where an earlier season's used picks are resolved to players.
    const { grades } = await reviewArchivedTrades({ ...batch, ledgerLeagueId: batch.currentPlatformLeagueId, rows: sides })
    data.push(...sides.map((row) => {
      const review = archiveLookback({ row, review: grades.get(row.transactionId), season: batch.season, now })
      return { cacheKey: reviewPrefix(batch.leagueId, row.id) + batch.season,
        data: review, expiresAt: review.value ? KEEP_CHECKPOINT : new Date(now.getTime() + RETRY_MS) }
    }))
  }
  const result = await prisma.sportsDataCache.createMany({ data, skipDuplicates: true })
  // Replace only a previously unavailable checkpoint whose retry window is due.
  // Time guards keep concurrent workers from rewriting any captured grade.
  const filled = result.count === data.length ? [] : await Promise.all(data.map(({ cacheKey, ...patch }) =>
    prisma.sportsDataCache.updateMany({ where: { cacheKey, expiresAt: { lte: now } }, data: patch })))
  return { examined: rows.length, captured: result.count + filled.reduce((count, item) => count + item.count, 0) }
}
