import { DispersalPickError } from '@/lib/dispersal-draft/types'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { canAccessLeagueDraft, canSubmitDispersalPickForUser } from '@/lib/live-draft-engine/auth'
import {
  getRosterIdForLeagueUser,
  requireDispersalDraftForLeague,
} from '@/lib/league/dispersal-draft-route-helpers'
import { getDispersalDraftDetail } from '@/lib/dispersal-draft/dispersal-draft-detail'
import { DispersalDraftEngine } from '@/lib/dispersal-draft/DispersalDraftEngine'
import { prisma } from '@/lib/prisma'
import { requireEntitlement } from '@/lib/subscription/requireEntitlement'

export const dynamic = 'force-dynamic'

export async function GET(_req: NextRequest, ctx: { params: Promise<{ leagueId: string; draftId: string }> }) {
  try {
    const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
    const userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { leagueId, draftId } = await ctx.params
    if (!leagueId || !draftId) return NextResponse.json({ error: 'Missing params' }, { status: 400 })

    if (!(await canAccessLeagueDraft(leagueId, userId))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const state = await DispersalDraftEngine.getDraftState(draftId)
    if (!state || state.leagueId !== leagueId) {
      return NextResponse.json({ error: 'Draft not found' }, { status: 404 })
    }
    return NextResponse.json(state)
  } catch (err: unknown) {
    const e = err instanceof Error ? err : new Error(String(err))
    console.error('[dispersal-draft/[draftId] GET]', e?.message, e?.stack)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

type PatchBody = {
  /** A full roster's drop, named with the claim (owner, 2026-11-30). */
  dropPlayerId?: string
  action?: string
  playerId?: string
  isAutoPick?: boolean
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ leagueId: string; draftId: string }> }) {
  try {
    const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
    const userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { leagueId, draftId } = await ctx.params
    if (!leagueId || !draftId) return NextResponse.json({ error: 'Missing params' }, { status: 400 })

    if (!(await canAccessLeagueDraft(leagueId, userId))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    await requireDispersalDraftForLeague(draftId, leagueId)

    const body = (await req.json().catch(() => ({}))) as PatchBody
    const action = body.action

    if (action === 'start') {
      const ent = await requireEntitlement('commissioner_dispersal_draft')
      if (ent instanceof NextResponse) return ent
      const uid = ent
      if (!(await canCommissionerAct(leagueId, uid, 'league'))) {
        return NextResponse.json({ error: 'Only the commissioner or co-commissioner can start the draft.' }, { status: 403 })
      }
      try {
        const state = await DispersalDraftEngine.startDraft(draftId, uid)
        const detail = await getDispersalDraftDetail(leagueId, draftId)
        return NextResponse.json({ state, detail })
      } catch (e) {
        console.error('[dispersal-draft/[draftId] PATCH start]', e instanceof Error ? e.message : e, e instanceof Error ? e.stack : '')
        const msg = e instanceof Error ? e.message : 'Start failed'
        return NextResponse.json({ error: msg }, { status: 400 })
      }
    }

    if (action === 'make_pick') {
      const pid = typeof body.playerId === 'string' ? body.playerId.trim() : ''
      if (!pid) return NextResponse.json({ error: 'playerId required' }, { status: 400 })
      const rosterId = await getRosterIdForLeagueUser(leagueId, userId)
      if (!rosterId) return NextResponse.json({ error: 'No roster for user in this league' }, { status: 400 })
      try {
        const dropPlayerId = typeof body.dropPlayerId === 'string' && body.dropPlayerId.trim() ? body.dropPlayerId.trim() : null
        const state = await DispersalDraftEngine.makePick(draftId, rosterId, pid, {
          isAutoPick: body.isAutoPick === true,
          dropPlayerId,
        })
        const detail = await getDispersalDraftDetail(leagueId, draftId)
        return NextResponse.json({ state, detail })
      } catch (e) {
        if (e instanceof DispersalPickError) return NextResponse.json({ error: e.message, code: e.code, dropOptions: e.dropOptions }, { status: 409 })
        console.error('[dispersal-draft/[draftId] PATCH make_pick]', e instanceof Error ? e.message : e, e instanceof Error ? e.stack : '')
        const msg = e instanceof Error ? e.message : 'Pick failed'
        return NextResponse.json({ error: msg }, { status: 400 })
      }
    }

    if (action === 'auto_pick') {
      const rosterId = await getRosterIdForLeagueUser(leagueId, userId)
      if (!rosterId) return NextResponse.json({ error: 'No roster for user in this league' }, { status: 400 })
      try {
        const state = await DispersalDraftEngine.advancePickOnTimeout(draftId, rosterId)
        const detail = await getDispersalDraftDetail(leagueId, draftId)
        return NextResponse.json({ state, detail })
      } catch (e) {
        console.error('[dispersal-draft/[draftId] PATCH auto_pick]', e instanceof Error ? e.message : e, e instanceof Error ? e.stack : '')
        const msg = e instanceof Error ? e.message : 'Auto-pick failed'
        return NextResponse.json({ error: msg }, { status: 400 })
      }
    }

    // Any member's page may nudge a pick whose clock has run out; the server reads the expiry from the
    // draft itself (DispersalDraftEngine.advanceExpiredPick), so asking early does nothing.
    if (action === 'advance_expired') {
      const state = (await DispersalDraftEngine.advanceExpiredPick(draftId)) ?? (await DispersalDraftEngine.getDraftState(draftId))
      const detail = await getDispersalDraftDetail(leagueId, draftId)
      return NextResponse.json({ state, detail })
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  } catch (err: unknown) {
    const e = err instanceof Error ? err : new Error(String(err))
    console.error('[dispersal-draft/[draftId] PATCH]', e?.message, e?.stack)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

type PostBody = {
  action?: string
  assetId?: string
  playerId?: string
  rosterId?: string
  isAutoPick?: boolean
  /** A full roster's drop, named with the claim (owner, 2026-11-30). */
  dropPlayerId?: string
}

/**
 * Legacy/alternate clients that POST instead of PATCH (same actions).
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ leagueId: string; draftId: string }> }) {
  try {
    const dispersalDraftClient = prisma.dispersalDraft
    const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
    const userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { leagueId, draftId } = await ctx.params
    if (!leagueId || !draftId) return NextResponse.json({ error: 'Missing params' }, { status: 400 })

    if (!(await canAccessLeagueDraft(leagueId, userId))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    await requireDispersalDraftForLeague(draftId, leagueId)

    const body = (await req.json().catch(() => ({}))) as PostBody
    const action = body.action

    const ownRosterId = await getRosterIdForLeagueUser(leagueId, userId)
    const namedRosterId = typeof body.rosterId === 'string' && body.rosterId.trim() ? body.rosterId.trim() : null
    const rosterIdToUse = namedRosterId ?? ownRosterId
    /*
     * 🛑 A NAMED ROSTER MUST BE THE CALLER'S OWN. This took `body.rosterId` as given, so any member of the league
     * could pick, pass or auto-pick for another team by naming its roster. A roster other than the caller's own
     * team now has to pass the pick route's rule (`canSubmitDispersalPickForUser`).
     */
    if (
      (action === 'make_pick' || action === 'pass' || action === 'auto_pick') &&
      namedRosterId &&
      namedRosterId !== ownRosterId &&
      !(await canSubmitDispersalPickForUser(leagueId, userId, namedRosterId))
    ) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    if (action === 'start') {
      const ent = await requireEntitlement('commissioner_dispersal_draft')
      if (ent instanceof NextResponse) return ent
      const uid = ent
      if (!(await canCommissionerAct(leagueId, uid, 'league'))) {
        return NextResponse.json({ error: 'Only the commissioner or co-commissioner can start the draft.' }, { status: 403 })
      }
      const state = await DispersalDraftEngine.startDraft(draftId, uid)
      return NextResponse.json(state)
    }

    if (action === 'make_pick') {
      const assetKey =
        (typeof body.assetId === 'string' && body.assetId.trim()) ||
        (typeof body.playerId === 'string' && body.playerId.trim()) ||
        ''
      if (!assetKey) return NextResponse.json({ error: 'assetId or playerId required' }, { status: 400 })
      if (!rosterIdToUse) return NextResponse.json({ error: 'Roster not found for user in this league' }, { status: 404 })
      const dropPlayerId = typeof body.dropPlayerId === 'string' && body.dropPlayerId.trim() ? body.dropPlayerId.trim() : null
      const state = await DispersalDraftEngine.makePick(draftId, rosterIdToUse, assetKey, {
        isAutoPick: body.isAutoPick === true,
        dropPlayerId,
      })
      return NextResponse.json(state)
    }

    if (action === 'pass') {
      if (!rosterIdToUse) return NextResponse.json({ error: 'Roster not found for user in this league' }, { status: 404 })
      const state = await DispersalDraftEngine.makePick(draftId, rosterIdToUse, 'PASS')
      return NextResponse.json(state)
    }

    if (action === 'auto_pick') {
      if (!rosterIdToUse) return NextResponse.json({ error: 'Roster not found for user in this league' }, { status: 404 })
      const state = await DispersalDraftEngine.advancePickOnTimeout(draftId, rosterIdToUse)
      return NextResponse.json(state)
    }

    if (action === 'advance_expired') {
      const state = (await DispersalDraftEngine.advanceExpiredPick(draftId)) ?? (await DispersalDraftEngine.getDraftState(draftId))
      return NextResponse.json(state)
    }

    if (action === 'complete') {
      const ent = await requireEntitlement('commissioner_dispersal_draft')
      if (ent instanceof NextResponse) return ent
      const uid = ent
      if (!(await canCommissionerAct(leagueId, uid, 'league'))) {
        return NextResponse.json({ error: 'Only the commissioner or co-commissioner can force complete.' }, { status: 403 })
      }
      const forced = await DispersalDraftEngine.forceComplete(draftId, leagueId)
      if (!forced.ok) return NextResponse.json({ error: forced.error, code: 'NOT_STARTED' }, { status: 409 })
      const state = await DispersalDraftEngine.getDraftState(draftId)
      if (!state) return NextResponse.json({ error: 'Draft not found' }, { status: 404 })
      return NextResponse.json(state)
    }

    if (action === 'cancel') {
      const ent = await requireEntitlement('commissioner_dispersal_draft')
      if (ent instanceof NextResponse) return ent
      if (!(await canCommissionerAct(leagueId, ent, 'league'))) {
        return NextResponse.json({ error: 'Only the commissioner or co-commissioner can cancel the draft.' }, { status: 403 })
      }
      const cancelled = await DispersalDraftEngine.cancelDraft(draftId, leagueId)
      if (!cancelled.ok) return NextResponse.json({ error: cancelled.error }, { status: 409 })
      return NextResponse.json(await DispersalDraftEngine.getDraftState(draftId))
    }

    return NextResponse.json({ error: `Unknown action: ${action ?? '(missing)'}` }, { status: 400 })
  } catch (err: unknown) {
    if (err instanceof DispersalPickError) return NextResponse.json({ error: err.message, code: err.code, dropOptions: err.dropOptions }, { status: 409 })
    const e = err instanceof Error ? err : new Error(String(err))
    const msg = e.message ?? 'Internal error'
    console.error('[dispersal-draft/[draftId] POST]', msg, e?.stack)
    const clientErr = /not your pick|not active|not available|draft is not|cannot start|must|required|orphan|participant|commissioner|forbidden/i.test(
      msg
    )
    return NextResponse.json({ error: msg }, { status: clientErr ? 400 : 500 })
  }
}
