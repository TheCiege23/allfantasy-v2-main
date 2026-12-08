import 'server-only'

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getDraftUISettingsForLeague } from '@/lib/draft-defaults/DraftUISettingsResolver'
import { createDraftNotification } from '@/lib/draft-notifications'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { draftPickTradeGraderSource, reviewDraftPickSwap, type DraftPickGraderSource } from '@/lib/live-draft-engine/draftPickTradeCanonicalReview'
import { computeUpcomingOwnedPicks, type UpcomingPick } from '@/lib/live-draft-engine/draftPickTradeInventory'
import type { SlotOrderEntry, TradedPickRecord } from '@/lib/live-draft-engine/types'
import { isOrphanPlatformUserId } from '@/lib/orphan-ai-manager/orphan-platform-ids'
import { isSeasonTournamentDraft } from '@/lib/tournament/seasonDraftMutationGate'
import { isDraftPickTradingAllowedForLeague } from '@/lib/tournament-mode/safety'
import { tradeDeadlineRefusal } from '@/lib/trade-deadline/tradeDeadlineWindow'
import {
  canAiProposeTrade,
  checkAiProposalRoundCap,
  getAssignmentForRoster,
  parseCommissionerAiManagers,
  withUpdatedProposalThrottle,
} from './CommissionerAiDraftManagerService'

const picks = { select: { overall: true } } as const
type Board = Prisma.DraftSessionGetPayload<{ include: { picks: typeof picks } }>
type Offer = { proposerRosterId: string; receiverRosterId: string; give: UpcomingPick; get: UpcomingPick }
export type ChimmyDraftOfferKind = 'counter' | 'outgoing'
type DraftSeat = { id: string; platformUserId: string; managerUserId: string | null }
type OfferPair = { giveRound: number; giveSlot: number; receiveRound: number; receiveSlot: number }
const MAX_REVIEWS = 8
const MAX_VALUE_GAP = 0.12

function slotsFor(board: Board) {
  return Array.isArray(board.slotOrder) ? board.slotOrder as unknown as SlotOrderEntry[] : []
}

function isLivePickBoard(board: Board) {
  return board.status === 'in_progress' && board.sessionKind === 'live' && !board.sleeperDraftId &&
    (board.draftType === 'snake' || board.draftType === 'linear')
}

async function tradingEnabled(board: Board) {
  if (!isLivePickBoard(board)) return false
  const [league, ui, allowed, tournamentDraft, deadline] = await Promise.all([
    prisma.league.findUnique({ where: { id: board.leagueId }, select: { platform: true } }),
    getDraftUISettingsForLeague(board.leagueId),
    isDraftPickTradingAllowedForLeague(board.leagueId),
    isSeasonTournamentDraft(board.leagueId),
    tradeDeadlineRefusal(board.leagueId, {}, { picksOnly: true }),
  ])
  return Boolean(league && isNativePlatform(league.platform) && ui.pickTradeEnabled && allowed && !tournamentDraft && !deadline)
}

export function hasChimmyOfferAuthority(raw: unknown, proposerRosterId: string, receiverRosterId: string, kind: ChimmyDraftOfferKind) {
  const blob = parseCommissionerAiManagers(raw)
  const assignment = getAssignmentForRoster(blob, proposerRosterId)
  if (!assignment || assignment.tradeAggression === 'none' || getAssignmentForRoster(blob, receiverRosterId) ||
    blob.tradeRules.npcDraftTradingEnabled !== true) return false
  return kind === 'counter'
    ? blob.tradeRules.allowCounteroffers === true && assignment.allowInbound !== false
    : blob.tradeRules.allowProactiveOffers === true && blob.tradeRules.allowOutbound && assignment.allowOutbound !== false
}

function offerAllowed(board: Board, proposerRosterId: string, receiverRosterId: string, kind: ChimmyDraftOfferKind, now: Date) {
  const blob = parseCommissionerAiManagers(board.commissionerAiManagers)
  return hasChimmyOfferAuthority(blob, proposerRosterId, receiverRosterId, kind) &&
    canAiProposeTrade({ blob, proposerRosterId, receiverRosterId, now, ...(kind === 'counter' ? { kind } : {}) }).allowed &&
    checkAiProposalRoundCap(blob, proposerRosterId, board.currentRoundNum).ok
}

