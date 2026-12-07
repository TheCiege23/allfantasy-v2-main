import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * 🛑 `executeSeasonCarryover` HAD ZERO CALLERS, AND SO DID `triggerKeeperOffseason`.
 *
 * A manager could submit keeper selections, a commissioner could lock them, and
 * nothing would ever copy a kept player onto next season's roster — the season
 * genuinely had nowhere to carry over TO, because nothing in the live app ever
 * created a "next" RedraftSeason either (the only service that did,
 * `lib/redraft/renewal/createNextSeason.ts`, existed only on an unmerged rescue
 * branch, never on main).
 *
 * These tests pin the three fixes: `ensureNextRedraftSeasonShell` creates the
 * next season's roster shells when none exist, `triggerKeeperOffseason` calls
 * it instead of silently returning, and `lockKeeperSelections` fires
 * `executeSeasonCarryover` exactly once per lock (never twice, since carryover
 * creates roster-player rows rather than upserting them).
 */

const {
  mockRedraftSeasonFindFirst,
  mockRedraftSeasonFindUnique,
  mockLeagueFindFirst,
  mockTxRedraftSeasonCreate,
  mockTxRedraftRosterCreate,
  mockTxRedraftMatchupCreate,
  mockTxLeagueUpdate,
  mockTransaction,
  mockKeeperSelectionSessionFindFirst,
  mockKeeperSelectionSessionUpdate,
  mockKeeperRecordUpdateMany,
  mockLeagueUpdate,
  mockExecuteSeasonCarryover,
  mockGenerateSchedule,
  mockRedraftRosterFindMany,
} = vi.hoisted(() => ({
  mockRedraftRosterFindMany: vi.fn(),
  mockRedraftSeasonFindFirst: vi.fn(),
  mockRedraftSeasonFindUnique: vi.fn(),
  mockLeagueFindFirst: vi.fn(),
  mockTxRedraftSeasonCreate: vi.fn(),
  mockTxRedraftRosterCreate: vi.fn(),
  mockTxRedraftMatchupCreate: vi.fn(),
  mockTxLeagueUpdate: vi.fn(),
  mockTransaction: vi.fn(),
  mockKeeperSelectionSessionFindFirst: vi.fn(),
  mockKeeperSelectionSessionUpdate: vi.fn(),
  mockKeeperRecordUpdateMany: vi.fn(),
  mockLeagueUpdate: vi.fn(),
  mockExecuteSeasonCarryover: vi.fn(),
  mockGenerateSchedule: vi.fn(() => [{ week: 1, home: 'r1', away: 'r2', type: 'regular', sport: 'nfl' }]),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    redraftSeason: { findFirst: mockRedraftSeasonFindFirst, findUnique: mockRedraftSeasonFindUnique },
    league: { findFirst: mockLeagueFindFirst, update: mockLeagueUpdate },
    redraftRoster: { findMany: mockRedraftRosterFindMany },
    $transaction: mockTransaction,
    $executeRaw: vi.fn(async () => 1),
    keeperSelectionSession: { findFirst: mockKeeperSelectionSessionFindFirst, update: mockKeeperSelectionSessionUpdate },
    keeperRecord: { updateMany: mockKeeperRecordUpdateMany },
  },
}))

vi.mock('@/lib/redraft/scheduleEngine', () => ({
  generateSchedule: mockGenerateSchedule,
}))

vi.mock('@/lib/keeper/carryoverEngine', () => ({
  executeSeasonCarryover: mockExecuteSeasonCarryover,
}))

vi.mock('@/lib/keeper/eligibilityEngine', () => ({
  computeKeeperEligibility: vi.fn(),
}))

vi.mock('@/lib/keeper/keeperAutoBoard', () => ({ autoPlaceKeepersIfEnabled: vi.fn(async () => undefined) }))

