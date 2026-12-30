import { prisma } from '@/lib/prisma'

/**
 * One more than the largest number any badge prints. The shell shows "99+" from here up
 * (`navCountText` in AfCoreShell), so a hundredth unread alert is the last one worth finding.
 */
export const UNREAD_BADGE_LIMIT = 100

/**
 * The unread number behind the signed-in shell's alert badges: exact up to 99, and
 * `UNREAD_BADGE_LIMIT` for anything above it.
 *
 * ⚠ THE LIMIT IS THE POINT. Every /core screen waits for this read before it sends anything below
 * the header, and alerts are rarely marked read, so counting them all meant visiting thousands of
 * database pages to print "99+". On 2026-12-30 that took 3-5 seconds on a first visit for a
 * 100-league account. For about 11,000 unread, stopping at 100 touches about 60 pages, not 7,300.
 *
 * ⚠ AND `orderBy: readAt` IS WHAT MAKES THE LIMIT WORK. With `take` alone Prisma adds
 * `ORDER BY id`, which no (userId, readAt) index can serve, so Postgres reads every unread row and
 * sorts it before stopping: slower than the full count. Every row here has a null `readAt`, so
 * ordering by it changes nothing except letting that index stop early.
 *
 * Need the true total? Use `/api/notifications/unread` or the notifications screen's own read.
 */
export async function countUnreadForBadge(userId: string): Promise<number> {
  return prisma.platformNotification.count({
    where: { userId, readAt: null },
    orderBy: { readAt: 'asc' },
    take: UNREAD_BADGE_LIMIT,
  })
}
