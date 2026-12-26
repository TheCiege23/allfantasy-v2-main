import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { commissionerAccessResponse } from '@/lib/league/commissionerAccess'
import { nativeSwitchRefusal, readNativeSwitchAccess } from '@/lib/league/nativeSwitchAccess'
import { checkNativeReadiness } from '@/lib/league/nativeReadiness'

export const dynamic = 'force-dynamic'

/**
 * GET — could this imported league switch to running on AllFantasy, and what is in the way?
 *
 * Read-only: it runs the switchover's checks and writes nothing
 * (docs/league-import/IN_PLACE_NATIVE_CONVERSION_PLAN.md §7 step 1). Head commissioner only, the same
 * bar the switch itself will have — a co-commissioner cannot turn a league native, so they are not
 * shown a checklist for it. Whoever imported the league is refused too when its platform names someone else as the
 * commissioner (403 `not_host_commissioner`, with the names). When the import stored no commissioner, the report carries
 * `confirmCommissioner: true` and the card asks (lib/league/nativeSwitchAccess.ts).
 */
export async function GET(_req: Request, ctx: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await ctx.params
  if (!leagueId) return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })

  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  // The one commissioner rule (lib/league/commissionerAccess.ts), head only: the switch is not a co-commissioner's call.
  const refused = await commissionerAccessResponse(leagueId, userId, 'head')
  if (refused) return refused

  try {
    const access = await readNativeSwitchAccess(leagueId, userId, 'switch')
    if (access.kind === 'refused') return nativeSwitchRefusal(access)!
    const report = await checkNativeReadiness(prisma, leagueId)
    if (!report) return NextResponse.json({ error: 'League not found' }, { status: 404 })
    return NextResponse.json(access.kind === 'confirm' ? { ...report, confirmCommissioner: true } : report, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('[native-readiness] check failed', JSON.stringify({ leagueId, error: error instanceof Error ? error.message : String(error) }))
    return NextResponse.json({ error: 'Could not check this league right now.' }, { status: 500 })
  }
}