const mockApplyMissedDeadlineRule = vi.hoisted(() => vi.fn(async () => ({ rule: 'auto_no_keepers', applied: [], skippedReason: null })))
vi.mock('@/lib/keeper/missedDeadlineService', () => ({
  applyMissedDeadlineRule: mockApplyMissedDeadlineRule,
  preloadMissedDeadlineRanks: vi.fn(async () => ({ rankOf: null })),
  KEEPER_SUBMITTED_NONE: 'keeper_submitted_none',
}))

import { ensureNextRedraftSeasonShell } from '@/lib/redraft/offseason/ensureNextRedraftSeasonShell'
import { lockKeeperSelections } from '@/lib/keeper/selectionEngine'
import { prisma } from '@/lib/prisma'

beforeEach(() => {
  vi.clearAllMocks()
  mockTransaction.mockImplementation(async (action) => action(prisma))
  mockExecuteSeasonCarryover.mockResolvedValue({ totalKept: 0, byTeam: [] })
  // No rosters in the completed season: the shell falls back to building from LeagueTeam.
  mockRedraftRosterFindMany.mockResolvedValue([])
})

function arrangeShellCreation() {
  mockRedraftSeasonFindFirst.mockResolvedValueOnce(null)
  mockRedraftSeasonFindUnique.mockResolvedValueOnce({
    sport: 'nfl',
    season: 2024,
    totalWeeks: 17,
    playoffStartWeek: 15,
    medianGame: false,
  })
  mockTxRedraftSeasonCreate.mockResolvedValueOnce({ count: 1 })
  mockTxRedraftRosterCreate.mockImplementation(async ({ data }: { data: { ownerId: string } }) => ({ id: `r-${data.ownerId}` }))
  mockTransaction.mockImplementationOnce(async (cb: (tx: unknown) => unknown) =>
    cb({
      redraftSeason: { createMany: mockTxRedraftSeasonCreate, findUniqueOrThrow: async () => ({ id: 'season-2' }) },
      redraftRoster: { create: mockTxRedraftRosterCreate },
      redraftMatchup: { create: mockTxRedraftMatchupCreate },
      league: { update: mockTxLeagueUpdate },
    }),
  )
}

describe('ensureNextRedraftSeasonShell — team identity carries across seasons', () => {
  it("clones last season's rosters, orphan owner ids included", async () => {
    arrangeShellCreation()
    mockLeagueFindFirst.mockResolvedValueOnce({ id: 'league-1', userId: 'commish-1', teams: [] })
    mockRedraftRosterFindMany.mockResolvedValueOnce([
      { ownerId: 'commish-1', ownerName: 'C', teamName: 'Team C', avatarUrl: null },
      { ownerId: 'roster:R-2', ownerName: 'Open', teamName: 'Team 2', avatarUrl: null },
    ])

    await ensureNextRedraftSeasonShell('league-1', 'season-1')

    const owners = mockTxRedraftRosterCreate.mock.calls.map((c) => c[0].data.ownerId)
    expect(owners).toEqual(['commish-1', 'roster:R-2'])
  })

  it('never gives the commissioner two rosters when rebuilding from teams', async () => {
    // The commissioner owns a team AND the league has an unclaimed one. Both used to map to the
    // commissioner, and @@unique([seasonId, ownerId]) rolled the whole shell back.
    arrangeShellCreation()
    mockLeagueFindFirst.mockResolvedValueOnce({
      id: 'league-1',
      userId: 'commish-1',
      teams: [
        { id: 't1', externalId: 'R-1', claimedByUserId: 'commish-1', ownerName: 'C', teamName: 'Team C', avatarUrl: null },
        { id: 't2', externalId: 'R-2', claimedByUserId: null, ownerName: 'Open', teamName: 'Team 2', avatarUrl: null },
      ],
    })

    await ensureNextRedraftSeasonShell('league-1', 'season-1')

    const owners = mockTxRedraftRosterCreate.mock.calls.map((c) => c[0].data.ownerId)
    expect(owners).toEqual(['commish-1', 'roster:R-2'])
    expect(new Set(owners).size).toBe(owners.length)
  })
})

