import { commissionerAccessResponse } from '@/lib/league/commissionerAccess'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildLeagueHealthSummary } from '@/lib/league-health/leagueHealthSummary'

export const dynamic = 'force-dynamic'

/**
 * GET — a league's health for its commissioner: the Settings hub's meter (hub/LeagueHealthCard) and the Decide tab's
 * redraft panel (components/decide/RedraftCommishHealth.tsx). Every league, AllFantasy or imported, every format.
 *
 * ⚠ READ-ONLY, AND NO NEW SCORE. The whole read is lib/league-health/leagueHealthSummary.ts, the one function the
 * League Intelligence page uses too, so no two surfaces can disagree. Commissioners and co-commissioners.
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await ctx.params

  const refused = await commissionerAccessResponse(leagueId, userId, 'view')
  if (refused) return refused

  const body = await buildLeagueHealthSummary(leagueId, userId)
  if (!body) return NextResponse.json({ error: 'League not found' }, { status: 404 })
  return NextResponse.json(body)
}