function availablePicks(board: Board, rosterId: string) {
  const slotOrder = slotsFor(board)
  const keepers = Array.isArray(board.keeperSelections)
    ? board.keeperSelections as unknown as Array<{ roundCost?: number; pickSlot?: number | null; rosterId?: string }>
    : []
  const keeperColumns = new Set(keepers.map((keeper) => {
    const origin = slotOrder.find((slot) => slot.slot === keeper.pickSlot)?.rosterId ?? keeper.rosterId
    return keeper.roundCost + ':' + origin
  }))
  return computeUpcomingOwnedPicks({
    totalPicks: board.teamCount * board.rounds,
    pickedOverall: new Set(board.picks.map((pick) => pick.overall)),
    teamCount: board.teamCount,
    draftType: board.draftType === 'linear' ? 'linear' : 'snake',
    thirdRoundReversal: board.thirdRoundReversal,
    reversalRound: board.reversalRound,
    slotOrder,
    tradedPicks: Array.isArray(board.tradedPicks) ? board.tradedPicks as unknown as TradedPickRecord[] : [],
    ownerRosterId: rosterId,
  }).filter((pick) => pick.overall > board.nextOverallPick + 1 &&
    !keeperColumns.has(pick.round + ':' + slotOrder.find((slot) => slot.slot === pick.slot)?.rosterId))
}

function samePick(pick: { round: number; slot: number }, other: { round: number; slot: number }) {
  return pick.round === other.round && pick.slot === other.slot
}

function touches(pair: OfferPair, pick: UpcomingPick) {
  return samePick(pick, { round: pair.giveRound, slot: pair.giveSlot }) ||
    samePick(pick, { round: pair.receiveRound, slot: pair.receiveSlot })
}

function humanOwner(seat?: DraftSeat) {
  return seat && !isOrphanPlatformUserId(seat.platformUserId)
    ? seat.managerUserId ?? seat.platformUserId
    : null
}

class OfferConflict extends Error {}

