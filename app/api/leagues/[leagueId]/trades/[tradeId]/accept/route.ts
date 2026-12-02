import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { assertLeagueMember } from '@/lib/league/league-access'
import { acceptAfLeagueTrade } from '@/lib/league-trade-engine/tradeService'
import { evaluateTradeSettlementGuard } from '@/lib/sports-evidence/tradeSettlementGuard'
import { postDraftLockErrorResponse } from '@/lib/league/postDraftRosterLock'
import { dropsNeededResponseBody } from '@/lib/league-trade-engine/tradeDrops'

export const dynamic = 'force-dynamic'

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ leagueId: string; tradeId: string }> },
) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId, tradeId } = await ctx.params
  const gate = await assertLeagueMember(leagueId, userId)
  if (!gate.ok) return NextResponse.json({ error: 'Forbidden' }, { status: gate.status })

  // Reject-only certified guard, re-evaluated immediately before the authoritative acceptance/persistence.
  // Emits evidence; never grants permission; never blocks on its own today (engine does not enforce the
  // declared individual_game_time policy). Fails open on any error.
  const sports = await evaluateTradeSettlementGuard(leagueId, tradeId)
  if (sports.block) {
    return NextResponse.json({ error: `Trade blocked by certified game evidence: ${sports.reason}`, code: 'SPORTS_DATA_LOCK', sportsDataDecision: sports.decision }, { status: 409 })
  }

  // Players the accepting team drops as part of the trade (lib/league-trade-engine/tradeDrops.ts). No body, or no
  // `drops`, keeps what it named before.
  const body = (await req.json().catch(() => ({}))) as { drops?: unknown }
  const drops = Array.isArray(body?.drops) ? body.drops.map((d) => String(d)) : undefined

  try {
    const out = await acceptAfLeagueTrade({ tradeId, leagueId, userId, ...(drops ? { drops } : {}) })
    return NextResponse.json({ ok: true, ...out, ...(sports.decision ? { sportsDataDecision: sports.decision } : {}) })
  } catch (e) {
    const locked = postDraftLockErrorResponse(e)
    if (locked) return NextResponse.json(locked.body, { status: locked.status })
    // Over the roster limit: the manager chooses drops and accepts again.
    const needed = await dropsNeededResponseBody(e, leagueId)
    if (needed) return NextResponse.json(needed, { status: 409 })
    const msg = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ error: msg }, { status: 400 })
  }
}
