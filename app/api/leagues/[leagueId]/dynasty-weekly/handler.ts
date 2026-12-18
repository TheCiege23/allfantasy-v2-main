import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { resolveLeagueMembership } from '@/lib/league-access'
import { createLeagueContext } from '@/lib/core-app/leagueContext'
import { getLeagueHomeData } from '@/lib/core-app/leagueHome'
import { loadYourGamesLeft } from '@/lib/core-app/remainingScheduleLoader'

export async function GET(request: Request, { params }: { params: Promise<{ leagueId: string }> }) {
  const session = await getServerSession(authOptions as never) as { user?: { id?: string } } | null
  const user = session?.user?.id
  if (!user) return new Response(null, { status: 401 })
  const { leagueId } = await params
  if (!(await resolveLeagueMembership(leagueId, user)).ok) return new Response(null, { status: 403 })

  const ctx = createLeagueContext(leagueId, user)
  const week = Number(new URL(request.url).searchParams.get('week'))
  const home = await getLeagueHomeData(leagueId, user, Number.isInteger(week) && week > 0 ? week : null, ctx)
  if (!home) return new Response(null, { status: 404 })
  // Keep private home panels (commissioner, trade and roster data) off this endpoint.
  const { league, weekPicker, calendar, timeline, matchup, scoreboard } = home
  const gamesLeft = await loadYourGamesLeft(leagueId, user, ctx, weekPicker?.current ?? league.currentWeek).catch(() => null)
  return Response.json({ data: { league, weekPicker, calendar, timeline, matchup, scoreboard }, gamesLeft },
    { headers: { 'Cache-Control': 'private, no-store' } })
}
