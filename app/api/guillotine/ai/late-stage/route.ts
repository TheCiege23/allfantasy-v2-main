import { NextRequest, NextResponse } from 'next/server'
import { generateLateStageStrategy } from '@/lib/guillotine/ai/lateStageRebuildEngine'
import { requireAfSub } from '@/lib/redraft/ai/requireAfSub'
import { guillotineSeasonLeagueForMember, rosterIsInLeague } from '@/lib/guillotine/ai/seasonAccess'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

export async function POST(req: NextRequest) {
  const gate = await requireAfSub()
  if (gate instanceof Response) return gate
  const userId = gate

  let body: { rosterId?: string; seasonId?: string }
  try {
    body = (await req.json()) as typeof body
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  if (!body.rosterId || !body.seasonId) {
    return NextResponse.json({ error: 'rosterId and seasonId required' }, { status: 400 })
  }

  // Not found and not yours read the same, so an id cannot be probed (lib/guillotine/ai/seasonAccess.ts).
  const leagueId = await guillotineSeasonLeagueForMember(body.seasonId, userId)
  if (!leagueId || !(await rosterIsInLeague(leagueId, body.rosterId))) {
    return NextResponse.json({ error: 'Season not found' }, { status: 404 })
  }

  const strategy = await generateLateStageStrategy(body.rosterId, body.seasonId)
  return NextResponse.json({ strategy })
}
