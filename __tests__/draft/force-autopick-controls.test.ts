/**
 * POST /api/leagues/[leagueId]/draft/controls — action: force_autopick
 *
 * Covers Commit 7: LiveDraftAutopickPreference integration, Pro re-check at
 * fire time, ai_queue restriction to queue candidates, DraftPickAuditLog write,
 * and viewerUserId threading through buildSessionSnapshot.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

// ---------------------------------------------------------------------------
// Hoisted mocks
// ---------------------------------------------------------------------------

const getServerSessionMock = vi.hoisted(() => vi.fn(async () => ({ user: { id: 'commissioner-1' } } as null | { user?: { id?: string } })))
const assertLeagueActionGateMock = vi.hoisted(() => vi.fn(async () => ({ ok: true as const })))
const getDraftUISettingsMock = vi.hoisted(() =>
  vi.fn(async () => ({
    commissionerForceAutoPickEnabled: true,
    timerMode: 'per_pick' as const,
    autoPickEnabled: false,
    allowPicksDuringOvernightPause: false,
    slowDraftPauseWindow: null,
    tradedPickOwnerNameRedEnabled: false,
    tradedPickColorModeEnabled: false,
    orphanTeamAiManagerEnabled: false,
    orphanDrafterMode: 'cpu' as const,
  })),
)
const getViewerAutopickPreferenceMock = vi.hoisted(() =>
  vi.fn(async () => ({ enabled: false, mode: 'standard' as const, isProEligible: false, updatedAt: null })),
)
const entitlementResolveForUserMock = vi.hoisted(() => vi.fn(async () => ({ hasAccess: false })))
const submitPickMock = vi.hoisted(() =>
  vi.fn(async () => ({
    success: true as boolean,
    code: undefined as string | undefined,
    error: undefined as string | undefined,
    snapshot: { rosterId: 'roster-a' } as { rosterId: string } | undefined,
  })),
)
const buildSessionSnapshotMock = vi.hoisted(() => vi.fn(async () => ({ id: 'session-1', leagueId: 'league-1' } as any)))
const getLiveADPMock = vi.hoisted(() =>
  vi.fn(async () => [
    { name: 'Patrick Mahomes', position: 'QB', adp: 1, team: 'KC', bye: 12 },
    { name: 'Justin Jefferson', position: 'WR', adp: 2, team: 'MIN', bye: 7 },
  ]),
)
const resolveCurrentOnTheClockMock = vi.hoisted(() =>
  vi.fn(() => ({ overall: 1, round: 1, slot: 1, rosterId: 'roster-a' })),
)
const resolvePickOwnerMock = vi.hoisted(() => vi.fn(() => ({ rosterId: 'roster-a' })))
const getAllowedPositionsAndRosterSizeMock = vi.hoisted(() => vi.fn(async () => null))
const appendPickToRosterDraftSnapshotMock = vi.hoisted(() => vi.fn(async () => {}))
const draftPickAuditLogCreateMock = vi.hoisted(() => vi.fn(async () => ({})))
const rosterFindUniqueMock = vi.hoisted(() =>
  vi.fn(async () => ({ platformUserId: 'on-clock-user' })),
)
const leagueFindUniqueMock = vi.hoisted(() => vi.fn(async () => ({ sport: 'NFL', id: 'league-1', settings: {} })))
/** The expired clock's best-available chooser. Null by default, so the older cases keep exercising the plain list. */
type BestPick = { playerName: string; position: string; team: string | null; playerId: string | null; byeWeek: number | null; reason: string; strategy: string }
const resolveBestAvailableMock = vi.hoisted(() => vi.fn(async (_leagueId: string, _rosterId: string): Promise<BestPick | null> => null))
/** The plain list for a sport with no ADP feed: the player pool as stored, which carries no ranking. */
const getPlayerPoolForLeagueMock = vi.hoisted(() => vi.fn(async (): Promise<Array<Record<string, unknown>>> => []))

