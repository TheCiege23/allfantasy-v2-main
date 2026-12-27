// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ session: vi.fn(), pick: vi.fn(), update: vi.fn(), archive: vi.fn(), lifecycle: vi.fn(), finalize: vi.fn(), transaction: vi.fn(), notify: vi.fn(), seasonContext: vi.fn(), completeSeason: vi.fn() }))
vi.mock('@/lib/draft-notifications', () => ({ notifyDraftLifecycle: m.notify }))
vi.mock('@/lib/prisma', () => ({ prisma: { draftSession: { findFirst: m.session }, $transaction: m.transaction } }))
vi.mock('@/lib/draft/draftLock', () => ({ withAuctionLock: async (_id: string, run: () => Promise<unknown>) => ({ acquired: true, value: await run() }) }))
vi.mock('@/lib/tournament/seasonDraftRuntime', () => ({ loadSeasonDraftContext: m.seasonContext, validateSeasonDraftPlayer: async () => null }))
vi.mock('@/lib/tournament/seasonDraftRefresh', () => ({ prepareSeasonDraftPool: async () => null }))
vi.mock('@/lib/tournament/seasonDraftCompletion', () => ({ completeSeasonDraftWithOutcome: m.completeSeason }))
vi.mock('@/lib/tournament/seasonDraftBoard', () => ({ seasonDraftSessionError: () => null }))
vi.mock('@/lib/draft-room/storedPickHeadshot', () => ({ resolveStoredPickHeadshot: async () => null }))
vi.mock('@/lib/league/league-roster-draft-gate', () => ({ isLeagueRosterDraftReady: async () => true }))
vi.mock('@/lib/draft-archive/events', () => ({ recordArchiveEvent: m.archive, updateSessionWithArchive: vi.fn(), json: (value: unknown) => value }))
vi.mock('@/server/services/leagueLifecycleService', () => ({ applyPostDraftLifecycleInTransaction: m.lifecycle }))
vi.mock('@/lib/live-draft-engine/postDraftFinalizeArtifacts', () => ({ runPostDraftFinalizationArtifacts: m.finalize }))
const survivorSetup = vi.hoisted(() => vi.fn())
vi.mock('@/lib/survivor-guillotine/operations', () => ({ bootstrapSGAfterDraft: survivorSetup }))
vi.mock('@/lib/salary-cap/SalaryCapLeagueConfig', () => ({ getSalaryCapConfig: async () => null }))
import { resolveAuctionWin, buildInitialAuctionSessionUpdate, getAuctionStateFromSession, getAuctionNominationOrder, advanceAuctionNominationIndex } from '@/lib/live-draft-engine/auction/AuctionEngine'

describe('rookie auction initialization', () => {
  const slotOrder = [{ slot: 1, rosterId: 'a', displayName: 'A' }, { slot: 2, rosterId: 'b', displayName: 'B' }]
  const trade = { round: 1, originalRosterId: 'a', newRosterId: 'b' }
  it('refuses to start a rookie auction when its frozen pick plan is missing', async () => {
    await expect(buildInitialAuctionSessionUpdate('league', { slotOrder, rounds: 2, draftModeLabel: 'rookie', auctionState: null })).rejects.toThrow('pick plan is missing')
  })
  it('applies transferred auction budget once when the draft starts', async () => {
    const initial = await buildInitialAuctionSessionUpdate('league', { slotOrder, rounds: 2, auctionBudgetPerTeam: 20, auctionState: { rookieAuction: { policy: 'budget', budgetPerTeam: 20, valuesByRound: { '1': 6 }, trades: [trade] } } })
    expect(initial.auctionBudgets).toEqual({ a: 14, b: 26 })
    expect(initial.auctionState.rookieAuction.trades).toEqual([trade])
  })
  it('uses traded nomination turns once, then repeats the normal rotation', async () => {
    const initial = await buildInitialAuctionSessionUpdate('league', { slotOrder, rounds: 2, auctionBudgetPerTeam: 20, auctionState: { rookieAuction: { policy: 'nominations', budgetPerTeam: 20, valuesByRound: {}, trades: [trade] } } })
    const state = getAuctionStateFromSession(initial)!
    const order = getAuctionNominationOrder(slotOrder, state)
    expect(order.map(entry => entry.rosterId)).toEqual(['b', 'b', 'a', 'b', 'a', 'b'])
    expect(advanceAuctionNominationIndex({ ...state, nominationOrderIndex: 3 }, order.length)).toBe(4)
    expect(advanceAuctionNominationIndex({ ...state, nominationOrderIndex: 5 }, order.length)).toBe(4)
  })
})

