import { beforeEach, describe, expect, it, vi } from 'vitest'

const now = new Date('2026-01-15T12:00:00.000Z')

const hm = vi.hoisted(() => ({
  draftSessionFindMany: vi.fn(),
  draftSessionFindUnique: vi.fn(),
  draftPickFindFirst: vi.fn(),
  isLeagueRosterDraftReady: vi.fn(),
  getDraftUISettingsForLeague: vi.fn(),
  getDraftConfigForLeague: vi.fn(),
  tryQueueAutoPick: vi.fn(),
  submitBestAvailableAutopickForExpiredTimer: vi.fn(),
  submitPick: vi.fn(),
  appendPickToRosterDraftSnapshot: vi.fn(),
  invalidateLeagueDraftCaches: vi.fn(),
  buildSessionSnapshot: vi.fn(),
  auctionTick: vi.fn(),
  repairDraftCompletionIfBoardFull: vi.fn(),
}))

vi.mock('@/lib/live-draft-engine/postDraftFinalizeArtifacts', () => ({
  repairDraftCompletionIfBoardFull: hm.repairDraftCompletionIfBoardFull,
}))

vi.mock('@/lib/live-draft-engine/auction', () => ({
  runAuctionAutomationTick: hm.auctionTick,
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    draftSession: {
      findMany: hm.draftSessionFindMany,
      findUnique: hm.draftSessionFindUnique,
      findFirst: hm.draftSessionFindUnique,
    },
    draftPick: { findFirst: hm.draftPickFindFirst },
  },
}))

vi.mock('@/lib/league/league-roster-draft-gate', () => ({
  isLeagueRosterDraftReady: hm.isLeagueRosterDraftReady,
}))

vi.mock('@/lib/draft-defaults/DraftUISettingsResolver', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/draft-defaults/DraftUISettingsResolver')>()
  return {
    ...mod,
    getDraftUISettingsForLeague: hm.getDraftUISettingsForLeague,
  }
})

vi.mock('@/lib/draft-defaults/DraftRoomConfigResolver', () => ({
  getDraftConfigForLeague: hm.getDraftConfigForLeague,
}))

vi.mock('@/lib/live-draft-engine/slow-draft/SlowDraftRuntimeService', () => ({
  tryQueueAutoPick: hm.tryQueueAutoPick,
}))

vi.mock('@/lib/live-draft-engine/autopickBestAvailableSubmit', () => ({
  submitBestAvailableAutopickForExpiredTimer: hm.submitBestAvailableAutopickForExpiredTimer,
}))

vi.mock('@/lib/live-draft-engine/PickSubmissionService', () => ({
  submitPick: hm.submitPick,
}))

vi.mock('@/lib/live-draft-engine/RosterAssignmentService', () => ({
  appendPickToRosterDraftSnapshot: hm.appendPickToRosterDraftSnapshot,
}))

vi.mock('@/lib/live-draft-engine/DraftSessionService', () => ({
  buildSessionSnapshot: hm.buildSessionSnapshot,
  reconcileOvernightDraftTimerForLeague: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/league/invalidateLeagueDraftCaches', () => ({
  invalidateLeagueDraftCaches: hm.invalidateLeagueDraftCaches,
}))

vi.mock('@/lib/draft-notifications', () => ({
  notifyAutoPickFired: vi.fn(),
  notifyDraftIntelPickConfirmation: vi.fn(),
  notifyDraftIntelOnClockUrgent: vi.fn(),
  notifyDraftIntelQueueReady: vi.fn(),
  notifyOnTheClockAfterPick: vi.fn(),
  notifyQueuePlayerUnavailable: vi.fn(),
}))

vi.mock('@/lib/draft-intelligence', () => ({
  publishDraftIntelForUpcomingManagers: vi.fn().mockResolvedValue([]),
  sendDraftIntelDm: vi.fn().mockResolvedValue(null),
}))

