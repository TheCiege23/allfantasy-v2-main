/**
 * POST: Respond to a draft pick trade proposal (accept | reject | counter).
 * Accept: appends two trades to session.tradedPicks and marks proposal accepted.
 */

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { canAccessLeagueDraft, getCurrentUserRosterIdForLeague } from '@/lib/live-draft-engine/auth'
import { appendDraftPickTrades } from '@/lib/live-draft-engine/DraftPickTradeService'
import { validateAcceptAgainstSession } from '@/lib/live-draft-engine/validateDraftTradeAccept'
import { buildSessionSnapshot } from '@/lib/live-draft-engine/DraftSessionService'
import { onTradeReaction } from '@/lib/commentary-engine'
import { normalizeToSupportedSport } from '@/lib/sport-scope'
import { prisma } from '@/lib/prisma'
import { isDraftPickTradingAllowedForLeague } from '@/lib/tournament-mode/safety'
import { getDraftUISettingsForLeague } from '@/lib/draft-defaults/DraftUISettingsResolver'
import { queueTradeStatusInDm } from '@/lib/chat-notifications/tradeOfferDm'
import { tradeDeadlineRefusal } from '@/lib/trade-deadline/tradeDeadlineWindow'
import { isOrphanPlatformUserId } from '@/lib/orphan-ai-manager/orphan-platform-ids'

