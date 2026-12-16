import 'server-only'
import { prisma } from '@/lib/prisma'
import { nativeWeeklyLeague } from './weeklyCapabilities'
import type { Activity } from './homeActivity'

/** Home passes its scoped, played leagues. Only fetch counts and clocks for
 * rosters this viewer still manages. Keep each source independent on failure. */
export async function nativeHomeActivity(
  userId: string,
  leagues: Array<{ id: string; platform?: string | null; platformLeagueId?: string | null }>,
  now: Date,
): Promise<Activity> {
  const ids = leagues.filter(nativeWeeklyLeague).map(l => l.id)
  if (!ids.length || !userId) return { offers: [], windows: [] }
  const held = { OR: [{ managerUserId: userId }, { managerUserId: null, platformUserId: userId }] }
  const [offers, claims, runs] = await Promise.allSettled([
    prisma.afLeagueTrade.findMany({
      where: {
        leagueId: { in: ids }, status: 'pending', proposedByUserId: { not: userId },
        receiverRoster: held, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: { leagueId: true, expiresAt: true },
    }),
    prisma.waiverClaim.groupBy({
      by: ['leagueId'], where: { leagueId: { in: ids }, userId, roster: held, status: 'pending' },
      _count: { _all: true },
    }),
    prisma.leagueWaiverState.findMany({
      where: { leagueId: { in: ids }, processingLocked: false, nextRunAt: { gt: now } },
      select: { leagueId: true, nextRunAt: true },
    }),
  ])
  const counts = new Map(claims.status === 'fulfilled' ? claims.value.map(c => [c.leagueId, c._count._all]) : [])
  const dates = new Map(runs.status === 'fulfilled' ? runs.value.map(r => [r.leagueId, r.nextRunAt?.getTime()]) : [])
  return {
    offers: offers.status === 'fulfilled' ? offers.value.map(o => ({
      id: o.leagueId, count: 1, expiresAt: o.expiresAt?.getTime(),
    })) : [],
    windows: ids.filter(id => counts.has(id) || dates.has(id)).map(id => ({
      id, claims: counts.get(id), runAt: dates.get(id),
    })),
  }
}
