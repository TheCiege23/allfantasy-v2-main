import { NextRequest, NextResponse } from 'next/server'
import { leagueMemberWhere } from '@/lib/league/leagueMemberWhere'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getMatchupCenter } from '@/lib/matchup-intel/matchupCenterService'
import { usesNflPrices } from '@/lib/trade-intel/nflPrices'

export const dynamic = 'force-dynamic'

/** Current-week matchups with projection-model win probability. Access mirrors /api/league/history. */
export async function GET(req: NextRequest) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const leagueId = req.nextUrl.searchParams?.get('leagueId')?.trim()
  if (!leagueId) return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })

  const league = await prisma.league.findFirst({
    where: {
      id: leagueId,
      OR: leagueMemberWhere(userId),
    },
    select: { platform: true, platformLeagueId: true, sport: true },
  })
  if (!league) return NextResponse.json({ error: 'League not found' }, { status: 404 })
  // The week and the projections are football's: an NBA league in week 11 read "week 17, projected 0.0". Its own
  // matchup, with its own week, is on the Matchup tab.
  if (league.platform !== 'sleeper' || !league.platformLeagueId || !usesNflPrices(league.sport)) {
    return NextResponse.json({ supported: false as const, platform: league.platform })
  }

  const profile = await prisma.userProfile
    .findUnique({ where: { userId }, select: { sleeperUserId: true } })
    .catch(() => null)

  const center = await getMatchupCenter(league.platformLeagueId)
  if (!center) {
    return NextResponse.json(
      { supported: true as const, center: null, error: 'Matchup feed temporarily unavailable' },
      { status: 502 },
    )
  }
  return NextResponse.json({
    supported: true as const,
    viewerSleeperUserId: profile?.sleeperUserId ?? null,
    center,
  })
}