describe('auction completion', () => {
  it('journals the final sale transaction before handing off lifecycle and season rosters', async () => {
    const tx = { draftFinalization: { upsert: vi.fn() }, draftPick: { create: m.pick }, draftSession: { findUnique: vi.fn(async () => null), update: m.update, updateMany: vi.fn(async () => ({ count: 1 })) } }
    m.transaction.mockImplementation(async (run: (tx: unknown) => unknown) => run(tx))
    m.archive.mockResolvedValue({ eventId: 'event', context: {}, selected: {} })
    m.session.mockResolvedValue({ id: 'draft', leagueId: 'league', sessionKind: 'live', draftType: 'auction', status: 'in_progress', teamCount: 1, rounds: 1, timerSeconds: 30, timerEndAt: new Date('2026-01-01'), playerPool: 'all', slotOrder: [{ slot: 1, rosterId: 'a', displayName: 'A' }], auctionBudgetPerTeam: 200, auctionBudgets: { a: 200 }, auctionState: { nominationOrderIndex: 0, currentNomination: { playerName: 'Player', position: 'QB', playerId: 'p', team: null }, currentBid: 5, currentBidderRosterId: 'a' }, picks: [] })
    const result = await resolveAuctionWin('league', { force: true })
    expect(result).toMatchObject({ success: true, sold: true, winnerRosterId: 'a' })
    expect(tx.draftFinalization.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: { leagueId: 'league', sessionId: 'draft', nextAttempt: expect.any(Date) } }))
    expect(m.lifecycle).not.toHaveBeenCalled()
    expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'completed' }) }))
    expect(m.finalize).toHaveBeenCalledWith('league', 'draft')
  })
  it('refuses a stale concurrent resolution without recording another sale', async () => {
    vi.clearAllMocks()
    const tx = { draftFinalization: { upsert: vi.fn() }, draftPick: { create: m.pick }, draftSession: { findUnique: vi.fn(async () => null), update: m.update, updateMany: vi.fn(async () => ({ count: 0 })) } }
    m.transaction.mockImplementation(async (run: (tx: unknown) => unknown) => run(tx))
    m.session.mockResolvedValue({ id: 'draft', leagueId: 'league', sessionKind: 'live', version: 2, draftType: 'auction', status: 'in_progress', teamCount: 1, rounds: 1, timerSeconds: 30, timerEndAt: new Date('2026-01-01'), playerPool: 'all', slotOrder: [{ slot: 1, rosterId: 'a', displayName: 'A' }], auctionBudgetPerTeam: 200, auctionBudgets: { a: 200 }, auctionState: { nominationOrderIndex: 0, currentNomination: { playerName: 'Player', position: 'QB', playerId: 'p', team: null }, currentBid: 5, currentBidderRosterId: 'a' }, picks: [] })
    expect(await resolveAuctionWin('league', { force: true })).toMatchObject({ success: false, error: 'Auction changed. Reload and retry.' })
    expect(m.pick).not.toHaveBeenCalled()
    expect(m.lifecycle).not.toHaveBeenCalled()
    expect(m.notify).not.toHaveBeenCalled()
  })

})

/**
 * The final sale completes the auction's session itself, so `completeDraftSession` finds it already completed and
 * sends nothing: an auction league was never told its draft had ended, while every other draft type was.
 */
