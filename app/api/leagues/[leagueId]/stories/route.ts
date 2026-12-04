import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { resolveLeagueAccess } from '@/lib/league-access'
import { LEAGUE_PAGE_STORY_TYPES } from '@/lib/redraft/playoffStoryBuilder'

/**
 * GET /api/leagues/[leagueId]/stories — the League page's story section: the latest weekly storyline
 * (lib/redraft/weeklyStoryline.ts) and the draft recap (lib/league/format-artifact-service.ts). Members only; free for
 * every member (owner, 2026-11-29). Reads Postgres only.
 */
export async function GET(_req: Request, props: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await props.params
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const access = await resolveLeagueAccess(leagueId, session.user.id)
  if (!access?.isMember) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const [weekly, recap] = await Promise.all([
    prisma.leagueStoryline.findFirst({
      // In the postseason the latest story is a playoff round's or the championship's (lib/redraft/playoffStoryline.ts).
      where: { leagueId, storyType: { in: LEAGUE_PAGE_STORY_TYPES } },
      orderBy: [{ season: 'desc' }, { week: 'desc' }, { updatedAt: 'desc' }],
      select: { week: true, season: true, title: true, summary: true, body: true, updatedAt: true },
    }),
    prisma.draftRecap.findFirst({
      where: { leagueId },
      orderBy: { updatedAt: 'desc' },
      select: { title: true, summary: true, updatedAt: true },
    }),
  ])
  return NextResponse.json(
    {
      weekly: weekly ? { ...weekly, updatedAt: weekly.updatedAt.toISOString() } : null,
      draftRecap: recap ? { ...recap, updatedAt: recap.updatedAt.toISOString() } : null,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
