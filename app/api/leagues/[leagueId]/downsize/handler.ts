/**
 * The old league-downsizing tool, retired 2026-12-30. It read a roster only when it was stored as a plain list and
 * wrote an empty one otherwise, so merging two teams could erase both; it also left the season, the schedule and the
 * entry slots at the old size. Removing teams lives in League settings › General (`contractDynastyLeague`), or on the
 * platform that runs an imported league. This route now only says which.
 */

import { assertCommissionerAccess } from '@/lib/league/commissionerAccess'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { isDynastyFamilyLeague } from '@/lib/redraft/offseason/dynastyFamily'
import { importedPlatformLabel } from '@/lib/dashboard/platform-label'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ leagueId: string }> }

/** `dynasty`: the hosted leagues with a "Remove teams" tool; the others change the number of teams before drafting. */
type LeagueHost = { hosted: boolean; dynasty: boolean; platform: string | null }

async function readLeagueHost(ctx: Ctx): Promise<NextResponse | LeagueHost> {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId } = await ctx.params
  if (!leagueId) return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })

  try {
    await assertCommissionerAccess(leagueId, userId, 'view')
  } catch {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const league = await prisma.league.findFirst({ where: { id: leagueId }, select: { platform: true, leagueType: true, isDynasty: true } })
  if (!league) return NextResponse.json({ error: 'League not found' }, { status: 404 })
  const hosted = isNativePlatform(league.platform)
  return { hosted, dynasty: isDynastyFamilyLeague(league), platform: hosted ? null : importedPlatformLabel(league.platform) }
}

/** Where this league's teams are removed. */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const host = await readLeagueHost(ctx)
  return host instanceof NextResponse ? host : NextResponse.json(host)
}

/** Always refused, before any roster is read or anything is written. */
export async function POST(_req: NextRequest, ctx: Ctx) {
  const host = await readLeagueHost(ctx)
  if (host instanceof NextResponse) return host
  return NextResponse.json(
    {
      error: host.hosted
        ? 'Change the number of teams in League settings, under General.'
        : `Remove teams on ${host.platform ?? 'the site that runs this league'}. AllFantasy picks up the change.`,
      code: 'DOWNSIZE_TOOL_RETIRED',
    },
    { status: 409 },
  )
}
