import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { resolveLeagueMembership } from '@/lib/league-access'
import { createLeagueContext } from '@/lib/core-app/leagueContext'
import { resolveCorePaywall } from '@/lib/core-app/corePaywall'
import { afIntelligenceFor } from '@/lib/core-app/afIntelligenceWithhold'
import { getMyTeamData } from '@/lib/core-app/myTeam'
import { warPriorities } from '@/lib/core-app/warPriorities'
import { getScoutData } from '@/lib/core-app/scout'
import { loadGameDayTriage } from '@/lib/core-app/gameDayTriageLoader'
import { loadScoutEdgeForScreen } from '@/lib/competitive-edge/scoutEdgeLoader'
import { loadWarLeagueStrategy } from '@/lib/core-app/warRoomLeagueLoader'
import { getDashboardLeagueListForUser } from '@/lib/dashboard/get-dashboard-league-list'
import { toPlayedLeagues } from '@/lib/core-app/playedLeagues'
import { resolveLeagueCardTypeKey } from '@/lib/league-media/leagueTypeMedia'
import type { UserLeague } from '@/app/dashboard/types'
import type { LeagueRoomData } from '@/components/core-app/screens/LeagueWarRoom'

const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: Request, { params }: { params: Promise<{ leagueId: string }> }) {
  const session = await getServerSession(authOptions as never) as { user?: { id?: string; email?: string } } | null
  const userId = session?.user?.id
  if (!userId) return new Response(null, { status: 401 })
  const { leagueId } = await params
  if (!(await resolveLeagueMembership(leagueId, userId)).ok) return new Response(null, { status: 403 })

  const ctx = createLeagueContext(leagueId, userId)
  const now = new Date()
  const access = await resolveCorePaywall(userId, { email: session?.user?.email, now })
  if (new URL(request.url).searchParams.get('view') === 'priorities') {
    const team = await getMyTeamData(leagueId, userId, ctx, { savedRosterOnly: true })
    return Response.json(team ? warPriorities(afIntelligenceFor(team, access.af_intelligence), Date.now()) : null, { headers })
  }

  const scoutEdgeAccess = access.competitive_edge
  const warTradesAccess = access.trade_depth
  const [scout, leagueGamePlan, scoutEdge, warStrategy] = await Promise.all([
    getScoutData(leagueId, userId, ctx),
    loadGameDayTriage(userId, [leagueId]).catch(() => null),
    loadScoutEdgeForScreen({ leagueId, userId, access: scoutEdgeAccess }),
    getDashboardLeagueListForUser(userId, { rosterDetail: 'count', requireCoreLeagues: true }).then(list => {
      const allLeagues = toPlayedLeagues(list.leagues as unknown as UserLeague[])
      const league = allLeagues.find(l => l.id === leagueId)
      if (!league) return null
      return loadWarLeagueStrategy({ userId, league, allLeagues, now, format: resolveLeagueCardTypeKey(league),
        tradesUnlocked: warTradesAccess.unlocked })
    }).catch(() => null),
  ])
  if (!scout) return new Response(null, { status: 404 })
  return Response.json({ scout, leagueGamePlan, scoutEdge, scoutEdgeAccess, warTradesAccess,
    warStrategy, nowIso: new Date().toISOString() } satisfies LeagueRoomData, { headers })
}
