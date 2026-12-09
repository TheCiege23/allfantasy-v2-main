import { prisma } from '@/lib/prisma'
import { appendDraftPickTrades } from '@/lib/live-draft-engine/DraftPickTradeService'
import { validateAcceptAgainstSession } from '@/lib/live-draft-engine/validateDraftTradeAccept'
import { draftPickTradeGraderSource, reviewDraftPickSwap } from '@/lib/live-draft-engine/draftPickTradeCanonicalReview'
import { getDraftUISettingsForLeague } from '@/lib/draft-defaults/DraftUISettingsResolver'
import { isDraftPickTradingAllowedForLeague } from '@/lib/tournament-mode/safety'
import { tradeDeadlineRefusal } from '@/lib/trade-deadline/tradeDeadlineWindow'
import { logAction } from '@/lib/orphan-ai-manager/OrphanAIManagerService'
import { getAssignmentForRoster, parseCommissionerAiManagers } from './CommissionerAiDraftManagerService'

function mayRespond(raw: unknown, proposerRosterId: string, receiverRosterId: string, includeCounters = false) {
  const blob = parseCommissionerAiManagers(raw)
  const { tradeRules } = blob
  const assignment = getAssignmentForRoster(blob, receiverRosterId)
  return tradeRules.npcDraftTradingEnabled === true && (tradeRules.allowInbound || (includeCounters && tradeRules.allowCounteroffers)) &&
    assignment != null && assignment.allowInbound !== false &&
    (!tradeRules.blockAiToAi || !getAssignmentForRoster(blob, proposerRosterId))
}

/** An explicit opt-in permits Chimmy to answer a graded proposal on the native draft board. */
export async function maybeAutoRespondToTradeProposal(leagueId: string, proposalId: string): Promise<void> {
  try {
    const proposal = await prisma.draftPickTradeProposal.findFirst({ where: { id: proposalId }, include: { session: true } })
    const session = proposal?.session
    if (!proposal || proposal.status !== 'pending' || !session || session.leagueId !== leagueId ||
        session.status !== 'in_progress' || session.sleeperDraftId) return
    const allowed = (raw: unknown) => mayRespond(raw, proposal.proposerRosterId, proposal.receiverRosterId)
    if (!mayRespond(session.commissionerAiManagers, proposal.proposerRosterId, proposal.receiverRosterId, true)) return

    const [deadline, draftTrading, ui] = await Promise.all([
      tradeDeadlineRefusal(leagueId, {}, { picksOnly: true }),
      isDraftPickTradingAllowedForLeague(leagueId),
      getDraftUISettingsForLeague(leagueId),
    ])
    if (deadline || !draftTrading || !ui.pickTradeEnabled) return

    const grader = draftPickTradeGraderSource({ leagueId })
    const { review } = await reviewDraftPickSwap(grader, session, {
      give: { round: proposal.receiveRound, slot: proposal.receiveSlot },
      get: { round: proposal.giveRound, slot: proposal.giveSlot },
    }, proposal.proposerName ?? null)
    if (review.verdict === 'not_graded') return
    if (review.verdict === 'counter') {
      if (parseCommissionerAiManagers(session.commissionerAiManagers).tradeRules.allowCounteroffers) {
        const { tryChimmyDraftCounter } = await import('./draftChimmyOffers')
        await tryChimmyDraftCounter(leagueId, proposalId, grader, session.version)
      }
      return
    }
    if (!allowed(session.commissionerAiManagers)) return

    const rules = parseCommissionerAiManagers(session.commissionerAiManagers).tradeRules
    const accepting = review.verdict === 'accept' || review.verdict === 'even'
    const confident = (review.verdict === 'accept' ? 0.74 : 0.48) >= rules.acceptConfidenceMin
    if (!accepting || !confident) {
      const held = await prisma.draftSession.findFirst({ where: { id: session.id, status: 'in_progress', version: session.version },
        select: { id: true, commissionerAiManagers: true } })
      if (!held || !allowed(held.commissionerAiManagers)) return
      const disposition = accepting ? 'Below confidence threshold for accept.' : review.summary
      const updated = await prisma.draftPickTradeProposal.updateMany({
        where: { id: proposalId, sessionId: session.id, status: 'pending' },
        data: { status: 'rejected', respondedAt: new Date(), responsePayload: { ai: true, reason: disposition, review } },
      })
      if (!updated.count) return
      await logAction({ leagueId, rosterId: proposal.receiverRosterId, action: 'trade_reject',
        payload: { proposalId, review }, reason: disposition, triggeredBy: null })
      return
    }

    const slots = (session.slotOrder as { rosterId: string; displayName: string }[]) ?? []
    const proposerName = slots.find((seat) => seat.rosterId === proposal.proposerRosterId)?.displayName || proposal.proposerName || 'Team'
    const receiverName = slots.find((seat) => seat.rosterId === proposal.receiverRosterId)?.displayName || proposal.receiverName || 'Team'
    // Recheck the trade deadline and the current board before the conditional ownership write.
    if (await tradeDeadlineRefusal(leagueId, {}, { picksOnly: true })) return
    const appendResult = await appendDraftPickTrades(leagueId, [
      { round: proposal.giveRound, originalRosterId: proposal.giveOriginalRosterId,
        previousOwnerName: proposerName, newRosterId: proposal.receiverRosterId, newOwnerName: receiverName },
      { round: proposal.receiveRound, originalRosterId: proposal.receiveOriginalRosterId,
        previousOwnerName: receiverName, newRosterId: proposal.proposerRosterId, newOwnerName: proposerName },
    ], {
      sessionId: session.id,
      validate: (current) => allowed(current.commissionerAiManagers)
        ? validateAcceptAgainstSession(proposal, current)
        : 'Chimmy draft trade responses are disabled.',
      settleProposal: { proposalId, responsePayload: { ai: true, accepted: true, review } },
    })
    if (!appendResult.success) return

    await logAction({ leagueId, rosterId: proposal.receiverRosterId, action: 'trade_accept',
      payload: { proposalId, review }, reason: review.summary, triggeredBy: null })
  } catch (e) {
    console.error('[maybeAutoRespondToTradeProposal]', e)
  }
}
