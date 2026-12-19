import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { resolveLeagueMembership } from '@/lib/league-access'
import { createLeagueContext } from '@/lib/core-app/leagueContext'
import { loadWaiverEdgeForScreen } from '@/lib/competitive-edge/waiverEdgeLoader'
import { getWaiversData } from '@/lib/core-app/waivers'
import { resolveCorePaywall } from '@/lib/core-app/corePaywall'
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
  const [waivers, access] = await Promise.all([
    getWaiversData(leagueId, userId, ctx),
    resolveCorePaywall(userId, { email: session?.user?.email }),
  ])
  if (!waivers) return new Response(null, { status: 404, headers })
  const edgeAccess = access.competitive_edge
  const edge = await loadWaiverEdgeForScreen({ waivers, access: edgeAccess, userId })
  return Response.json({ data: afIntelligenceFor(waivers, access.af_intelligence), edge, edgeAccess }, { headers })
}
