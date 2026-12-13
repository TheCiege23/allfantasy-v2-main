import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { seasonChoices } from '@/lib/specialty-automation/seasonChoices'
import { authOptions } from '@/lib/auth'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { ReviewRequired, scheduleRequest } from '@/lib/specialty-automation/seasonActions'
import { cancelSeasonAction, listSeasonActions, scheduleSeasonAction } from '@/lib/specialty-automation/seasonActionJobs'

export const dynamic = 'force-dynamic'
type Context = { params: Promise<{ leagueId: string }> }

async function access(ctx: Context) {
  const { leagueId } = await ctx.params
  const session = await getServerSession(authOptions)
  const userId = (session?.user as { id?: string } | undefined)?.id
  if (!userId) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  if (!await canCommissionerAct(leagueId, userId, 'head')) {
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
  }
  return { leagueId, userId }
}

export async function GET(req: Request, ctx: Context) {
  const auth = await access(ctx)
  if (auth.error) return auth.error
  const query = new URL(req.url).searchParams
  if (query.get('check') === 'week') {
    const { checkLeagueWeek } = await import('@/lib/season-week/checkLeagueWeek')
    const check = await checkLeagueWeek(auth.leagueId, auth.userId)
    if (!check) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    return NextResponse.json({ check }, { headers: { 'Cache-Control': 'private, no-store' } })
  }
  const season = query.get('season')
  if (season !== null && !/^(20\d\d|2100)$/.test(season)) {
    return NextResponse.json({ error: 'Invalid season' }, { status: 400 })
  }
  try {
    const choices = season === null ? undefined : await seasonChoices(auth.leagueId, auth.userId, Number(season))
    return NextResponse.json({ choices, jobs: await listSeasonActions(auth.leagueId, auth.userId) }, {
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (error) {
    if (error instanceof ReviewRequired) return NextResponse.json({ error: error.message }, { status: 403 })
    throw error
  }
}

export async function POST(req: Request, ctx: Context) {
  const auth = await access(ctx)
  if (auth.error) return auth.error
  const input = scheduleRequest.safeParse(await req.json().catch(() => null))
  if (!input.success) return NextResponse.json({ error: 'Invalid season action or time' }, { status: 400 })
  const { action } = input.data
  const scheduledFor = new Date(input.data.scheduledFor)
  if (scheduledFor.getTime() <= Date.now()) return NextResponse.json({ error: 'Choose a future time' }, { status: 400 })
  if ((action.kind === 'vampire_swap' && (action.vampireRosterId === action.opponentRosterId ||
      action.givePlayerId === action.takePlayerId)) ||
      (action.kind === 'royal_standings' && (!action.legs.some(l => l.leagueId === auth.leagueId) ||
       new Set(action.legs.map(l => l.leagueId)).size !== action.legs.length))) {
    return NextResponse.json({ error: 'Check the selected teams, players or leagues' }, { status: 400 })
  }
  try {
    const job = await scheduleSeasonAction(auth.leagueId, auth.userId, input.data.action, scheduledFor)
    return NextResponse.json({ job })
  } catch (error) {
    if (error instanceof ReviewRequired) return NextResponse.json({ error: error.message }, { status: 409 })
    if (['P2002', 'P2025'].includes((error as { code?: string })?.code ?? '')) {
      return NextResponse.json({ error: 'Schedule changed. Reload the job list.' }, { status: 409 })
    }
    throw error
  }
}

export async function DELETE(req: Request, ctx: Context) {
  const auth = await access(ctx)
  if (auth.error) return auth.error
  const id = new URL(req.url).searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'Job ID required' }, { status: 400 })
  const result = await cancelSeasonAction(auth.leagueId, auth.userId, id)
  return NextResponse.json({ cancelled: result.count === 1 }, { status: result.count ? 200 : 409 })
}
