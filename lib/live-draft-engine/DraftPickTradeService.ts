import { isSeasonTournamentDraft, SEASON_DRAFT_MUTATION_BLOCKED } from '@/lib/tournament/seasonDraftMutationGate'
/**
 * Draft pick trade: append traded picks to session and handle proposal accept.
 */

import { prisma } from '@/lib/prisma'
import type { TradedPickRecord } from './types'
import type { Prisma } from '@prisma/client'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { updateSessionWithArchive } from '@/lib/draft-archive/events'

/** The session row an accept-time check sees: read in the same call that writes, so it cannot be stale. */
export type DraftPickTradeSessionView = {
  status: string
  slotOrder: { slot: number; rosterId: string; displayName: string }[]
  tradedPicks: TradedPickRecord[]
  draftedOveralls: Set<number>
  teamCount: number
  draftType: string
  thirdRoundReversal: boolean
  reversalRound?: number | null
  commissionerAiManagers?: unknown
}

class DraftProposalAlreadySettled extends Error {}

export async function appendDraftPickTrades(
  leagueId: string,
  newTrades: TradedPickRecord[],
  opts?: {
    /** Only append to this session (a proposal belongs to one draft). */
    sessionId?: string
    /** Return an error message to refuse the trade against the current session state. */
    validate?: (session: DraftPickTradeSessionView) => string | null
    settleProposal?: { proposalId: string; responsePayload: Prisma.InputJsonValue }
  }
): Promise<{ success: boolean; error?: string }> {
  if (await isSeasonTournamentDraft(leagueId)) return { success: false, error: SEASON_DRAFT_MUTATION_BLOCKED }
  const session = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    include: opts?.validate ? { picks: { select: { overall: true } } } : undefined,
  })
  if (!session) return { success: false, error: 'Draft session not found' }
  if (session.draftType === 'auction' && session.draftModeLabel === 'rookie') return { success: false, error: 'Rookie pick rights are fixed when the auction is created and cannot be traded during the auction.' }
  if (opts?.sessionId && session.id !== opts.sessionId) return { success: false, error: 'This offer belongs to an earlier draft.' }
  const current = (session.tradedPicks as TradedPickRecord[] | null) ?? []
  /*
   * A pick that holds a keeper does not trade. The keeper follows whoever owns the pick, so trading it sent the
   * kept player to the other team's pick: that team's pick was burned on a player who stays on the first team's
   * roster, and the first team paid nothing for him.
   */
  const keepers = Array.isArray(session.keeperSelections) ? (session.keeperSelections as unknown as Array<{ rosterId?: string; roundCost?: number; pickSlot?: number | null }>) : []
  if (keepers.length) {
    const slots = (session.slotOrder as DraftPickTradeSessionView['slotOrder'] | null) ?? []
    const columnOf = (k: { rosterId?: string; pickSlot?: number | null }) =>
      k.pickSlot != null ? slots.find((e) => e.slot === k.pickSlot)?.rosterId ?? k.rosterId : k.rosterId
    const holdsKeeper = newTrades.some((t) => keepers.some((k) => Number(k.roundCost) === Number(t.round) && columnOf(k) === t.originalRosterId))
    if (holdsKeeper) return { success: false, error: 'That pick holds a keeper, so it cannot be traded.' }
  }
  if (opts?.validate) {
    const picks = ((session as { picks?: { overall: number }[] }).picks ?? [])
    const problem = opts.validate({
      status: session.status,
      slotOrder: (session.slotOrder as DraftPickTradeSessionView['slotOrder'] | null) ?? [],
      tradedPicks: current,
      draftedOveralls: new Set(picks.map((p) => p.overall)),
      teamCount: session.teamCount,
      draftType: session.draftType,
      thirdRoundReversal: session.thirdRoundReversal, reversalRound: session?.reversalRound ?? null,
      commissionerAiManagers: session.commissionerAiManagers,
    })
    if (problem) return { success: false, error: problem }
  }
  const combined = [...current, ...newTrades]
  try {
    // Conditional on the version read above: two accepts racing on the same session cannot both
    // rewrite tradedPicks from the same stale copy — the second is refused instead of clobbering the first.
    await updateSessionWithArchive(session, {
      tradedPicks: combined as any, version: { increment: 1 }, updatedAt: new Date(),
    }, 'ownership', { trades: newTrades }, session.version, opts?.settleProposal
      ? async (tx) => {
          const response = opts.settleProposal!
          const settled = await tx.draftPickTradeProposal.updateMany({
            where: { id: response.proposalId, sessionId: session.id, status: 'pending' },
            data: { status: 'accepted', respondedAt: new Date(), responsePayload: response.responsePayload },
          })
          if (!settled.count) throw new DraftProposalAlreadySettled()
        }
      : undefined)
  } catch (err) {
    if (err instanceof DraftProposalAlreadySettled) return { success: false, error: 'The proposal was already answered or withdrawn.' }
    if ((err as { code?: string })?.code === 'P2025') {
      return { success: false, error: 'The draft moved while this trade was being accepted. Please try again.' }
    }
    throw err
  }
  return { success: true }
}

export async function getSessionTradedPicks(leagueId: string): Promise<TradedPickRecord[]> {
  const session = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: { tradedPicks: true },
  })
  const raw = session?.tradedPicks
  return Array.isArray(raw) ? (raw as unknown as TradedPickRecord[]) : []
}