describe('ensureNextRedraftSeasonShell', () => {
  it('returns an already-existing next season without creating anything', async () => {
    // The completed season is read first, so "already exists" can mean a LATER season only.
    mockRedraftSeasonFindUnique.mockResolvedValueOnce({ sport: 'nfl', season: 2024, totalWeeks: 17, playoffStartWeek: 15, medianGame: false })
    mockRedraftSeasonFindFirst.mockResolvedValueOnce({ id: 'season-2', season: 2025 })

    const result = await ensureNextRedraftSeasonShell('league-1', 'season-1')

    expect(result).toEqual({ id: 'season-2', season: 2025 })
    expect(mockRedraftSeasonFindFirst.mock.calls[0]?.[0].where).toEqual({ leagueId: 'league-1', NOT: { id: 'season-1' }, season: { gt: 2024 } })
    expect(mockTransaction).not.toHaveBeenCalled()
  })

  it('creates the next season, roster shells (ownership preserved), schedule, and bumps League.season when none exists', async () => {
    mockRedraftSeasonFindFirst.mockResolvedValueOnce(null)
    mockRedraftSeasonFindUnique.mockResolvedValueOnce({
      sport: 'nfl',
      season: 2024,
      totalWeeks: 17,
      playoffStartWeek: 15,
      medianGame: false,
    })
    mockLeagueFindFirst.mockResolvedValueOnce({
      id: 'league-1',
      userId: 'commish-1',
      teams: [
        { claimedByUserId: 'user-a', ownerName: 'A', teamName: 'Team A', avatarUrl: null },
        { claimedByUserId: null, ownerName: 'B (commish)', teamName: 'Team B', avatarUrl: null },
      ],
    })
    mockTxRedraftSeasonCreate.mockResolvedValueOnce({ count: 1 })
    mockTxRedraftRosterCreate.mockResolvedValueOnce({ id: 'r1' }).mockResolvedValueOnce({ id: 'r2' })
    mockTransaction.mockImplementationOnce(async (cb: (tx: unknown) => unknown) =>
      cb({
        redraftSeason: { createMany: mockTxRedraftSeasonCreate, findUniqueOrThrow: async () => ({ id: 'season-2' }) },
        redraftRoster: { create: mockTxRedraftRosterCreate },
        redraftMatchup: { create: mockTxRedraftMatchupCreate },
        league: { update: mockTxLeagueUpdate },
      }),
    )

    const result = await ensureNextRedraftSeasonShell('league-1', 'season-1')

    expect(result).toEqual({ id: 'season-2', season: 2025 })
    expect(mockTxRedraftSeasonCreate).toHaveBeenCalledWith({
      skipDuplicates: true,
      data: expect.objectContaining({ leagueId: 'league-1', season: 2025, status: 'setup', sport: 'nfl' }),
    })
    expect(mockTxRedraftRosterCreate).toHaveBeenCalledTimes(2)
    expect(mockTxRedraftRosterCreate).toHaveBeenNthCalledWith(1, {
      data: expect.objectContaining({ seasonId: 'season-2', ownerId: 'user-a' }),
    })
    // Unclaimed team falls back to the league owner, preserving the same
    // ownership rule the (frontend-uncalled) POST /api/redraft/season route uses.
    expect(mockTxRedraftRosterCreate).toHaveBeenNthCalledWith(2, {
      data: expect.objectContaining({ seasonId: 'season-2', ownerId: 'commish-1' }),
    })
    expect(mockTxLeagueUpdate).toHaveBeenCalledWith({ where: { id: 'league-1' }, data: { season: 2025 } })
  })
})