function baseSession(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ds-1',
    leagueId: 'league-1',
    version: 0,
    status: 'in_progress',
    draftType: 'snake',
    cpuAutoPick: true,
    timerEndAt: new Date('2026-01-15T11:55:00.000Z'),
    timerSeconds: 90,
    pausedRemainingSeconds: null,
    rounds: 15,
    teamCount: 12,
    thirdRoundReversal: false,
    slotOrder: [
      { slot: 1, rosterId: 'r1', displayName: 'T1' },
      { slot: 2, rosterId: 'r2', displayName: 'T2' },
    ],
    tradedPicks: [],
    picks: [],
    queues: [],
    ...overrides,
  }
}

describe('processExpiredDraftPicks', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    hm.isLeagueRosterDraftReady.mockResolvedValue(true)
    hm.getDraftUISettingsForLeague.mockResolvedValue({
      autoPickEnabled: true,
      timerMode: 'per_pick',
      slowDraftPauseWindow: null,
    })
    hm.getDraftConfigForLeague.mockResolvedValue({ autopick_behavior: 'queue-first' })
    hm.tryQueueAutoPick.mockResolvedValue({ success: false })
    hm.submitBestAvailableAutopickForExpiredTimer.mockResolvedValue({
      ok: true,
      pick: {
        playerName: 'Bpa Rb',
        position: 'RB',
        team: 'DAL',
        playerId: 'p-bpa',
        byeWeek: 7,
        reason: 'bpa',
        strategy: 'bpa',
      },
    })
    hm.submitPick.mockResolvedValue({ success: true })
    hm.draftPickFindFirst.mockResolvedValue({
      playerName: 'Queue Guy',
      position: 'WR',
      team: 'NYG',
      playerId: 'q1',
      byeWeek: 8,
    })
  })

  it('processes an expired in-progress draft via BPA when queue is empty', async () => {
    hm.draftSessionFindMany.mockResolvedValue([{ leagueId: 'league-1' }])
    hm.draftSessionFindUnique
      .mockResolvedValueOnce(baseSession())
      .mockResolvedValueOnce({
        version: 0,
        status: 'in_progress',
        timerEndAt: new Date('2026-01-15T11:55:00.000Z'),
        _count: { picks: 0 },
      })
      .mockResolvedValueOnce({
        version: 0,
        status: 'in_progress',
        timerEndAt: new Date('2026-01-15T11:55:00.000Z'),
        _count: { picks: 0 },
      })

    const { processExpiredDraftPicks } = await import('@/lib/live-draft-engine/expired-picks/processExpiredDraftPicks')
    const summary = await processExpiredDraftPicks({ now, maxLeagues: 10 })

    expect(summary.scanned).toBe(1)
    expect(summary.processed).toBe(1)
    expect(hm.submitBestAvailableAutopickForExpiredTimer).toHaveBeenCalledWith('league-1', 'r1', 1)
    expect(hm.submitPick).not.toHaveBeenCalledWith(
      expect.objectContaining({ position: 'K' }),
    )
    expect(hm.invalidateLeagueDraftCaches).toHaveBeenCalledWith('league-1')
  })

  /*
   * A full board left in_progress (its completion step failed) used to be skipped as
   * no_current_pick forever; only a person opening the draft room healed it.
   */
  it('finishes a full board left in_progress instead of skipping it', async () => {
    const picks = Array.from({ length: 4 }, (_, i) => ({ overall: i + 1, playerName: `P${i + 1}`, position: 'RB', pickMetadata: null }))
    hm.draftSessionFindMany.mockResolvedValue([{ leagueId: 'league-1' }])
    hm.draftSessionFindUnique.mockResolvedValue(baseSession({ rounds: 2, teamCount: 2, picks }))
    hm.repairDraftCompletionIfBoardFull.mockResolvedValue(true)
    const { processExpiredDraftPicks } = await import('@/lib/live-draft-engine/expired-picks/processExpiredDraftPicks')
    const summary = await processExpiredDraftPicks({ now, maxLeagues: 10 })
    expect(hm.repairDraftCompletionIfBoardFull).toHaveBeenCalledWith('league-1')
    expect(summary.details[0]).toEqual({ leagueId: 'league-1', outcome: 'skipped', reason: 'board_full_completed' })
    expect(hm.submitBestAvailableAutopickForExpiredTimer).not.toHaveBeenCalled()
  })

  it('a board with an open slot still autopicks and never runs the completion repair', async () => {
    const picks = Array.from({ length: 3 }, (_, i) => ({ overall: i + 1, playerName: `P${i + 1}`, position: 'RB', pickMetadata: null }))
    hm.draftSessionFindMany.mockResolvedValue([{ leagueId: 'league-1' }])
    hm.draftSessionFindUnique
      .mockResolvedValueOnce(baseSession({ rounds: 2, teamCount: 2, picks }))
      .mockResolvedValue({ version: 0, status: 'in_progress', timerEndAt: new Date('2026-01-15T11:55:00.000Z'), _count: { picks: 3 } })
    const { processExpiredDraftPicks } = await import('@/lib/live-draft-engine/expired-picks/processExpiredDraftPicks')
    await processExpiredDraftPicks({ now, maxLeagues: 10 })
    expect(hm.repairDraftCompletionIfBoardFull).not.toHaveBeenCalled()
  })

  it('skips non-expired drafts (none returned from findMany)', async () => {
    hm.draftSessionFindMany.mockResolvedValue([])
    const { processExpiredDraftPicks } = await import('@/lib/live-draft-engine/expired-picks/processExpiredDraftPicks')
    const summary = await processExpiredDraftPicks({ now, maxLeagues: 10 })
    expect(summary.scanned).toBe(0)
    expect(summary.processed).toBe(0)
    expect(hm.tryQueueAutoPick).not.toHaveBeenCalled()
  })

  it('skips paused drafts (status not in_progress on load)', async () => {
    hm.draftSessionFindMany.mockResolvedValue([{ leagueId: 'league-1' }])
    hm.draftSessionFindUnique.mockResolvedValue(
      baseSession({ status: 'paused', timerEndAt: new Date('2026-01-15T11:55:00.000Z') }),
    )
    const { processExpiredDraftPicks } = await import('@/lib/live-draft-engine/expired-picks/processExpiredDraftPicks')
    const summary = await processExpiredDraftPicks({ now, maxLeagues: 10 })
    expect(summary.processed).toBe(0)
    expect(summary.skipped).toBe(1)
    expect(hm.tryQueueAutoPick).not.toHaveBeenCalled()
  })

  it('skips when commissioner disabled auto-pick in draft UI settings', async () => {
    hm.draftSessionFindMany.mockResolvedValue([{ leagueId: 'league-1' }])
    hm.getDraftUISettingsForLeague.mockResolvedValue({
      autoPickEnabled: false,
      timerMode: 'per_pick',
      slowDraftPauseWindow: null,
    })
    const { processExpiredDraftPicks } = await import('@/lib/live-draft-engine/expired-picks/processExpiredDraftPicks')
    const summary = await processExpiredDraftPicks({ now, maxLeagues: 10 })
    expect(summary.skipped).toBe(1)
    expect(hm.draftSessionFindUnique).not.toHaveBeenCalled()
  })

  it('skips when roster configuration is incomplete', async () => {
    hm.draftSessionFindMany.mockResolvedValue([{ leagueId: 'league-1' }])
    hm.isLeagueRosterDraftReady.mockResolvedValue(false)
    const { processExpiredDraftPicks } = await import('@/lib/live-draft-engine/expired-picks/processExpiredDraftPicks')
    const summary = await processExpiredDraftPicks({ now, maxLeagues: 10 })
    expect(summary.processed).toBe(0)
    expect(summary.skipped).toBe(1)
    expect(hm.draftSessionFindUnique).not.toHaveBeenCalled()
  })

  it('skips BPA when session version changes after queue miss (concurrency guard)', async () => {
    hm.draftSessionFindMany.mockResolvedValue([{ leagueId: 'league-1' }])
    hm.draftSessionFindUnique
      .mockResolvedValueOnce(baseSession({ version: 3 }))
      .mockResolvedValueOnce({
        version: 3,
        status: 'in_progress',
        timerEndAt: new Date('2026-01-15T11:55:00.000Z'),
        _count: { picks: 0 },
      })
      .mockResolvedValueOnce({
        version: 4,
        status: 'in_progress',
        timerEndAt: new Date('2026-01-15T11:55:00.000Z'),
        _count: { picks: 0 },
      })

    hm.tryQueueAutoPick.mockResolvedValue({ success: false })

    const { processExpiredDraftPicks } = await import('@/lib/live-draft-engine/expired-picks/processExpiredDraftPicks')
    const summary = await processExpiredDraftPicks({ now, maxLeagues: 10 })
    expect(summary.processed).toBe(0)
    expect(summary.skipped).toBe(1)
    expect(hm.submitBestAvailableAutopickForExpiredTimer).not.toHaveBeenCalled()
  })

  it('uses queue-first pick and does not call BPA when queue succeeds', async () => {
    hm.draftSessionFindMany.mockResolvedValue([{ leagueId: 'league-1' }])
    hm.draftSessionFindUnique
      .mockResolvedValueOnce(baseSession())
      .mockResolvedValueOnce({
        version: 0,
        status: 'in_progress',
        timerEndAt: new Date('2026-01-15T11:55:00.000Z'),
        _count: { picks: 0 },
      })
    hm.tryQueueAutoPick.mockResolvedValue({ success: true, playerName: 'Queue Guy' })

    const { processExpiredDraftPicks } = await import('@/lib/live-draft-engine/expired-picks/processExpiredDraftPicks')
    const summary = await processExpiredDraftPicks({ now, maxLeagues: 10 })
    expect(summary.processed).toBe(1)
    expect(hm.submitBestAvailableAutopickForExpiredTimer).not.toHaveBeenCalled()
    expect(hm.appendPickToRosterDraftSnapshot).toHaveBeenCalledWith(
      'league-1',
      'r1',
      expect.objectContaining({ playerName: 'Queue Guy', position: 'WR' }),
    )
  })

  it('submits skip placeholder when autopick_behavior is skip and queue is empty', async () => {
    hm.draftSessionFindMany.mockResolvedValue([{ leagueId: 'league-1' }])
    hm.getDraftConfigForLeague.mockResolvedValue({ autopick_behavior: 'skip' })
    hm.draftSessionFindUnique
      .mockResolvedValueOnce(baseSession())
      .mockResolvedValueOnce({
        version: 0,
        status: 'in_progress',
        timerEndAt: new Date('2026-01-15T11:55:00.000Z'),
        _count: { picks: 0 },
      })
      .mockResolvedValueOnce({
        version: 0,
        status: 'in_progress',
        timerEndAt: new Date('2026-01-15T11:55:00.000Z'),
        _count: { picks: 0 },
      })
    hm.tryQueueAutoPick.mockResolvedValue({ success: false })
    const { processExpiredDraftPicks } = await import('@/lib/live-draft-engine/expired-picks/processExpiredDraftPicks')
    const summary = await processExpiredDraftPicks({ now, maxLeagues: 10 })
    expect(summary.processed).toBe(1)
    expect(hm.submitPick).toHaveBeenCalledWith(
      expect.objectContaining({
        leagueId: 'league-1',
        rosterId: 'r1',
        position: 'SKIP',
        playerName: '(Skipped)',
        source: 'auto',
      }),
    )
    expect(hm.submitBestAvailableAutopickForExpiredTimer).not.toHaveBeenCalled()
  })

  it('skips when cpuAutoPick is disabled on the session', async () => {
    hm.draftSessionFindMany.mockResolvedValue([{ leagueId: 'league-1' }])
    hm.draftSessionFindUnique.mockResolvedValue(baseSession({ cpuAutoPick: false }))
    const { processExpiredDraftPicks } = await import('@/lib/live-draft-engine/expired-picks/processExpiredDraftPicks')
    const summary = await processExpiredDraftPicks({ now, maxLeagues: 10 })
    expect(summary.skipped).toBe(1)
    expect(hm.tryQueueAutoPick).not.toHaveBeenCalled()
  })
})