export const dynamic = 'force-dynamic'

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ leagueId: string; proposalId: string }> }
) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId, proposalId } = await ctx.params
  if (!leagueId || !proposalId) return NextResponse.json({ error: 'Missing leagueId or proposalId' }, { status: 400 })
  const allowed = await canAccessLeagueDraft(leagueId, userId)
  if (!allowed) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const myRosterId = await getCurrentUserRosterIdForLeague(leagueId, userId)
  const proposal = await (prisma as any).draftPickTradeProposal.findFirst({
    where: { id: proposalId },
    include: { session: { select: { leagueId: true, slotOrder: true } } },
  })
  if (!proposal || !proposal.session || proposal.session.leagueId !== leagueId) {
    return NextResponse.json({ error: 'Proposal not found' }, { status: 404 })
  }
  if (proposal.status !== 'pending') {
    return NextResponse.json({ error: 'Proposal already responded to' }, { status: 400 })
  }
  if (proposal.receiverRosterId !== myRosterId) {
    return NextResponse.json({ error: 'Only the receiver can respond to this proposal' }, { status: 403 })
  }

  const body = await req.json().catch(() => ({}))
  const action = (body.action ?? body.response ?? 'reject').toLowerCase()

  if (action === 'accept') {
    // Acceptance is where the deadline binds a trade (lib/trade-deadline/tradeDeadlineWindow.ts).
    const deadlineRefusal = await tradeDeadlineRefusal(leagueId, {}, { picksOnly: true })
    if (deadlineRefusal) return NextResponse.json({ error: deadlineRefusal, code: 'TRADE_DEADLINE_PASSED' }, { status: 409 })
    const draftPickTradingAllowed = await isDraftPickTradingAllowedForLeague(leagueId)
    if (!draftPickTradingAllowed) {
      return NextResponse.json({ error: 'Draft pick trading is disabled in Tournament Mode leagues.' }, { status: 403 })
    }
    const uiSettings = await getDraftUISettingsForLeague(leagueId)
    if (!uiSettings.pickTradeEnabled) {
      return NextResponse.json({ error: 'Draft pick trading is disabled in draft settings.' }, { status: 403 })
    }

    const offerKind: unknown = proposal.responsePayload?.chimmyDraftOffer
    const chimmyOffer = offerKind === 'counter' || offerKind === 'outgoing'
      ? { kind: offerKind, ...(await import('@/lib/commissioner-ai-draft-manager/draftChimmyOffers')) } as const
      : null
    if (chimmyOffer) {
      const proposer = await prisma.roster.findFirst({
        where: { id: proposal.proposerRosterId, leagueId },
        select: { platformUserId: true, managerUserId: true },
      })
      if (!proposer || proposer.managerUserId || !isOrphanPlatformUserId(proposer.platformUserId)) {
        return NextResponse.json({ error: 'Chimmy no longer manages the offering team.' }, { status: 409 })
      }
    }

    const slotOrder = (proposal.session?.slotOrder as { slot: number; rosterId: string; displayName: string }[]) ?? []
    /*
     * 🛑 THE TWO TEAMS TRADING, BY ROSTER — NOT THE ORIGINAL OWNERS OF THE TWO SLOTS. These were read
     * by `giveSlot`/`receiveSlot`, which is the same team only for a pick that has never moved. Once a
     * pick had been traded, flipping it again named the new owner after its first owner: the board and
     * the on-the-clock banner showed a third team's name against the right roster (2026-10-26).
     */
    const nameOf = (rosterId: string) => slotOrder.find((e: any) => e.rosterId === rosterId)?.displayName
    const previousGive = nameOf(proposal.proposerRosterId) ?? proposal.proposerName ?? 'Team'
    const previousReceive = nameOf(proposal.receiverRosterId) ?? proposal.receiverName ?? 'Team'
    const newTrades = [
      {
        round: proposal.giveRound,
        originalRosterId: proposal.giveOriginalRosterId,
        previousOwnerName: previousGive,
        newRosterId: proposal.receiverRosterId,
        newOwnerName: previousReceive || proposal.receiverName || 'Team',
      },
      {
        round: proposal.receiveRound,
        originalRosterId: proposal.receiveOriginalRosterId,
        previousOwnerName: previousReceive,
        newRosterId: proposal.proposerRosterId,
        newOwnerName: previousGive || proposal.proposerName || 'Team',
      },
    ]
    const appendResult = await appendDraftPickTrades(leagueId, newTrades as any, {
      sessionId: proposal.sessionId,
      validate: (s) => {
        if (chimmyOffer && !chimmyOffer.hasChimmyOfferAuthority(
          s.commissionerAiManagers, proposal.proposerRosterId, proposal.receiverRosterId, chimmyOffer.kind,
        )) return 'The commissioner has disabled this Chimmy offer.'
        return validateAcceptAgainstSession(proposal, s)
      },
      settleProposal: { proposalId, responsePayload: { accepted: true } },
    })
    if (!appendResult.success) {
      return NextResponse.json({ error: appendResult.error ?? 'Failed to record trade' }, { status: 400 })
    }

    void emitAcceptedTradeCommentary({
      leagueId,
      proposerName: proposal.proposerName,
      receiverName: proposal.receiverName,
      giveRound: proposal.giveRound,
      receiveRound: proposal.receiveRound,
      previousGive,
      previousReceive,
    })
    // A card in the draft room's chat, so the whole room sees the picks move. Keyed on the proposal,
    // so a retried accept cannot post it twice. Fire-and-forget: chat never fails the trade.
    void import('@/lib/draft-room/postDraftRoomEventChat')
      .then(({ postDraftRoomEventChat, describeDraftPickTrade }) =>
        postDraftRoomEventChat({
          leagueId,
          actorUserId: userId,
          idempotencyKey: `draft-event:trade:${proposalId}`,
          event: describeDraftPickTrade({
            proposerName: proposal.proposerName || previousGive || 'A team',
            receiverName: proposal.receiverName || previousReceive || 'another team',
            giveRound: proposal.giveRound,
            receiveRound: proposal.receiveRound,
          }),
        }),
      )
      .catch(() => {})
    // The answer, under the offer card in the two managers' DM. Fire-and-forget; no-op when there is no card.
    queueTradeStatusInDm({ source: 'draft_pick', tradeId: proposalId, status: 'accepted', actorUserId: userId, detail: 'The picks have moved.' })
    const updated = await buildSessionSnapshot(leagueId)
    return NextResponse.json({ ok: true, action: 'accepted', session: updated })
  }

  if (action === 'reject') {
    const reason = body.reason ?? body.declineReason ?? null
    const settled = await prisma.draftPickTradeProposal.updateMany({
      where: { id: proposalId, status: 'pending' },
      data: { status: 'rejected', respondedAt: new Date(), responsePayload: { reason }, updatedAt: new Date() },
    })
    if (!settled.count) return NextResponse.json({ error: 'Proposal already settled' }, { status: 409 })
    queueTradeStatusInDm({ source: 'draft_pick', tradeId: proposalId, status: 'rejected', actorUserId: userId })
    return NextResponse.json({ ok: true, action: 'rejected' })
  }

  if (action === 'counter') {
    const counterPayload = body.counterPayload ?? body.counter ?? {}
    const settled = await prisma.draftPickTradeProposal.updateMany({
      where: { id: proposalId, status: 'pending' },
      data: { status: 'countered', respondedAt: new Date(), responsePayload: counterPayload, updatedAt: new Date() },
    })
    if (!settled.count) return NextResponse.json({ error: 'Proposal already settled' }, { status: 409 })
    return NextResponse.json({ ok: true, action: 'countered' })
  }

  return NextResponse.json({ error: 'Invalid action; use accept, reject, or counter' }, { status: 400 })
}