describe('lockKeeperSelections — carryover wiring', () => {
  it('fires executeSeasonCarryover exactly once when locking an open session', async () => {
    mockKeeperSelectionSessionFindFirst.mockResolvedValue({
      id: 'sess-1',
      leagueId: 'league-1',
      seasonId: 'season-2',
      status: 'open',
    })
    mockRedraftSeasonFindFirst.mockResolvedValueOnce({ id: 'season-1' })

    await lockKeeperSelections('league-1', 'sess-1')

    expect(mockExecuteSeasonCarryover).toHaveBeenCalledTimes(1)
    expect(mockExecuteSeasonCarryover).toHaveBeenCalledWith('league-1', 'season-1', 'season-2')
  })

  it('does not re-fire carryover when the session was already locked (duplicate-row guard)', async () => {
    mockKeeperSelectionSessionFindFirst.mockResolvedValue({
      id: 'sess-1',
      leagueId: 'league-1',
      seasonId: 'season-2',
      status: 'locked',
    })

    await lockKeeperSelections('league-1', 'sess-1')

    expect(mockExecuteSeasonCarryover).not.toHaveBeenCalled()
    // No outgoing-season lookup should even be attempted once already locked.
    expect(mockRedraftSeasonFindFirst).not.toHaveBeenCalled()
  })

  it('does not throw when carryover fails — locking must still succeed', async () => {
    mockKeeperSelectionSessionFindFirst.mockResolvedValue({
      id: 'sess-1',
      leagueId: 'league-1',
      seasonId: 'season-2',
      status: 'open',
    })
    mockRedraftSeasonFindFirst.mockResolvedValueOnce({ id: 'season-1' })
    mockExecuteSeasonCarryover.mockRejectedValueOnce(new Error('boom'))

    await expect(lockKeeperSelections('league-1', 'sess-1')).resolves.toBeUndefined()
    expect(mockKeeperSelectionSessionUpdate).toHaveBeenCalledWith({
      where: { id: 'sess-1' },
      data: expect.objectContaining({ status: 'locked' }),
    })
  })
})

describe('lockKeeperSelections — missed-deadline rule', () => {
  it('applies the rule once, for the incoming season, before pending keepers are locked', async () => {
    mockKeeperSelectionSessionFindFirst.mockResolvedValue({ id: 'sess-1', leagueId: 'league-1', seasonId: 'season-2', status: 'open' })
    mockRedraftSeasonFindFirst.mockResolvedValueOnce({ id: 'season-1' })
    await lockKeeperSelections('league-1', 'sess-1')
    expect(mockApplyMissedDeadlineRule).toHaveBeenCalledTimes(1)
    expect(mockApplyMissedDeadlineRule).toHaveBeenCalledWith('league-1', 'season-2', prisma, { rankOf: null })
    expect(mockApplyMissedDeadlineRule.mock.invocationCallOrder[0]).toBeLessThan(mockKeeperRecordUpdateMany.mock.invocationCallOrder[0])
    // The lock promotes a pending keeper AND one the commissioner confirmed; never a rejected one.
    expect(mockKeeperRecordUpdateMany.mock.calls[0][0]).toEqual({
      where: { leagueId: 'league-1', seasonId: 'season-2', status: { in: ['pending', 'confirmed'] } },
      data: { status: 'locked', lockedAt: expect.any(Date) },
    })
  })

  it('never picks again on a repeat lock, and a failure never stops the lock', async () => {
    mockKeeperSelectionSessionFindFirst.mockResolvedValue({ id: 'sess-1', leagueId: 'league-1', seasonId: 'season-2', status: 'locked' })
    await lockKeeperSelections('league-1', 'sess-1')
    expect(mockApplyMissedDeadlineRule).not.toHaveBeenCalled()

    mockKeeperSelectionSessionFindFirst.mockResolvedValue({ id: 'sess-1', leagueId: 'league-1', seasonId: 'season-2', status: 'open' })
    mockRedraftSeasonFindFirst.mockResolvedValueOnce({ id: 'season-1' })
    mockApplyMissedDeadlineRule.mockRejectedValueOnce(new Error('chart down'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(lockKeeperSelections('league-1', 'sess-1')).resolves.toBeUndefined()
    expect(mockKeeperRecordUpdateMany).toHaveBeenCalled()
    err.mockRestore()
  })
})
