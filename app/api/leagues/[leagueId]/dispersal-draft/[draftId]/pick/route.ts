import { DispersalPickError } from '@/lib/dispersal-draft/types'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import {
  canSubmitDispersalPickForUser,
  getCurrentUserRosterIdForLeague,
} from '@/lib/live-draft-engine/auth'
import { requireDispersalDraftForLeague } from '@/lib/league/dispersal-draft-route-helpers'
import { DispersalDraftEngine } from '@/lib/dispersal-draft/DispersalDraftEngine'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest, ctx: { params: Promise<{ leagueId: string; draftId: string }> }) {
  try {
    const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
    const userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { leagueId, draftId } = await ctx.params
    if (!leagueId || !draftId) return NextResponse.json({ error: 'Missing params' }, { status: 400 })

    try {
      await requireDispersalDraftForLeague(draftId, leagueId)
    } catch (e) {
      const status = (e as Error & { status?: number }).status ?? 404
      return NextResponse.json({ error: 'Draft not found' }, { status })
    }

    const body = (await req.json().catch(() => ({}))) as { assetId?: string; rosterId?: string; dropPlayerId?: string }
    const assetId = typeof body.assetId === 'string' ? body.assetId : ''
    if (!assetId) return NextResponse.json({ error: 'assetId required' }, { status: 400 })

    let rosterId = typeof body.rosterId === 'string' ? body.rosterId.trim() : ''
    if (!rosterId) {
      const mine = await getCurrentUserRosterIdForLeague(leagueId, userId)
      if (!mine) return NextResponse.json({ error: 'No roster in this league' }, { status: 403 })
      rosterId = mine
    }

    if (!(await canSubmitDispersalPickForUser(leagueId, userId, rosterId))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    try {
      // A full roster names its drop with the claim, as a waiver claim does (owner, 2026-11-30).
      const dropPlayerId = typeof body.dropPlayerId === 'string' && body.dropPlayerId.trim() ? body.dropPlayerId.trim() : null
      const state = await DispersalDraftEngine.makePick(draftId, rosterId, assetId, { dropPlayerId })
      return NextResponse.json(state)
    } catch (e) {
      if (e instanceof DispersalPickError) {
        // A pick the team can fix (choose a drop, choose another asset): nothing was written.
        return NextResponse.json({ error: e.message, code: e.code, dropOptions: e.dropOptions }, { status: 409 })
      }
      const msg = e instanceof Error ? e.message : 'Pick failed'
      console.error('[dispersal-draft/[draftId]/pick POST inner]', msg, e instanceof Error ? e.stack : '')
      const isConflict =
        typeof msg === 'string' &&
        (msg.includes('serialization failure') ||
          msg.includes('could not serialize') ||
          msg.includes('deadlock') ||
          msg.includes('P2034'))
      if (isConflict) {
        return NextResponse.json(
          { error: 'Pick conflict — draft state changed. Refresh and try again.', code: 'PICK_CONFLICT' },
          { status: 409 }
        )
      }
      const st = msg === 'Not your pick' || msg.includes('Not your pick') ? 409 : 400
      return NextResponse.json({ error: msg }, { status: st })
    }
  } catch (err) {
    const e = err instanceof Error ? err : new Error(String(err))
    console.error('[dispersal-draft/[draftId]/pick POST]', e.message, e.stack)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
