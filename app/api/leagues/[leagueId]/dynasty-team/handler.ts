import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { resolveLeagueMembership } from '@/lib/league-access'
import { createLeagueContext } from '@/lib/core-app/leagueContext'
import { resolvePairedHalf } from '@/lib/core-app/leaguePairing'
import { getMyTeamWorkspace } from '@/lib/core-app/myTeam'
import { resolveCoreDepth } from '@/lib/core-app/corePaywall'
import { afIntelligenceFor } from '@/lib/core-app/afIntelligenceWithhold'
const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: Request, { params }: { params: Promise<{ leagueId: string }> }) {
  const session = await getServerSession(authOptions as never) as { user?: { id?: string; email?: string } } | null
  const userId = session?.user?.id
  if (!userId) return new Response(null, { status: 401 })
  const { leagueId } = await params
  if (!(await resolveLeagueMembership(leagueId, userId)).ok) return new Response(null, { status: 403 })
  const ctx = createLeagueContext(leagueId, userId)
  const league = await ctx.league()
  if (!league) return new Response(null, { status: 404 })
  const pair = resolvePairedHalf(leagueId, userId, { includeOperationalSummary: false, leagueContext: ctx }).catch(() => null)
  const [workspace, access] = await Promise.all([
    getMyTeamWorkspace(leagueId, userId, ctx, pair),
    resolveCoreDepth(userId, 'af_intelligence', { email: session?.user?.email }),
  ])
  if (!workspace.pro) return new Response(null, { status: 404, headers })
  return Response.json({
    leagueId,
    data: afIntelligenceFor(workspace.pro, access),
    collegeRoster: afIntelligenceFor(workspace.college, access),
  }, { headers })
}
