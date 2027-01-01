/**
 * GET — commissioner / co-commissioner: every chore AllFantasy does in this league, whether it is on, how its switch is
 * saved, and what it did in the last seven days (lib/commissioner-hub/runsItself.ts). Read-only: each switch is saved by
 * the endpoint it always had, which checks the role and the plan again.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { readRunsItself } from '@/lib/commissioner-hub/runsItselfService'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ leagueId: string }> | { leagueId: string } }

export async function GET(_req: NextRequest, ctx: Ctx) {
  const { leagueId } = await ctx.params
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!(await canCommissionerAct(leagueId, userId, 'view'))) return NextResponse.json({ error: 'Commissioner only' }, { status: 403 })
  const view = await readRunsItself(leagueId, userId)
  if (!view) return NextResponse.json({ error: 'League not found' }, { status: 404 })
  return NextResponse.json(view, { headers: { 'Cache-Control': 'private, no-store' } })
}
