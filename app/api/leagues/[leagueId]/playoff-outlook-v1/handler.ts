import { NextResponse } from 'next/server'
import { requireLeagueApiAccess } from '@/lib/api/require-league-access'
import { leagueOutlook } from '@/lib/core/forecast/leagueOutlook'

export async function GET(_req: Request, ctx: { params: Promise<{ leagueId: string }> }) {
  const gate = await requireLeagueApiAccess((await ctx.params).leagueId)
  if (!gate.ok) return gate.response
  const headers = { 'Cache-Control': 'private, no-store' }
  try {
    const outlook = await leagueOutlook(gate.leagueId, gate.userId)
    return NextResponse.json({ version: 1, outlook }, { headers })
  } catch {
    return NextResponse.json({ error: 'Forecast temporarily unavailable' }, { status: 503, headers })
  }
}