describe('auction completion — the "draft ended" notice', () => {
  const slotOrder = [{ slot: 1, rosterId: 'a', displayName: 'A' }]
  const arrange = (rounds: number, claimed = 1) => {
    vi.clearAllMocks()
    const tx = { draftFinalization: { upsert: vi.fn() }, draftPick: { create: m.pick }, draftSession: { findUnique: vi.fn(async () => null), update: m.update, updateMany: vi.fn(async () => ({ count: claimed })) } }
    m.transaction.mockImplementation(async (run: (tx: unknown) => unknown) => run(tx))
    m.archive.mockResolvedValue({ eventId: 'event', context: {}, selected: {} })
    m.session.mockResolvedValue({ id: 'draft', leagueId: 'league', sessionKind: 'live', draftType: 'auction', status: 'in_progress', teamCount: 1, rounds, timerSeconds: 30, timerEndAt: new Date('2026-01-01'), playerPool: 'all', slotOrder, auctionBudgetPerTeam: 200, auctionBudgets: { a: 200 }, auctionState: { nominationOrderIndex: 0, currentNomination: { playerName: 'Player', position: 'QB', playerId: 'p', team: null }, currentBid: 5, currentBidderRosterId: 'a' }, picks: [] })
  }

  it('🛑 the final sale sends it once, keyed on the draft, after the season rosters are written', async () => {
    arrange(1)
    expect(await resolveAuctionWin('league', { force: true })).toMatchObject({ success: true, sold: true })
    expect(m.notify).toHaveBeenCalledExactlyOnceWith('league', 'draft_ended', 'draft')
    expect(m.notify.mock.invocationCallOrder[0]).toBeGreaterThan(m.finalize.mock.invocationCallOrder[0]!)
  })

  it('🛑 the final sale also deals a Survivor Guilly league its tribes and idols, once its rosters are written', async () => {
    arrange(1)
    await resolveAuctionWin('league', { force: true })
    expect(survivorSetup).toHaveBeenCalledExactlyOnceWith('league')
    expect(survivorSetup.mock.invocationCallOrder[0]).toBeGreaterThan(m.finalize.mock.invocationCallOrder[0]!)
    // Failing there does not fail the sale or the notice.
    arrange(1)
    survivorSetup.mockRejectedValueOnce(new Error('Drafted roster count does not match Survivor rules.'))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await resolveAuctionWin('league', { force: true })).toMatchObject({ success: true, sold: true })
    expect(m.notify).toHaveBeenCalledTimes(1)
    logged.mockRestore()
  })

  it('a sale that is not the last sends nothing', async () => {
    arrange(2)
    expect(await resolveAuctionWin('league', { force: true })).toMatchObject({ success: true, sold: true })
    expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'in_progress' }) }))
    expect(m.notify).not.toHaveBeenCalled()
    expect(survivorSetup).not.toHaveBeenCalled()
  })

  it.each([
    ['sends it when this sale checkpointed the board', true, 1],
    ['leaves it to the completer that did', false, 0],
  ])('a tournament season auction %s', async (_label, transitioned, sent) => {
    arrange(1)
    m.seasonContext.mockResolvedValue({ config: { rules: {} } })
    m.completeSeason.mockResolvedValue({ completed: true, transitioned, sessionId: 'draft' })
    try {
      expect(await resolveAuctionWin('league')).toMatchObject({ success: true, sold: true })
      expect(m.completeSeason).toHaveBeenCalledWith('league')
      expect(m.notify).toHaveBeenCalledTimes(sent)
    } finally {
      m.seasonContext.mockReset()
    }
  })

  it('a failed notice does not fail the sale', async () => {
    arrange(1)
    m.notify.mockRejectedValueOnce(new Error('push down'))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await resolveAuctionWin('league', { force: true })).toMatchObject({ success: true, sold: true })
    expect(logged).toHaveBeenCalled()
    logged.mockRestore()
  })
})
