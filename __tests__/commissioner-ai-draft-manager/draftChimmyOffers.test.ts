import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TRADE_RULES } from '@/lib/commissioner-ai-draft-manager/types'

const h = vi.hoisted(() => {
  const draftSession = { findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() }
  const draftPickTradeProposal = { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), updateMany: vi.fn() }
  const roster = { findMany: vi.fn() }
  const tx = { draftSession, draftPickTradeProposal, roster, appUser: { findUnique: vi.fn() }, aiManagerAuditLog: { create: vi.fn() } }
  return { tx, prisma: { ...tx, league: { findUnique: vi.fn() }, sportsDataCache: { createMany: vi.fn() }, $transaction: vi.fn() },
    notice: vi.fn(), review: vi.fn(), deadline: vi.fn() }
})

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: h.prisma }))
vi.mock('@/lib/draft-notifications', () => ({ createDraftNotification: h.notice }))
vi.mock('@/lib/draft-defaults/DraftUISettingsResolver', () => ({ getDraftUISettingsForLeague: async () => ({ pickTradeEnabled: true }) }))
vi.mock('@/lib/tournament-mode/safety', () => ({ isDraftPickTradingAllowedForLeague: async () => true }))
vi.mock('@/lib/tournament/seasonDraftMutationGate', () => ({ isSeasonTournamentDraft: async () => false }))
vi.mock('@/lib/trade-deadline/tradeDeadlineWindow', () => ({ tradeDeadlineRefusal: h.deadline }))
vi.mock('@/lib/live-draft-engine/draftPickTradeCanonicalReview', () => ({
  draftPickTradeGraderSource: () => async () => null,
  reviewDraftPickSwap: h.review,
}))

import { hasChimmyOfferAuthority, runChimmyOutgoingDraftOffers, tryChimmyDraftCounter } from '@/lib/commissioner-ai-draft-manager/draftChimmyOffers'

const settings = {
  assignments: [{ rosterId: 'ai', active: true, aiStyle: 'BALANCED', tradeAggression: 'medium' }],
  tradeRules: { ...DEFAULT_TRADE_RULES, npcDraftTradingEnabled: true, allowCounteroffers: true, allowProactiveOffers: true },
}
const slots = [
  { slot: 1, rosterId: 'human', displayName: 'Human' },
  { slot: 2, rosterId: 'ai', displayName: 'Chimmy' },
  { slot: 3, rosterId: 'third', displayName: 'Third' },
  { slot: 4, rosterId: 'fourth', displayName: 'Fourth' },
]
const board = {
  id: 'draft', leagueId: 'league', status: 'in_progress', sessionKind: 'live', nextOverallPick: 1,
  version: 4, currentRoundNum: 1, draftType: 'linear', thirdRoundReversal: false, reversalRound: null,
  rounds: 5, teamCount: 4, slotOrder: slots, tradedPicks: [], keeperSelections: [], picks: [],
  commissionerAiManagers: settings,
}
const original = {
  id: 'original', sessionId: 'draft', proposerRosterId: 'human', receiverRosterId: 'ai',
  giveRound: 4, giveSlot: 1, receiveRound: 3, receiveSlot: 2, status: 'pending',
}
const fair = { tradeGrade: { graded: true, letter: 'B', partnerLetter: 'C', giveValue: 100, getValue: 106 }, review: { verdict: 'accept' } }
const gradeSource = async () => null

beforeEach(() => {
  vi.resetAllMocks()
  h.prisma.league.findUnique.mockResolvedValue({ platform: 'manual' })
  h.deadline.mockResolvedValue(null)
  h.tx.roster.findMany.mockResolvedValue([
    { id: 'ai', platformUserId: 'orphan-ai', managerUserId: null },
    { id: 'human', platformUserId: 'human-user', managerUserId: 'human-user' },
  ])
  h.tx.appUser.findUnique.mockResolvedValue({ id: 'human-user' })
  h.tx.draftSession.findMany.mockResolvedValue([board])
  h.tx.draftSession.findFirst.mockResolvedValue(board)
  h.tx.draftSession.updateMany.mockResolvedValue({ count: 1 })
  h.tx.draftPickTradeProposal.findMany.mockResolvedValue([original])
  h.tx.draftPickTradeProposal.findFirst.mockImplementation(async (args) =>
    args.include ? { ...original, session: board } : null)
  h.tx.draftPickTradeProposal.updateMany.mockResolvedValue({ count: 1 })
  h.tx.draftPickTradeProposal.create.mockResolvedValue({ id: 'new-offer' })
  h.prisma.sportsDataCache.createMany.mockResolvedValue({ count: 1 })
  h.prisma.$transaction.mockImplementation(async (resolve) => resolve(h.tx))
  h.review.mockResolvedValue(fair)
  h.notice.mockResolvedValue(undefined)
})

