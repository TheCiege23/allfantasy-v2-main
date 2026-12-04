/**
 * Quick-join public chopped (Guilly) leagues — free, system-run, fill and start by themselves.
 *
 * GET  — the sports on offer and the open leagues (sport, seats filled, draft time), with the
 *        viewer's own marked. Signed-out viewers see the list too.
 * POST — { sport, leagueId? } puts the signed-in user in the fullest open league of that sport, or a new one.
 *        A leagueId the user tapped is used while it is still joinable.
 *        Idempotent: someone already in an open public league of the sport is returned to it.
 *
 * Logic lives in lib/public-quick-join/publicQuickJoinService.ts. 🛑 No money: no dues, no prizes.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { rateLimit } from '@/lib/rate-limit'
import { getPublicChoppedOverview, quickJoinPublicChoppedLeague } from '@/lib/public-quick-join/publicQuickJoinService'

export const dynamic = 'force-dynamic'

/** Quick joins a user may attempt per minute (a joined user is returned to their league, so 5 is plenty). */
const QUICK_JOINS_PER_MINUTE = 5

async function sessionUserId(): Promise<string | null> {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  return session?.user?.id ?? null
}

export async function GET() {
  const userId = await sessionUserId()
  try {
    return NextResponse.json(await getPublicChoppedOverview(userId))
  } catch (error) {
    console.error('[public-chopped] overview failed', error instanceof Error ? error.message : String(error))
    return NextResponse.json({ error: 'Could not load open leagues' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const userId = await sessionUserId()
  if (!userId) return NextResponse.json({ error: 'Sign in to join a league' }, { status: 401 })
  if (!rateLimit(`public-chopped-join:${userId}`, QUICK_JOINS_PER_MINUTE, 60_000).success) {
    return NextResponse.json({ error: 'Too many tries. Wait a minute and try again.', code: 'rate_limited' }, { status: 429 })
  }
  const body = (await req.json().catch(() => ({}))) as { sport?: unknown; leagueId?: unknown }
  try {
    const result = await quickJoinPublicChoppedLeague({
      userId,
      sport: typeof body.sport === 'string' ? body.sport : '',
      leagueId: typeof body.leagueId === 'string' ? body.leagueId : null,
    })
    if (!result.ok) return NextResponse.json({ error: result.error, code: result.code }, { status: result.status })
    return NextResponse.json({ ...result, href: `/league/${result.leagueId}` })
  } catch (error) {
    console.error('[public-chopped] quick join failed', error instanceof Error ? error.message : String(error))
    return NextResponse.json({ error: 'Could not join a league right now. Try again.' }, { status: 500 })
  }
}