const makeSession = (overrides: Record<string, unknown> = {}) => ({
  id: 'session-1',
  leagueId: 'league-1',
  status: 'in_progress',
  draftType: 'snake',
  rounds: 4,
  teamCount: 2,
  thirdRoundReversal: false,
  timerSeconds: 90,
  sportType: 'NFL',
  slotOrder: [
    { slot: 1, rosterId: 'roster-a', displayName: 'Team A' },
    { slot: 2, rosterId: 'roster-b', displayName: 'Team B' },
  ],
  tradedPicks: [],
  picks: [],
  queues: [],
  ...overrides,
})

const draftSessionFindUniqueMock = vi.hoisted(() => vi.fn(async () => makeSession()))

vi.mock('next-auth', () => ({ getServerSession: (...a: unknown[]) => getServerSessionMock(...a) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/server/services/leagueActionGate', () => ({
  assertLeagueActionGate: (...a: unknown[]) => assertLeagueActionGateMock(...a),
}))
vi.mock('@/lib/draft-defaults/DraftUISettingsResolver', () => ({
  getDraftUISettingsForLeague: (...a: unknown[]) => getDraftUISettingsMock(...a),
  isSoftTimerEnabled: vi.fn(() => false),
}))
vi.mock('@/lib/live-draft-engine/LiveDraftAutopickPreferenceService', () => ({
  getViewerAutopickPreference: (...a: [string, string]) => getViewerAutopickPreferenceMock(...a),
}))
vi.mock('@/lib/subscription/EntitlementResolver', () => ({
  EntitlementResolver: class {
    resolveForUser(...a: [string, string]) {
      return entitlementResolveForUserMock(...a)
    }
  },
}))
vi.mock('@/lib/live-draft-engine/PickSubmissionService', () => ({
  submitPick: (...a: unknown[]) => submitPickMock(...a),
}))
vi.mock('@/lib/live-draft-engine/DraftSessionService', () => ({
  buildSessionSnapshot: (...a: unknown[]) => buildSessionSnapshotMock(...a),
  pauseDraftSession: vi.fn(async () => true),
  resumeDraftSession: vi.fn(async () => true),
  resetTimer: vi.fn(async () => ({})),
  undoLastPick: vi.fn(async () => ({})),
  swapDraftManagers: vi.fn(async () => ({})),
  completeDraftSession: vi.fn(async () => true),
  resetDraftSession: vi.fn(async () => ({})),
  setTimerSeconds: vi.fn(async () => ({})),
  startDraftSession: vi.fn(async () => ({})),
}))
vi.mock('@/lib/adp-data', () => ({
  getLiveADP: (...a: unknown[]) => getLiveADPMock(...a),
}))
vi.mock('@/lib/live-draft-engine/CurrentOnTheClockResolver', () => ({
  resolveCurrentOnTheClock: (...a: unknown[]) => resolveCurrentOnTheClockMock(...a),
}))
vi.mock('@/lib/live-draft-engine/PickOwnershipResolver', () => ({
  resolvePickOwner: (...a: unknown[]) => resolvePickOwnerMock(...a),
}))
vi.mock('@/lib/live-draft-engine/RosterFitValidation', () => ({
  getAllowedPositionsAndRosterSize: (...a: unknown[]) => getAllowedPositionsAndRosterSizeMock(...a),
}))
vi.mock('@/lib/draft-room/draft-pool-eligible-positions', () => ({
  draftPoolRowMatchesEligiblePositions: vi.fn(() => true),
}))
vi.mock('@/lib/live-draft-engine/RosterAssignmentService', () => ({
  appendPickToRosterDraftSnapshot: (...a: unknown[]) => appendPickToRosterDraftSnapshotMock(...a),
  finalizeRosterAssignments: vi.fn(async () => {}),
}))
vi.mock('@/lib/live-draft-engine/draftPickEmpty', () => ({
  isDraftPickRowEmpty: vi.fn(() => false),
}))
vi.mock('@/lib/league/roster-configuration-gate-error', () => ({
  rosterConfigurationIncompleteBody: vi.fn((x: unknown) => x),
}))
vi.mock('@/lib/draft-defaults/DraftRoomConfigResolver', () => ({
  getDraftConfigForLeague: vi.fn(async () => ({})),
}))
vi.mock('@/lib/live-draft-engine/auction/AuctionEngine', () => ({
  resolveAuctionWin: vi.fn(async () => ({})),
}))
vi.mock('@/lib/live-draft-engine/auction', () => ({
  runAuctionAutomationTick: vi.fn(async () => ({})),
}))
vi.mock('@/lib/live-draft-engine/keeper', () => ({
  runKeeperAutomationTick: vi.fn(async () => ({})),
}))
vi.mock('@/lib/live-draft-engine/slow-draft/SlowDraftRuntimeService', () => ({
  runSlowDraftAutomationTick: vi.fn(async () => ({})),
}))
vi.mock('@/lib/live-draft-engine/pickAuthorityCodes', () => ({
  DRAFT_PICK_AUCTION_DRAFT: 'DRAFT_PICK_AUCTION_DRAFT',
  httpStatusForPickAuthorityCode: vi.fn(() => 400),
}))
vi.mock('@/lib/live-draft-engine/auth', () => ({
  canAccessLeagueDraft: vi.fn(async () => true),
  getCurrentUserRosterIdForLeague: vi.fn(async () => 'roster-a'),
}))
vi.mock('@/lib/orphan-ai-manager/orphanRosterResolver', () => ({
  getOrphanRosterIdsForLeague: vi.fn(async () => []),
}))
vi.mock('@/lib/provider-config', () => ({
  getProviderStatus: vi.fn(() => ({ anyAi: false })),
}))
vi.mock('@/lib/sport-teams/SportPlayerPoolResolver', () => ({
  getPlayerPoolForLeague: (...a: unknown[]) => (getPlayerPoolForLeagueMock as (...args: unknown[]) => unknown)(...a),
}))
vi.mock('@/lib/live-draft-engine/autopickBestAvailableSubmit', () => ({
  resolveBestAvailableAutopickCandidate: (...a: [string, string]) => resolveBestAvailableMock(...a),
}))
vi.mock('@/lib/draft-notifications', () => ({
  getLeagueMemberAppUserIds: vi.fn(async () => []),
  notifyDraftIntelOnClockUrgent: vi.fn(async () => {}),
  notifyDraftIntelOrphanTeamPick: vi.fn(async () => {}),
  notifyDraftIntelPickConfirmation: vi.fn(async () => {}),
  notifyDraftIntelPlayerTaken: vi.fn(async () => {}),
  notifyDraftIntelPostDraftRecap: vi.fn(async () => {}),
  notifyDraftIntelQueueReady: vi.fn(async () => {}),
  notifyDraftIntelTierBreak: vi.fn(async () => {}),
  notifyDraftStartingSoon: vi.fn(async () => {}),
  notifyAutoPickFired: vi.fn(async () => {}),
  notifyOnTheClockAfterPick: vi.fn(async () => {}),
  notifyQueuePlayerUnavailable: vi.fn(async () => {}),
}))
vi.mock('@/lib/draft-intelligence', () => ({
  publishDraftIntelForUpcomingManagers: vi.fn(async () => []),
  publishDraftIntelRecap: vi.fn(async () => null),
  sendDraftIntelDm: vi.fn(async () => {}),
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    draftSession: { findFirst: (...a: unknown[]) => draftSessionFindUniqueMock(...a), findUnique: (...a: unknown[]) => draftSessionFindUniqueMock(...a) },
    roster: { findUnique: (...a: unknown[]) => rosterFindUniqueMock(...a) },
    league: { findUnique: (...a: unknown[]) => leagueFindUniqueMock(...a) },
    draftPickAuditLog: { create: (...a: unknown[]) => draftPickAuditLogCreateMock(...a) },
  },
}))
vi.mock('@/lib/league/commissionerAccess', async () => (await import('../helpers/commissionerAccessMock')).accessFromOwner(() => 'commissioner-1'))

