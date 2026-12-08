import { getServerSession } from 'next-auth'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { resolveLeagueMembership } from '@/lib/league-access'
import { rateLimit } from '@/lib/rate-limit'
import { watchTradeRef } from '@/lib/decision-os/trade/tradeWatch'
import { readTradeWatch, removeTradeWatch, startTradeWatch } from '@/lib/decision-os/trade/tradeWatchStore'

const Body = z.object({ action: z.enum(['read', 'start', 'stop']), leagueId: z.string().min(1).max(64), trade: watchTradeRef })

export async function POST(request: Request) {
  const session = await getServerSession(authOptions as never) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })
  if (!rateLimit(`trade-watch:${userId}`, 40, 60_000).success) return NextResponse.json({ error: 'Try again shortly.' }, { status: 429 })
  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid trade reference.' }, { status: 400 })
  const { action, leagueId, trade } = parsed.data
  if (!(await resolveLeagueMembership(leagueId, userId)).ok) return NextResponse.json({ error: 'League access required.' }, { status: 403 })
  const identity = { leagueId, trade, userId }
  if (action === 'stop') {
    await removeTradeWatch(identity)
    return NextResponse.json({ watch: null })
  }
  const watch = action === 'start' ? await startTradeWatch(identity) : await readTradeWatch(identity)
  if (action === 'start' && !watch) return NextResponse.json({ error: 'Only your pending, reviewable offers can be watched.' }, { status: 409 })
  return NextResponse.json({ watch: watch && { state: watch.state, checkedAt: watch.checkedAt, changes: watch.changes } },
    { headers: { 'Cache-Control': 'private, no-store' } })
}