async function saveOffer(board: Board, offer: Offer, kind: ChimmyDraftOfferKind, counterFor?: string) {
  if (!(await tradingEnabled(board))) return null
  const now = new Date()
  try {
    return await prisma.$transaction(async (tx) => {
      const current = await tx.draftSession.findFirst({
        where: { leagueId: board.leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER, include: { picks },
      })
      if (!current || current.id !== board.id || current.version !== board.version || !isLivePickBoard(current) ||
        !offerAllowed(current, offer.proposerRosterId, offer.receiverRosterId, kind, now)) return null
      const locked = await tx.draftSession.updateMany({
        where: { id: current.id, version: current.version, status: 'in_progress' },
        data: {
          commissionerAiManagers: withUpdatedProposalThrottle(
            parseCommissionerAiManagers(current.commissionerAiManagers), offer.proposerRosterId, current.currentRoundNum, now,
          ),
          version: { increment: 1 },
        },
      })
      if (!locked.count) return null

      const seats = await tx.roster.findMany({
        where: { leagueId: board.leagueId, id: { in: [offer.proposerRosterId, offer.receiverRosterId] } },
        select: { id: true, platformUserId: true, managerUserId: true },
      })
      const proposer = seats.find((seat) => seat.id === offer.proposerRosterId)
      const owner = humanOwner(seats.find((seat) => seat.id === offer.receiverRosterId))
      if (!proposer || proposer.managerUserId || !isOrphanPlatformUserId(proposer.platformUserId) || !owner) throw new OfferConflict()
      const recipient = await tx.appUser.findUnique({ where: { id: owner }, select: { id: true } })
      if (!recipient) throw new OfferConflict()

      const givePicks = availablePicks(current, offer.proposerRosterId)
      const receivePicks = availablePicks(current, offer.receiverRosterId)
      if (!givePicks.some((pick) => samePick(pick, offer.give)) ||
        !receivePicks.some((pick) => samePick(pick, offer.get))) throw new OfferConflict()

      const pending = await tx.draftPickTradeProposal.findMany({
        where: { sessionId: current.id, status: 'pending', OR: [
          { proposerRosterId: offer.proposerRosterId }, { receiverRosterId: offer.proposerRosterId },
          { proposerRosterId: offer.receiverRosterId }, { receiverRosterId: offer.receiverRosterId },
        ] },
      })
      if (counterFor && !pending.some((row) => row.id === counterFor &&
        row.proposerRosterId === offer.receiverRosterId && row.receiverRosterId === offer.proposerRosterId)) throw new OfferConflict()
      const conflictingOffer = pending.some((row) => {
        if (row.id === counterFor) return false
        return touches(row, offer.give) || touches(row, offer.get) ||
          (row.proposerRosterId === offer.proposerRosterId && givePicks.some((pick) => touches(row, pick)))
      })
      if (conflictingOffer) throw new OfferConflict()

      const coordinates = {
        giveRound: offer.give.round, giveSlot: offer.give.slot,
        receiveRound: offer.get.round, receiveSlot: offer.get.slot,
      }
      const alreadySent = await tx.draftPickTradeProposal.findFirst({
        where: { sessionId: current.id, proposerRosterId: offer.proposerRosterId, receiverRosterId: offer.receiverRosterId, ...coordinates },
        select: { id: true },
      })
      if (alreadySent) throw new OfferConflict()

      const slots = slotsFor(current)
      const giveSlot = slots.find((slot) => slot.slot === offer.give.slot)
      const receiveSlot = slots.find((slot) => slot.slot === offer.get.slot)
      if (!giveSlot || !receiveSlot) throw new OfferConflict()
      const created = await tx.draftPickTradeProposal.create({ data: {
        sessionId: current.id,
        proposerRosterId: offer.proposerRosterId,
        receiverRosterId: offer.receiverRosterId,
        proposerName: slots.find((slot) => slot.rosterId === offer.proposerRosterId)?.displayName ?? 'Chimmy',
        receiverName: slots.find((slot) => slot.rosterId === offer.receiverRosterId)?.displayName,
        giveOriginalRosterId: giveSlot.rosterId,
        receiveOriginalRosterId: receiveSlot.rosterId,
        responsePayload: { chimmyDraftOffer: kind },
        ...coordinates,
      }, select: { id: true } })
      if (counterFor) {
        const settled = await tx.draftPickTradeProposal.updateMany({
          where: { id: counterFor, sessionId: current.id, status: 'pending' },
          data: { status: 'countered', respondedAt: now, responsePayload: { ai: true, counterProposalId: created.id } },
        })
        if (!settled.count) throw new OfferConflict()
      }
      await tx.aiManagerAuditLog.create({ data: {
        leagueId: current.leagueId, rosterId: offer.proposerRosterId,
        action: kind === 'counter' ? 'trade_counter' : 'trade_send',
        reason: 'The draft trade grader found an eligible pick swap close in value for both teams.',
        payload: { proposalId: created.id, ...(counterFor ? { counterFor } : {}), ...coordinates },
      } })
      return { proposalId: created.id, userId: recipient.id }
    })
  } catch (error) {
    if (error instanceof OfferConflict) return null
    throw error
  }
}

async function sendGradedOffer(board: Board, grader: DraftPickGraderSource, candidates: Offer[], kind: ChimmyDraftOfferKind, counterFor?: string) {
  for (const offer of candidates.slice(0, MAX_REVIEWS)) {
    const { tradeGrade: grade, review } = await reviewDraftPickSwap(grader, board, offer)
    if (!grade.graded || (review.verdict !== 'accept' && review.verdict !== 'even') ||
      !/^[ABC]/.test(grade.partnerLetter) || !Number.isFinite(grade.giveValue) || !Number.isFinite(grade.getValue) ||
      grade.giveValue <= 0 || grade.getValue < grade.giveValue ||
      (grade.getValue - grade.giveValue) / grade.giveValue > MAX_VALUE_GAP) continue
    const saved = await saveOffer(board, offer, kind, counterFor)
    if (!saved) continue
    await createDraftNotification(saved.userId, 'draft_trade_offer_received', {
      leagueId: board.leagueId, tradeProposalId: saved.proposalId, eventKey: saved.proposalId,
    }).catch((error) => console.error('[Chimmy draft offer notice]', error))
    return true
  }
  return false
}

export async function tryChimmyDraftCounter(leagueId: string, proposalId: string, grader: DraftPickGraderSource, gradedVersion: number) {
  const original = await prisma.draftPickTradeProposal.findFirst({
    where: { id: proposalId, status: 'pending' }, include: { session: { include: { picks } } },
  })
  const board = original?.session
  if (!original || !board || board.leagueId !== leagueId || board.version !== gradedVersion || !isLivePickBoard(board) ||
    !offerAllowed(board, original.receiverRosterId, original.proposerRosterId, 'counter', new Date())) return false
  const their = availablePicks(board, original.proposerRosterId)
  const ours = availablePicks(board, original.receiverRosterId)
  const originalGive = ours.find((p) => samePick(p, { round: original.receiveRound, slot: original.receiveSlot }))
  const originalGet = their.find((p) => samePick(p, { round: original.giveRound, slot: original.giveSlot }))
  if (!originalGive || !originalGet) return false
  const makeOffer = (give: UpcomingPick, get: UpcomingPick): Offer =>
    ({ proposerRosterId: original.receiverRosterId, receiverRosterId: original.proposerRosterId, give, get })
  return sendGradedOffer(board, grader, [
    ...their.filter((pick) => pick.overall < originalGet.overall).slice(-4).reverse().map((pick) => makeOffer(originalGive, pick)),
    ...ours.filter((pick) => pick.overall > originalGive.overall).slice(0, 4).map((pick) => makeOffer(pick, originalGet)),
  ], 'counter', proposalId)
}

/** Uses the existing minute draft tick. Repeated ticks at the same pick never repeat grading. */
export async function runChimmyOutgoingDraftOffers(now = new Date()) {
  const boards = await prisma.draftSession.findMany({
    where: {
      status: 'in_progress', sessionKind: 'live', sleeperDraftId: null, draftType: { in: ['snake', 'linear'] },
      AND: [
        { commissionerAiManagers: { path: ['tradeRules', 'npcDraftTradingEnabled'], equals: true } },
        { commissionerAiManagers: { path: ['tradeRules', 'allowProactiveOffers'], equals: true } },
      ],
    },
    include: { picks }, orderBy: { updatedAt: 'desc' }, take: 3,
  })
  const results = await Promise.allSettled(boards.map(async (board) => {
    const blob = parseCommissionerAiManagers(board.commissionerAiManagers)
    const rosterIds = [...new Set(slotsFor(board).map((slot) => slot.rosterId))]
    const seats = await prisma.roster.findMany({
      where: { leagueId: board.leagueId, id: { in: rosterIds } },
      select: { id: true, platformUserId: true, managerUserId: true },
    })
    const humanSeats = seats.filter((seat) => humanOwner(seat) && !getAssignmentForRoster(blob, seat.id))
    const ai = seats.filter((seat) => !seat.managerUserId && isOrphanPlatformUserId(seat.platformUserId) && getAssignmentForRoster(blob, seat.id))
    if (!humanSeats.length || !ai.length || !(await tradingEnabled(board))) return false
    const candidates = ai.flatMap((proposer) => humanSeats.flatMap((receiver) => {
      if (!offerAllowed(board, proposer.id, receiver.id, 'outgoing', now)) return []
      const their = availablePicks(board, receiver.id).slice(0, 3)
      return availablePicks(board, proposer.id).slice(0, 3).flatMap((give) => their
        .filter((get) => get.round === give.round && get.overall < give.overall)
        .map((get): Offer => ({ proposerRosterId: proposer.id, receiverRosterId: receiver.id, give, get })))
    })).sort((a, b) => a.get.overall - b.get.overall || a.give.overall - b.give.overall)
    if (!candidates.length) return false
    const cacheKey = 'chimmy-draft-offer:' + board.id + ':' + board.nextOverallPick
    const claimed = await prisma.sportsDataCache.createMany({
      data: [{ cacheKey, data: { attempted: true }, expiresAt: new Date(now.getTime() + 2 * 86400_000) }], skipDuplicates: true,
    })
    if (!claimed.count) return false
    return sendGradedOffer(board, draftPickTradeGraderSource({ leagueId: board.leagueId }), candidates, 'outgoing')
  }))
  for (const result of results) if (result.status === 'rejected') console.error('[Chimmy outgoing draft offers]', result.reason)
  return { examined: boards.length, sent: results.filter((r) => r.status === 'fulfilled' && r.value).length }
}