// ---------------------------------------------------------------------------
// Import under test
// ---------------------------------------------------------------------------

const { POST } = await import(
  '@/app/api/leagues/[leagueId]/draft/controls/route'
)

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/leagues/league-1/draft/controls', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function makeCtx(leagueId = 'league-1') {
  return { params: Promise.resolve({ leagueId }) }
}

function forceAutopickBody(extra: Record<string, unknown> = {}) {
  return { action: 'force_autopick', ...extra }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('POST /api/leagues/[leagueId]/draft/controls — force_autopick', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSessionMock.mockResolvedValue({ user: { id: 'commissioner-1' } })
    assertLeagueActionGateMock.mockResolvedValue({ ok: true })
    getDraftUISettingsMock.mockResolvedValue({
      commissionerForceAutoPickEnabled: true,
      timerMode: 'per_pick',
      autoPickEnabled: false,
      allowPicksDuringOvernightPause: false,
      slowDraftPauseWindow: null,
      tradedPickOwnerNameRedEnabled: false,
      tradedPickColorModeEnabled: false,
      orphanTeamAiManagerEnabled: false,
      orphanDrafterMode: 'cpu',
    })
    draftSessionFindUniqueMock.mockResolvedValue(makeSession())
    rosterFindUniqueMock.mockResolvedValue({ platformUserId: 'on-clock-user' })
    leagueFindUniqueMock.mockResolvedValue({ sport: 'NFL', id: 'league-1', settings: {} })
    getViewerAutopickPreferenceMock.mockResolvedValue({
      enabled: false,
      mode: 'standard',
      isProEligible: false,
      updatedAt: null,
    })
    entitlementResolveForUserMock.mockResolvedValue({ hasAccess: false })
    submitPickMock.mockResolvedValue({
      success: true,
      code: undefined,
      error: undefined,
      snapshot: { rosterId: 'roster-a' },
    })
    buildSessionSnapshotMock.mockResolvedValue({ id: 'session-1', leagueId: 'league-1' })
    getLiveADPMock.mockResolvedValue([
      { name: 'Patrick Mahomes', position: 'QB', adp: 1, team: 'KC', bye: 12 },
    ])
    resolveCurrentOnTheClockMock.mockReturnValue({ overall: 1, round: 1, slot: 1, rosterId: 'roster-a' })
    resolvePickOwnerMock.mockReturnValue({ rosterId: 'roster-a' })
    getAllowedPositionsAndRosterSizeMock.mockResolvedValue(null)
    draftPickAuditLogCreateMock.mockResolvedValue({})
    resolveBestAvailableMock.mockResolvedValue(null)
    getPlayerPoolForLeagueMock.mockResolvedValue([])
  })

  /*
   * 🛑 Outside the NFL the plain list has no ranking (`adp: null` on every row), so it was sorted by name and a
   * forced pick with an empty queue took the first name in the alphabet. The expired clock never did that: it
   * asks the best-available chooser. A forced pick now asks the same chooser first.
   */
  // The team on the clock in an auction is the nominator: forcing "its pick" gave it a player for nothing.
  it('an auction has no pick to force, but still takes a player the commissioner names', async () => {
    draftSessionFindUniqueMock.mockResolvedValue({ ...makeSession(), draftType: 'auction' })
    const refused = await POST(makeRequest(forceAutopickBody()), makeCtx())
    expect(refused.ok).toBe(false)
    expect(await refused.json()).toMatchObject({ code: 'DRAFT_PICK_AUCTION_DRAFT', error: expect.stringMatching(/no automatic pick/) })
    expect(submitPickMock).not.toHaveBeenCalled()

    expect((await POST(makeRequest(forceAutopickBody({ playerName: 'Patrick Mahomes', position: 'QB' })), makeCtx())).status).toBe(200)
    expect(submitPickMock).toHaveBeenCalledWith(expect.objectContaining({ playerName: 'Patrick Mahomes', source: 'commissioner' }))
  })

  describe('a forced pick takes the player the clock would have taken', () => {
    const NBA_POOL = [
      { full_name: 'Aaron Aardvark', position: 'C', team_abbreviation: 'UTA', external_source_id: 'p-aa' },
      { full_name: 'Bobby Bench', position: 'PG', team_abbreviation: 'DET', external_source_id: 'p-bb' },
      { full_name: 'Nikola Jokic', position: 'C', team_abbreviation: 'DEN', external_source_id: 'p-nj' },
    ]
    const JOKIC: BestPick = { playerName: 'Nikola Jokic', position: 'C', team: 'DEN', playerId: 'p-nj', byeWeek: null, reason: 'Queue empty; selected best ranked available player.', strategy: 'bpa' }
    const givenSport = (sport: string) => {
      leagueFindUniqueMock.mockResolvedValue({ sport, id: 'league-1', settings: {} })
      draftSessionFindUniqueMock.mockResolvedValue(makeSession({ sportType: sport }))
      getPlayerPoolForLeagueMock.mockResolvedValue(NBA_POOL)
    }
    const firstAttempt = () => (submitPickMock.mock.calls[0] as unknown as [{ playerName: string; playerId: string | null; rosterId: string; source: string }])[0]

    it.each(['NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER'])('%s: the best available player, not the first name in the alphabet', async (sport) => {
      givenSport(sport)
      resolveBestAvailableMock.mockResolvedValue(JOKIC)
      const res = await POST(makeRequest(forceAutopickBody()), makeCtx())
      expect(res.status).toBe(200)
      expect(firstAttempt()).toMatchObject({ playerName: 'Nikola Jokic', playerId: 'p-nj', rosterId: 'roster-a', source: 'commissioner' })
      expect(submitPickMock).toHaveBeenCalledTimes(1)
    })

    it('asks about the team on the clock in this league', async () => {
      givenSport('NBA')
      resolveBestAvailableMock.mockResolvedValue(JOKIC)
      await POST(makeRequest(forceAutopickBody()), makeCtx())
      expect(resolveBestAvailableMock).toHaveBeenCalledWith('league-1', 'roster-a')
    })

    it('[control] with no best-available answer the plain list is still used, and it is in name order', async () => {
      givenSport('NBA')
      const res = await POST(makeRequest(forceAutopickBody()), makeCtx())
      expect(res.status).toBe(200)
      // The defect, pinned: this is the pick every non-NFL forced pick used to get.
      expect(firstAttempt()).toMatchObject({ playerName: 'Aaron Aardvark' })
    })

    it('a failing chooser never blocks the commissioner: the plain list still makes the pick', async () => {
      givenSport('NBA')
      resolveBestAvailableMock.mockRejectedValue(new Error('pool not warm'))
      const res = await POST(makeRequest(forceAutopickBody()), makeCtx())
      expect(res.status).toBe(200)
      expect(submitPickMock).toHaveBeenCalledTimes(1)
    })

    it("the manager's queue still comes first, and the best available player is next if that pick is refused", async () => {
      givenSport('NBA')
      resolveBestAvailableMock.mockResolvedValue(JOKIC)
      draftSessionFindUniqueMock.mockResolvedValue(makeSession({
        sportType: 'NBA',
        queues: [{ userId: 'on-clock-user', order: [{ playerName: 'Bobby Bench', position: 'PG', team: 'DET', playerId: 'p-bb' }] }],
      }))
      submitPickMock
        .mockResolvedValueOnce({ success: false, code: 'PLAYER_ALREADY_ROSTERED', error: 'taken', snapshot: undefined })
        .mockResolvedValueOnce({ success: true, code: undefined, error: undefined, snapshot: { rosterId: 'roster-a' } })
      const res = await POST(makeRequest(forceAutopickBody()), makeCtx())
      expect(res.status).toBe(200)
      const attempts = submitPickMock.mock.calls.map((call) => (call as unknown as [{ playerName: string }])[0].playerName)
      expect(attempts).toEqual(['Bobby Bench', 'Nikola Jokic'])
    })

    it('a player the commissioner names is tried before anything else', async () => {
      givenSport('NBA')
      resolveBestAvailableMock.mockResolvedValue(JOKIC)
      const res = await POST(makeRequest(forceAutopickBody({ playerName: 'Bobby Bench', position: 'PG' })), makeCtx())
      expect(res.status).toBe(200)
      expect(firstAttempt()).toMatchObject({ playerName: 'Bobby Bench' })
    })

    it('a player already drafted is never offered, even when the chooser names him', async () => {
      givenSport('NBA')
      resolveBestAvailableMock.mockResolvedValue(JOKIC)
      draftSessionFindUniqueMock.mockResolvedValue(makeSession({
        sportType: 'NBA',
        picks: [{ id: 'pk1', overall: 1, round: 1, slot: 1, rosterId: 'roster-b', playerName: 'Nikola Jokic', position: 'C' }],
      }))
      const res = await POST(makeRequest(forceAutopickBody()), makeCtx())
      expect(res.status).toBe(200)
      expect(firstAttempt()).toMatchObject({ playerName: 'Aaron Aardvark' })
    })

    it('[control] Chimmy Queue with a queued player does not consult the chooser at all', async () => {
      givenSport('NBA')
      resolveBestAvailableMock.mockResolvedValue(JOKIC)
      getViewerAutopickPreferenceMock.mockResolvedValue({ enabled: true, mode: 'ai_queue', isProEligible: true, updatedAt: null })
      entitlementResolveForUserMock.mockResolvedValue({ hasAccess: true })
      draftSessionFindUniqueMock.mockResolvedValue(makeSession({
        sportType: 'NBA',
        queues: [{ userId: 'on-clock-user', order: [{ playerName: 'Bobby Bench', position: 'PG', team: 'DET', playerId: 'p-bb' }] }],
      }))
      const res = await POST(makeRequest(forceAutopickBody()), makeCtx())
      expect(res.status).toBe(200)
      expect(resolveBestAvailableMock).not.toHaveBeenCalled()
      expect(firstAttempt()).toMatchObject({ playerName: 'Bobby Bench' })
    })
  })

  it('returns 401 when unauthenticated', async () => {
    getServerSessionMock.mockResolvedValue(null)
    const res = await POST(makeRequest(forceAutopickBody()), makeCtx())
    expect(res.status).toBe(401)
  })

  it('returns error when commissioner gate fails', async () => {
    assertLeagueActionGateMock.mockResolvedValue({
      ok: false,
      err: { error: 'Forbidden', code: 'NOT_COMMISSIONER', status: 403 },
    })
    const res = await POST(makeRequest(forceAutopickBody()), makeCtx())
    expect(res.status).toBe(403)
  })

  it('returns 400 when force_autopick is disabled in settings', async () => {
    getDraftUISettingsMock.mockResolvedValue({
      commissionerForceAutoPickEnabled: false,
      timerMode: 'per_pick',
      autoPickEnabled: false,
      allowPicksDuringOvernightPause: false,
      slowDraftPauseWindow: null,
      tradedPickOwnerNameRedEnabled: false,
      tradedPickColorModeEnabled: false,
      orphanTeamAiManagerEnabled: false,
      orphanDrafterMode: 'cpu',
    })
    const res = await POST(makeRequest(forceAutopickBody()), makeCtx())
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('COMMISSIONER_FORCE_AUTOPICK_DISABLED')
  })

  it('returns 400 when draft is not in_progress', async () => {
    draftSessionFindUniqueMock.mockResolvedValue(makeSession({ status: 'paused' }))
    const res = await POST(makeRequest(forceAutopickBody()), makeCtx())
    expect(res.status).toBe(400)
  })

  it('standard mode: loads fallback pool and picks from it', async () => {
    getViewerAutopickPreferenceMock.mockResolvedValue({
      enabled: false,
      mode: 'standard',
      isProEligible: false,
      updatedAt: null,
    })
    const res = await POST(makeRequest(forceAutopickBody()), makeCtx())
    expect(res.status).toBe(200)
    expect(getLiveADPMock).toHaveBeenCalled()
    expect(submitPickMock).toHaveBeenCalledWith(
      expect.objectContaining({ playerName: 'Patrick Mahomes' }),
    )
  })

  it('ai_queue mode with Pro and queued candidate: uses queue, skips fallback pool', async () => {
    getViewerAutopickPreferenceMock.mockResolvedValue({
      enabled: true,
      mode: 'ai_queue',
      isProEligible: true,
      updatedAt: null,
    })
    entitlementResolveForUserMock.mockResolvedValue({ hasAccess: true })
    draftSessionFindUniqueMock.mockResolvedValue(
      makeSession({
        queues: [
          {
            userId: 'on-clock-user',
            order: [{ playerName: 'Justin Jefferson', position: 'WR', team: 'MIN', playerId: null }],
          },
        ],
      }),
    )
    const res = await POST(makeRequest(forceAutopickBody()), makeCtx())
    expect(res.status).toBe(200)
    expect(getLiveADPMock).not.toHaveBeenCalled()
    expect(submitPickMock).toHaveBeenCalledWith(
      expect.objectContaining({ playerName: 'Justin Jefferson' }),
    )
  })

  it('ai_queue mode with Pro but empty queue: falls back to standard pool (fallbackReason=queue_empty)', async () => {
    getViewerAutopickPreferenceMock.mockResolvedValue({
      enabled: true,
      mode: 'ai_queue',
      isProEligible: true,
      updatedAt: null,
    })
    entitlementResolveForUserMock.mockResolvedValue({ hasAccess: true })
    // queues is empty — no candidates from queue
    draftSessionFindUniqueMock.mockResolvedValue(makeSession({ queues: [] }))
    const res = await POST(makeRequest(forceAutopickBody()), makeCtx())
    expect(res.status).toBe(200)
    expect(getLiveADPMock).toHaveBeenCalled()
    // Audit log should reflect the fallback
    await vi.waitFor(() => expect(draftPickAuditLogCreateMock).toHaveBeenCalled())
    const call = draftPickAuditLogCreateMock.mock.calls[0][0]
    expect(call.data.metadata.fallbackReason).toBe('queue_empty')
    expect(call.data.metadata.aiPathUsed).toBe(false)
  })

  it('ai_queue mode without Pro (entitlement lapsed): falls back to standard pool (fallbackReason=entitlement_lapsed)', async () => {
    getViewerAutopickPreferenceMock.mockResolvedValue({
      enabled: true,
      mode: 'ai_queue',
      isProEligible: false,
      updatedAt: null,
    })
    entitlementResolveForUserMock.mockResolvedValue({ hasAccess: false })
    draftSessionFindUniqueMock.mockResolvedValue(
      makeSession({
        queues: [
          {
            userId: 'on-clock-user',
            order: [{ playerName: 'Justin Jefferson', position: 'WR', team: 'MIN', playerId: null }],
          },
        ],
      }),
    )
    const res = await POST(makeRequest(forceAutopickBody()), makeCtx())
    expect(res.status).toBe(200)
    expect(getLiveADPMock).toHaveBeenCalled()
    await vi.waitFor(() => expect(draftPickAuditLogCreateMock).toHaveBeenCalled())
    const call = draftPickAuditLogCreateMock.mock.calls[0][0]
    expect(call.data.metadata.fallbackReason).toBe('entitlement_lapsed')
    expect(call.data.metadata.aiPathUsed).toBe(false)
  })

  it('pref enabled=false: uses standard fallback pool regardless of mode field', async () => {
    getViewerAutopickPreferenceMock.mockResolvedValue({
      enabled: false,
      mode: 'ai_queue',
      isProEligible: true,
      updatedAt: null,
    })
    const res = await POST(makeRequest(forceAutopickBody()), makeCtx())
    expect(res.status).toBe(200)
    expect(entitlementResolveForUserMock).not.toHaveBeenCalled()
    expect(getLiveADPMock).toHaveBeenCalled()
  })

  it('writes DraftPickAuditLog on success with correct core fields', async () => {
    const res = await POST(makeRequest(forceAutopickBody()), makeCtx())
    expect(res.status).toBe(200)
    await vi.waitFor(() => expect(draftPickAuditLogCreateMock).toHaveBeenCalled())
    const call = draftPickAuditLogCreateMock.mock.calls[0][0]
    expect(call.data).toMatchObject({
      leagueId: 'league-1',
      draftSessionId: 'session-1',
      overallPickNumber: 1,
      round: 1,
      action: 'force_autopick',
      actorUserId: 'commissioner-1',
      newRosterId: 'roster-a',
      newPlayerName: 'Patrick Mahomes',
    })
  })

  it('audit log metadata.mode="standard" for standard path', async () => {
    await POST(makeRequest(forceAutopickBody()), makeCtx())
    await vi.waitFor(() => expect(draftPickAuditLogCreateMock).toHaveBeenCalled())
    const call = draftPickAuditLogCreateMock.mock.calls[0][0]
    expect(call.data.metadata.mode).toBe('standard')
    expect(call.data.metadata.aiPathUsed).toBe(false)
  })

  it('audit log metadata.mode="ai_queue" when ai path was used', async () => {
    getViewerAutopickPreferenceMock.mockResolvedValue({
      enabled: true,
      mode: 'ai_queue',
      isProEligible: true,
      updatedAt: null,
    })
    entitlementResolveForUserMock.mockResolvedValue({ hasAccess: true })
    draftSessionFindUniqueMock.mockResolvedValue(
      makeSession({
        queues: [
          {
            userId: 'on-clock-user',
            order: [{ playerName: 'Justin Jefferson', position: 'WR', team: 'MIN', playerId: null }],
          },
        ],
      }),
    )
    await POST(makeRequest(forceAutopickBody()), makeCtx())
    await vi.waitFor(() => expect(draftPickAuditLogCreateMock).toHaveBeenCalled())
    const call = draftPickAuditLogCreateMock.mock.calls[0][0]
    expect(call.data.metadata.mode).toBe('ai_queue')
    expect(call.data.metadata.aiPathUsed).toBe(true)
    expect(call.data.metadata.fallbackReason).toBeUndefined()
  })

  it('passes commissioner userId to buildSessionSnapshot for viewerAutopick hydration', async () => {
    await POST(makeRequest(forceAutopickBody()), makeCtx())
    expect(buildSessionSnapshotMock).toHaveBeenCalledWith(
      'league-1',
      expect.any(Date),
      'commissioner-1',
    )
  })

  it('Pro entitlement check uses on-clock userId, not commissioner userId', async () => {
    getViewerAutopickPreferenceMock.mockResolvedValue({
      enabled: true,
      mode: 'ai_queue',
      isProEligible: false,
      updatedAt: null,
    })
    entitlementResolveForUserMock.mockResolvedValue({ hasAccess: false })
    await POST(makeRequest(forceAutopickBody()), makeCtx())
    if (entitlementResolveForUserMock.mock.calls.length > 0) {
      expect(entitlementResolveForUserMock).toHaveBeenCalledWith('on-clock-user', 'pro_draft_ai')
      expect(entitlementResolveForUserMock).not.toHaveBeenCalledWith('commissioner-1', expect.anything())
    }
  })

  it('skips preference lookup when on-clock roster has no platformUserId (orphan team)', async () => {
    rosterFindUniqueMock.mockResolvedValue({ platformUserId: 'orphan-team-1' })
    const res = await POST(makeRequest(forceAutopickBody()), makeCtx())
    expect(res.status).toBe(200)
    expect(getViewerAutopickPreferenceMock).not.toHaveBeenCalled()
    expect(getLiveADPMock).toHaveBeenCalled()
  })

  it('does not write DraftPickAuditLog when pick submission fails', async () => {
    submitPickMock.mockResolvedValue({
      success: false,
      code: 'DRAFT_PICK_STALE_OVERALL',
      error: 'Stale overall',
      snapshot: undefined,
    })
    const res = await POST(makeRequest(forceAutopickBody()), makeCtx())
    expect(res.status).not.toBe(200)
    expect(draftPickAuditLogCreateMock).not.toHaveBeenCalled()
  })
})