/** Only the proposer can cancel while pending (withdraw sent offer). */
export async function DELETE(
  _req: NextRequest,
  ctx: { params: Promise<{ leagueId: string; proposalId: string }> }
) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId, proposalId } = await ctx.params
  if (!leagueId || !proposalId) return NextResponse.json({ error: 'Missing leagueId or proposalId' }, { status: 400 })
  const allowed = await canAccessLeagueDraft(leagueId, userId)
  if (!allowed) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const myRosterId = await getCurrentUserRosterIdForLeague(leagueId, userId)
  const proposal = await (prisma as any).draftPickTradeProposal.findFirst({
    where: { id: proposalId },
    include: { session: { select: { leagueId: true } } },
  })
  if (!proposal || !proposal.session || proposal.session.leagueId !== leagueId) {
    return NextResponse.json({ error: 'Proposal not found' }, { status: 404 })
  }
  if (proposal.status !== 'pending') {
    return NextResponse.json({ error: 'Proposal already settled' }, { status: 400 })
  }
  if (proposal.proposerRosterId !== myRosterId) {
    return NextResponse.json({ error: 'Only the proposing manager can withdraw this offer' }, { status: 403 })
  }

  const settled = await prisma.draftPickTradeProposal.updateMany({
    where: { id: proposalId, status: 'pending' },
    data: {
      status: 'cancelled',
      respondedAt: new Date(),
      responsePayload: { cancelledBy: 'proposer' },
      updatedAt: new Date(),
    },
  })

  if (!settled.count) return NextResponse.json({ error: 'Proposal already settled' }, { status: 409 })
  queueTradeStatusInDm({ source: 'draft_pick', tradeId: proposalId, status: 'cancelled', actorUserId: userId })
  return NextResponse.json({ ok: true, action: 'cancelled' })
}

async function emitAcceptedTradeCommentary(input: {
  leagueId: string
  proposerName?: string | null
  receiverName?: string | null
  giveRound: number
  receiveRound: number
  previousGive: string
  previousReceive: string
}) {
  try {
    const league = await (prisma as any).league.findUnique({
      where: { id: input.leagueId },
      select: { name: true, sport: true },
    })
    const sport = normalizeToSupportedSport(league?.sport)
    const managerA = input.proposerName?.trim() || input.previousGive || 'Manager A'
    const managerB = input.receiverName?.trim() || input.previousReceive || 'Manager B'
    const summary = `${managerA} and ${managerB} swapped draft capital: round ${input.giveRound} for round ${input.receiveRound}.`

    await onTradeReaction(
      {
        eventType: 'trade_reaction',
        leagueId: input.leagueId,
        sport,
        leagueName: league?.name ?? undefined,
        managerA,
        managerB,
        summary,
        tradeType: 'draft_pick_swap',
      },
      { skipStats: true, persist: true }
    )
  } catch {
    // non-fatal
  }
}
