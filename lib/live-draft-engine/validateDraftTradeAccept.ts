import type { DraftPickTradeSessionView } from './DraftPickTradeService'
import { resolvePickOwner } from './PickOwnershipResolver'
import { resolveOverallForRoundSlot } from './draftPickTradeInventory'

/**
 * The same checks the propose route makes, re-run against the session as it stands at accept time:
 * a pending offer can outlive its picks (made, or traded away elsewhere) and the draft itself.
 */
export function validateAcceptAgainstSession(
  proposal: {
    proposerRosterId: string
    receiverRosterId: string
    giveRound: number
    giveSlot: number
    receiveRound: number
    receiveSlot: number
  },
  s: DraftPickTradeSessionView
): string | null {
  if (s.status !== 'in_progress') return 'The draft is no longer in progress.'
  const giveOwner = resolvePickOwner(proposal.giveRound, proposal.giveSlot, s.slotOrder, s.tradedPicks)
  const receiveOwner = resolvePickOwner(proposal.receiveRound, proposal.receiveSlot, s.slotOrder, s.tradedPicks)
  if (!giveOwner || giveOwner.rosterId !== proposal.proposerRosterId) {
    return 'The offered pick is no longer owned by the proposing manager.'
  }
  if (!receiveOwner || receiveOwner.rosterId !== proposal.receiverRosterId) {
    return 'You no longer own the requested pick.'
  }
  const overallFor = (round: number, slot: number) =>
    resolveOverallForRoundSlot({
      round,
      slot,
      teamCount: s.teamCount,
      draftType: s.draftType as 'snake' | 'linear' | 'auction',
      thirdRoundReversal: s.thirdRoundReversal, reversalRound: s?.reversalRound ?? null,
    })
  const giveOverall = overallFor(proposal.giveRound, proposal.giveSlot)
  const receiveOverall = overallFor(proposal.receiveRound, proposal.receiveSlot)
  if ((giveOverall != null && s.draftedOveralls.has(giveOverall)) || (receiveOverall != null && s.draftedOveralls.has(receiveOverall))) {
    return 'One of these picks has already been made.'
  }
  return null
}
