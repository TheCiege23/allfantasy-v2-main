import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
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

export async function GET(_: Request, ctx: Context) {
  const auth = await access(ctx)
  if (auth.error) return auth.error
  return NextResponse.json({ jobs: await listSeasonActions(auth.leagueId) })
}

export async function POST(req: Request, ctx: Context) {
  const auth = await access(ctx)
  if (auth.error) return auth.error
  const input = scheduleRequest.safeParse(await req.json().catch(() => null))
  if (!input.success) return NextResponse.json({ error: 'Invalid season action or time' }, { status: 400 })
  const scheduledFor = new Date(input.data.scheduledFor)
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
