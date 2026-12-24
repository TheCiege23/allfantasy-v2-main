import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireLeagueApiAccess } from '@/lib/api/require-league-access'
import { rateLimit } from '@/lib/rate-limit'
import { loadTradeAdvice } from '@/lib/decision-os/trade/loadTradeAdvice'
import { tradeGoalSchema } from '@/lib/decision-os/trade/tradeAlternatives'

const Body = z.object({ leagueId: z.string().min(1).max(64), goal: tradeGoalSchema, player: z.string().trim().min(1).max(120).optional() })

export async function POST(req: Request) {
  const body = Body.safeParse(await req.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: 'Choose a league and a trade goal.' }, { status: 400 })
  const gate = await requireLeagueApiAccess(body.data.leagueId)
  if (!gate.ok) return gate.response
  if (!rateLimit(`injury-trade-options:${gate.userId}`, 12, 60_000).success) {
    return NextResponse.json({ error: 'Try again shortly.' }, { status: 429 })
  }

  try {
    const advice = await loadTradeAdvice({
      leagueId: gate.leagueId, userId: gate.userId, give: [], get: [],
      grade: { graded: false, reason: '', basis: null },
      alternatives: { goal: body.data.goal, injuryOnly: true, injuredPlayerName: body.data.player },
      counters: 'none',
    })
    if (!advice.options) return NextResponse.json({ error: advice.reasons.find(Boolean) ?? 'This roster could not be read.' }, { status: 422 })
    return NextResponse.json({ options: advice.options })
  } catch {
    return NextResponse.json({ error: 'Injury replacement options could not be loaded.' }, { status: 503 })
  }
}
