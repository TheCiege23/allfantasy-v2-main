import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { isSeasonTournamentDraft, SEASON_DRAFT_MUTATION_BLOCKED } from '@/lib/tournament/seasonDraftMutationGate'
/**
 * GET: Current draft order (slotOrder from session).
 * PATCH: Set the draft order by hand. Body: { teamIds: string[] } — every current team once, first pick first.
 * Commissioner only, before the draft starts. Posts the new order in league chat.
 *
 * 🛑 PATCH used to take `slotOrder` and store it unread: no check that the rosters were in the league, or that every
 * team had a slot. It wrote the board only, so the order was lost with the next board built. No screen called it. The
 * rules are in lib/draft-order/saveManualDraftOrder.ts now.
 */

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { canAccessLeagueDraft } from '@/lib/live-draft-engine/auth'
import { recordCommissionerDraftAction } from '@/lib/draft-room/commissionerDraftActions'
import { createLeagueChatMessage } from '@/lib/league-chat/LeagueChatMessageService'
import { saveManualDraftOrder } from '@/lib/draft-order/saveManualDraftOrder'
import { prisma } from '@/lib/prisma'
import type { SlotOrderEntry } from '@/lib/live-draft-engine/types'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'

export const dynamic = 'force-dynamic'

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ leagueId: string }> }
) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId } = await ctx.params
  if (!leagueId) return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })

  const allowed = await canAccessLeagueDraft(leagueId, userId)
  if (!allowed) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const draftSession = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: { slotOrder: true, status: true, teamCount: true },
  })
  if (!draftSession) return NextResponse.json({ slotOrder: null, status: null }, { status: 200 })

  const slotOrder = (draftSession.slotOrder as unknown as SlotOrderEntry[]) ?? []
  return NextResponse.json({
    slotOrder,
    status: draftSession.status,
    teamCount: draftSession.teamCount,
  })
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ leagueId: string }> }
) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId } = await ctx.params
  if (!leagueId) return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })

  const commissioner = await canCommissionerAct(leagueId, userId, 'league')
  if (!commissioner) return NextResponse.json({ error: 'Commissioner only' }, { status: 403 })

  if (await isSeasonTournamentDraft(leagueId)) return NextResponse.json({ error: SEASON_DRAFT_MUTATION_BLOCKED, code: 'TOURNAMENT_RULES_FROZEN' }, { status: 409 })

  const body = await req.json().catch(() => ({}))
  const teamIds: unknown = body.teamIds
  if (!Array.isArray(teamIds) || teamIds.length === 0 || !teamIds.every((id): id is string => typeof id === 'string' && id !== '')) {
    return NextResponse.json({ error: 'teamIds must list every team once, first pick first' }, { status: 400 })
  }

  try {
    const result = await saveManualDraftOrder(leagueId, userId, teamIds)
    if (!result.ok) return NextResponse.json({ error: result.error, code: result.code }, { status: result.status })

    let chatPosted = false
    if (result.changed) {
      // Non-fatal: the order is saved whether or not chat accepts the notice.
      chatPosted = await createLeagueChatMessage(leagueId, userId, result.chatMessage, {
        type: 'text',
        source: null,
        messageSubtype: 'commissioner_change',
        metadata: { category: 'Draft order', isSystemMessage: true },
      }).then(Boolean, (e) => {
        console.warn('[draft/order] league chat notice failed', e instanceof Error ? e.message : 'unknown error')
        return false
      })
      await recordCommissionerDraftAction(leagueId, userId, 'order', { source: 'draft/order' })
    }
    return NextResponse.json({ ok: true, changed: result.changed, slotOrder: result.seats, chatPosted })
  } catch (e) {
    console.error('[draft/order PATCH]', e)
    return NextResponse.json({ error: 'The draft order could not be saved. Try again.' }, { status: 500 })
  }
}