/**
 * 🛑 AN AUCTION WITH NOBODY IN THE ROOM NEVER CLOSED A BID. The server tick skipped auctions
 * (`auction_not_supported`), and the auction clock only advanced off a browser's poll. These pin the
 * server running the room's own automation tick for an expired auction.
 */
describe('processExpiredDraftPicks — auctions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    hm.isLeagueRosterDraftReady.mockResolvedValue(true)
  })

  it('scans auction drafts alongside snake and linear', async () => {
    hm.draftSessionFindMany.mockResolvedValue([])
    const { processExpiredDraftPicks } = await import('@/lib/live-draft-engine/expired-picks/processExpiredDraftPicks')
    await processExpiredDraftPicks({ now, maxLeagues: 10 })
    expect(hm.draftSessionFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ draftType: { in: ['snake', 'linear', 'auction'] }, sleeperDraftId: null }),
    }))
  })

  it('🛑 an expired auction runs the room’s automation tick and counts as processed', async () => {
    hm.draftSessionFindMany.mockResolvedValue([{ leagueId: 'league-a', draftType: 'auction' }])
    hm.auctionTick.mockResolvedValue({ changed: true, actions: [{ type: 'auto_resolve', sold: true, winnerRosterId: 'r2', amount: 14 }] })
    const { processExpiredDraftPicks } = await import('@/lib/live-draft-engine/expired-picks/processExpiredDraftPicks')
    const summary = await processExpiredDraftPicks({ now, maxLeagues: 10 })
    expect(hm.auctionTick).toHaveBeenCalledWith('league-a', { settleChimmyBids: true })
    expect(summary).toMatchObject({ scanned: 1, processed: 1, skipped: 0 })
    expect(summary.details[0]).toEqual({ leagueId: 'league-a', outcome: 'processed_auction', actions: ['auto_resolve'] })
    expect(hm.invalidateLeagueDraftCaches).toHaveBeenCalledWith('league-a')
    // Never the snake/linear pick path.
    expect(hm.tryQueueAutoPick).not.toHaveBeenCalled()
    expect(hm.submitPick).not.toHaveBeenCalled()
  })

  it('closing a bid is the clock, not an autopick: it runs even when auto-pick is off', async () => {
    hm.getDraftUISettingsForLeague.mockResolvedValue({ autoPickEnabled: false, timerMode: 'per_pick', slowDraftPauseWindow: null })
    hm.draftSessionFindMany.mockResolvedValue([{ leagueId: 'league-a', draftType: 'auction' }])
    hm.auctionTick.mockResolvedValue({ changed: true, actions: [{ type: 'auto_resolve', sold: false }] })
    const { processExpiredDraftPicks } = await import('@/lib/live-draft-engine/expired-picks/processExpiredDraftPicks')
    expect((await processExpiredDraftPicks({ now, maxLeagues: 10 })).processed).toBe(1)
  })

  it('a tick with nothing to do is a skip; a throwing tick is an error, not a crash', async () => {
    hm.draftSessionFindMany.mockResolvedValue([
      { leagueId: 'league-a', draftType: 'auction' },
      { leagueId: 'league-b', draftType: 'auction' },
    ])
    hm.auctionTick.mockResolvedValueOnce({ changed: false, actions: [] }).mockRejectedValueOnce(new Error('lock backend down'))
    const { processExpiredDraftPicks } = await import('@/lib/live-draft-engine/expired-picks/processExpiredDraftPicks')
    const summary = await processExpiredDraftPicks({ now, maxLeagues: 10 })
    expect(summary).toMatchObject({ scanned: 2, processed: 0, skipped: 1 })
    expect(summary.errors).toEqual([{ leagueId: 'league-b', message: 'lock backend down' }])
  })

  it('an auction league whose rosters are not draft-ready is skipped before any tick', async () => {
    hm.isLeagueRosterDraftReady.mockResolvedValue(false)
    hm.draftSessionFindMany.mockResolvedValue([{ leagueId: 'league-a', draftType: 'auction' }])
    const { processExpiredDraftPicks } = await import('@/lib/live-draft-engine/expired-picks/processExpiredDraftPicks')
    const summary = await processExpiredDraftPicks({ now, maxLeagues: 10 })
    expect(hm.auctionTick).not.toHaveBeenCalled()
    expect(summary.details[0]).toMatchObject({ outcome: 'skipped', reason: 'roster_configuration_incomplete' })
  })
})
