/**
 * POST /api/core/players/lineup-swap — the player card's "Swap now", for a lineup set on AllFantasy.
 *
 * Body: `{ leagueId, rosterId, startId, benchId }`. Answers with a CONFIRM CARD, never a change:
 * `{ ok: true, card, cautions }`, whose signed token the second tap sends to
 * POST /api/chimmy/actions/confirm — the one route that writes a suggested lineup, which checks
 * everything again and runs a card once. A refusal is a normal answer (200, `ok: false`, a code the
 * screen words itself), because "his game has started" is not an error.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'

import { authOptions } from '@/lib/auth'
import { proposeLineupSwap } from '@/lib/chimmy/actions/lineupAction'
import { buildRateLimit429, consumeRateLimit } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

/** Ids only; anything else is refused before a query runs. */
const id = (v: unknown): string | null => (typeof v === 'string' && /^[A-Za-z0-9_:.-]{1,64}$/.test(v.trim()) ? v.trim() : null)

export async function POST(req: NextRequest) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ ok: false, error: 'UNAUTHENTICATED' }, { status: 401 })

  const rl = consumeRateLimit({ scope: 'players', action: 'lineup_swap', sleeperUsername: userId, maxRequests: 20, windowMs: 60_000 })
  if (!rl.success) {
    return NextResponse.json(buildRateLimit429({ message: 'Too many lineup requests. Try again in a moment.', rl }), {
      status: 429,
      headers: { 'Retry-After': String(rl.retryAfterSec) },
    })
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const leagueId = id(body?.leagueId)
  const startId = id(body?.startId)
  const benchId = id(body?.benchId)
  // The team is required: with two teams in a league, guessing one could change the wrong lineup.
  const rosterId = id(body?.rosterId)
  if (!leagueId || !rosterId || !startId || !benchId || startId === benchId) {
    return NextResponse.json({ ok: false, error: 'BAD_REQUEST' }, { status: 400 })
  }

  try {
    return NextResponse.json(await proposeLineupSwap({ leagueId, userId, rosterId, startId, benchId }))
  } catch (e) {
    console.error('[lineup-swap] could not prepare a swap', e instanceof Error ? e.message : 'unknown error')
    return NextResponse.json({ ok: false, code: 'unavailable' })
  }
}
