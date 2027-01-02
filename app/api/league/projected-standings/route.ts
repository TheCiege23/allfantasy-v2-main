import { NextRequest, NextResponse } from 'next/server'
import { leagueMemberWhere } from '@/lib/league/leagueMemberWhere'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getProjectedStandings } from '@/lib/projections/projectedStandingsService'
import { usesNflPrices } from '@/lib/trade-intel/nflPrices'

export const dynamic = 'force-dynamic'

/**
 * Projected week-1 standings — used by standings surfaces ONLY until real
 * games are played. Access rules mirror /api/league/history. Sleeper-only for
 * now; other platforms return supported:false honestly.
 */
export async function GET(req: NextRequest) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const leagueId = req.nextUrl.searchParams?.get('leagueId')?.trim()
  if (!leagueId) {
    return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })
  }

  const league = await prisma.league.findFirst({
    where: {
      id: leagueId,
      OR: leagueMemberWhere(userId),
    },
    select: { id: true, platform: true, platformLeagueId: true, sport: true },
  })
  if (!league) {
    return NextResponse.json({ error: 'League not found' }, { status: 404 })
  }
  // The projections are football's, matched by Sleeper number.
  if (league.platform !== 'sleeper' || !league.platformLeagueId || !usesNflPrices(league.sport)) {
    return NextResponse.json({ supported: false as const, platform: league.platform })
  }

  const profile = await prisma.userProfile
    .findUnique({ where: { userId }, select: { sleeperUserId: true } })
    .catch(() => null)

  const standings = await getProjectedStandings(league.platformLeagueId)
  if (!standings) {
    return NextResponse.json(
      { supported: true as const, standings: null, error: 'Projections temporarily unavailable' },
      { status: 502 },
    )
  }

  return NextResponse.json({
    supported: true as const,
    viewerSleeperUserId: profile?.sleeperUserId ?? null,
    standings,
  })
}
