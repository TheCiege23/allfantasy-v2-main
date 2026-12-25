/**
 * Position limits (lib/league/positionLimits.ts): the most players of one position a team may hold.
 *
 *   GET   any member: the limits, the positions one can be set on, and teams already over
 *   POST  { limits: { QB: 3 } }  through the league settings save, so the commissioner check, the co-commissioner
 *         permissions, the settings lock and the audit log all apply
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { executeLeagueSettingsPatch } from '@/lib/league/execute-league-settings-patch'
import { POSITION_LIMITS_SETTINGS_KEY } from '@/lib/league/positionLimits'
import { readPositionLimitsView } from '@/lib/league/positionLimitsView'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ leagueId: string }> | { leagueId: string } }

async function sessionUserId(): Promise<string | null> {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  return session?.user?.id ?? null
}

export async function GET(_req: NextRequest, ctx: Ctx) {
  const { leagueId } = await ctx.params
  const userId = await sessionUserId()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const read = await readPositionLimitsView(leagueId, userId)
  if (!read.ok) return NextResponse.json({ error: read.status === 404 ? 'League not found' : 'Forbidden' }, { status: read.status })
  return NextResponse.json(read.view, { headers: { 'Cache-Control': 'private, no-store' } })
}

export async function POST(req: NextRequest, ctx: Ctx) {
  const { leagueId } = await ctx.params
  const userId = await sessionUserId()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = (await req.json().catch(() => null)) as { limits?: unknown } | null
  if (!body || !body.limits || typeof body.limits !== 'object') return NextResponse.json({ error: 'Send the limits to save.' }, { status: 400 })
  return executeLeagueSettingsPatch(userId, { leagueId, settingsMerge: { [POSITION_LIMITS_SETTINGS_KEY]: body.limits } })
}