describe('commissioner controls for automated draft pick offers', () => {
  it('keeps both new actions off for an existing draft and separates counters from proactive offers', () => {
    const legacy = { ...settings, tradeRules: { ...DEFAULT_TRADE_RULES, npcDraftTradingEnabled: true } }
    expect(hasChimmyOfferAuthority(legacy, 'ai', 'human', 'outgoing')).toBe(false)
    expect(hasChimmyOfferAuthority(legacy, 'ai', 'human', 'counter')).toBe(false)
    const counterOnly = { ...settings, tradeRules: { ...settings.tradeRules, allowInbound: false, allowOutbound: false } }
    expect(hasChimmyOfferAuthority(counterOnly, 'ai', 'human', 'counter')).toBe(true)
    expect(hasChimmyOfferAuthority(counterOnly, 'ai', 'human', 'outgoing')).toBe(false)
  })

  it('creates a real reversed counter and closes the old offer under the same session version', async () => {
    expect(await tryChimmyDraftCounter('league', 'original', gradeSource, 4)).toBe(true)
    expect(h.tx.draftSession.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'draft', version: 4, status: 'in_progress' } }))
    expect(h.tx.draftPickTradeProposal.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      proposerRosterId: 'ai', receiverRosterId: 'human', giveRound: 3, giveSlot: 2, receiveRound: 3, receiveSlot: 1,
      giveOriginalRosterId: 'ai', receiveOriginalRosterId: 'human', responsePayload: { chimmyDraftOffer: 'counter' },
    }) }))
    expect(h.tx.draftPickTradeProposal.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'original', sessionId: 'draft', status: 'pending' },
      data: expect.objectContaining({ status: 'countered', responsePayload: { ai: true, counterProposalId: 'new-offer' } }),
    }))
    expect(h.notice).toHaveBeenCalledExactlyOnceWith('human-user', 'draft_trade_offer_received', { leagueId: 'league', tradeProposalId: 'new-offer', eventKey: 'new-offer' })
  })

  it('leaves the original pending when no fair grounded swap exists', async () => {
    h.review.mockResolvedValue({ ...fair, tradeGrade: { ...fair.tradeGrade, partnerLetter: 'D', getValue: 160 } })
    expect(await tryChimmyDraftCounter('league', 'original', gradeSource, 4)).toBe(false)
    expect(h.tx.draftPickTradeProposal.create).not.toHaveBeenCalled()
    expect(h.tx.draftPickTradeProposal.updateMany).not.toHaveBeenCalled()
    expect(h.notice).not.toHaveBeenCalled()
  })

  it('does not notify or commit a counter when another reply settled the original concurrently', async () => {
    h.tx.draftPickTradeProposal.updateMany.mockResolvedValue({ count: 0 })
    expect(await tryChimmyDraftCounter('league', 'original', gradeSource, 4)).toBe(false)
    expect(h.tx.aiManagerAuditLog.create).not.toHaveBeenCalled()
    expect(h.notice).not.toHaveBeenCalled()
  })

  it('sends at most one first offer from a board position across repeated scheduler ticks', async () => {
    h.tx.draftPickTradeProposal.findMany.mockResolvedValue([])
    h.prisma.sportsDataCache.createMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })
    expect(await runChimmyOutgoingDraftOffers()).toEqual({ examined: 1, sent: 1 })
    expect(await runChimmyOutgoingDraftOffers()).toEqual({ examined: 1, sent: 0 })
    expect(h.tx.draftPickTradeProposal.create).toHaveBeenCalledTimes(1)
    expect(h.tx.aiManagerAuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'trade_send' }) }))
  })

  it('blocks stale, transferred or closed draft seats before an offer can be sent', async () => {
    h.tx.draftSession.findFirst.mockResolvedValue({ ...board, version: 5 })
    expect(await tryChimmyDraftCounter('league', 'original', gradeSource, 4)).toBe(false)
    expect(h.tx.draftPickTradeProposal.create).not.toHaveBeenCalled()

    h.tx.draftSession.findFirst.mockResolvedValue(board)
    h.tx.roster.findMany.mockResolvedValue([{ id: 'ai', platformUserId: 'new-owner', managerUserId: 'new-owner' }])
    expect(await tryChimmyDraftCounter('league', 'original', gradeSource, 4)).toBe(false)
    expect(h.tx.draftPickTradeProposal.create).not.toHaveBeenCalled()

    h.deadline.mockResolvedValue('Trade deadline passed')
    expect(await tryChimmyDraftCounter('league', 'original', gradeSource, 4)).toBe(false)
    expect(h.notice).not.toHaveBeenCalled()
  })
})
