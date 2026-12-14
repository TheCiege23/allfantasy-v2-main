import 'server-only'
import { NATIVE_PLATFORMS } from '@/lib/league/isNativeLeague'
import { prisma } from '@/lib/prisma'
import { leagueOutlook } from './leagueOutlook'

// Piggyback on the authenticated half-hourly refresh. Visit a rotating page,
// even without page views. Keep the older refresh jobs first in the budget.
export async function sweepOutlooks(now: Date, remainingMs: () => number) {
  const stats = { considered: 0, failed: 0 }
  if (remainingMs() < 15_000) return stats
  const year = now.getUTCFullYear()
  const where = {
    season: { in: [year, year - 1] }, sport: 'NFL',
    status: { in: ['active', 'playoffs', 'complete', 'completed'] },
    league: { leagueType: 'redraft', platform: { in: [...NATIVE_PLATFORMS] } },
  }
  const count = await prisma.redraftSeason.count({ where })
  if (!count) return stats
  const page = Math.floor(now.getTime() / 1_800_000) % Math.ceil(count / 5)
  const rows = await prisma.redraftSeason.findMany({
    where, orderBy: { id: 'asc' }, select: { leagueId: true, season: true, league: { select: { season: true } } },
    take: 5, skip: page * 5,
  })
  for (const row of rows) {
    if (remainingMs() < 10_000) break
    if (row.season !== row.league.season) continue
    stats.considered++
    try {
      await leagueOutlook(row.leagueId, undefined, now)
    } catch {
      stats.failed++
    }
  }
  return stats
}
