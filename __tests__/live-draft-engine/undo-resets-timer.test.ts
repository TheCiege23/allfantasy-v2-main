/**
 * undoLastPick — timer reset behavior (mocked Prisma).
 *
 * Bug fixed: before this commit, undoLastPick bumped `version` but left
 * `timerEndAt` pointing at the old pick's deadline. A commissioner undo at
 * T-5s would give the restored on-clock manager only 5 seconds before the
 * auto-pick worker fired again.
 *
 * Fixed behavior:
 * - in_progress + timerSeconds set  → fresh timerEndAt, clear pausedRemainingSeconds + overnightFrozenPickSeconds
 * - paused                           → timer fields untouched (resume still works)
 * - in_progress + untimed            → timer fields untouched
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
// This suite isolates timer policy. Archive transaction persistence has its own suite.
vi.mock('@/lib/draft-archive/events', () => ({ recordArchiveEvent: vi.fn().mockResolvedValue({}) }))

// ---------------------------------------------------------------------------
// Hoisted store + Prisma mock
// ---------------------------------------------------------------------------

const ctx = vi.hoisted(() => {
  type PickRow = {
    id: string
    sessionId: string
    overall: number
    round: number
    slot: number
    rosterId: string
    playerName: string
    position: string
    playerId?: string | null
    team?: string | null
    source?: string | null
  }

  let capturedUpdateData: Record<string, unknown> | null = null
  let deletedPickId: string | null = null
  let deletedContractWhere: unknown = null

  const store = {
    session: {
      id: 'session-1',
      leagueId: 'league-1',
      status: 'in_progress' as string,
      timerSeconds: 90 as number | null,
      // Simulate a nearly-expired timer — 5 s left.
      timerEndAt: new Date(Date.now() + 5_000) as Date | null,
      pausedRemainingSeconds: null as number | null,
      overnightFrozenPickSeconds: null as number | null,
      version: 3,
    },
    picks: [
      {
        id: 'pick-1',
        sessionId: 'session-1',
        overall: 1,
        round: 1,
        slot: 1,
        rosterId: 'roster-a',
        playerName: 'Patrick Mahomes',
        position: 'QB',
        team: 'KC',
        source: 'user',
      },
    ] as PickRow[],
  }

  function buildTx() {
    return {
      draftPick: {
        delete: vi.fn(async ({ where }: { where: { id: string } }) => {
          deletedPickId = where.id
          store.picks = store.picks.filter((p) => p.id !== where.id)
        }),
      },
      draftSession: {
        // The pointer sync (draftProgressPointer.ts) reads the session back; it has its own suite.
        findUnique: vi.fn(async () => null),
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          capturedUpdateData = { ...data }
        }),
      },
      draftPickAuditLog: {
        create: vi.fn(async () => {}),
      },
      playerContract: {
        deleteMany: vi.fn(async (args: unknown) => {
          deletedContractWhere = (args as { where: unknown }).where
          return { count: 1 }
        }),
      },
    }
  }

  const prisma = {
    league: { findUnique: vi.fn(async () => ({ settings: {} })) },
    draftSession: {
      // leagueId reads are findFirst now (DraftSession.leagueId is not unique); answer them from findUnique
      findFirst(...a: unknown[]) { return (this as any).findUnique(...a) },
      findUnique: vi.fn(async () => ({
        ...store.session,
        // Return picks sorted desc (highest overall first), take 1 — mirrors the real query.
        picks: [...store.picks].sort((a, b) => b.overall - a.overall).slice(0, 1),
      })),
    },
    $transaction: vi.fn(async (fn: (tx: ReturnType<typeof buildTx>) => Promise<unknown>) => {
      capturedUpdateData = null
      deletedPickId = null
      return fn(buildTx())
    }),
  }

  function reset() {
    store.session.status = 'in_progress'
    store.session.timerSeconds = 90
    store.session.timerEndAt = new Date(Date.now() + 5_000)
    store.session.pausedRemainingSeconds = null
    store.session.overnightFrozenPickSeconds = null
    store.session.version = 3
    store.picks = [
      {
        id: 'pick-1',
        sessionId: 'session-1',
        overall: 1,
        round: 1,
        slot: 1,
        rosterId: 'roster-a',
        playerName: 'Patrick Mahomes',
        position: 'QB',
        team: 'KC',
        source: 'user',
      },
    ]
    capturedUpdateData = null
    deletedPickId = null
    deletedContractWhere = null
  }

  return {
    store,
    prisma,
    reset,
    getCapture: () => ({ capturedUpdateData, deletedPickId, deletedContractWhere }),
  }
})

// Keep the real pick/contract deletion in the transaction while isolating unrelated ledger reads.
vi.mock('@/lib/salary-cap/SalaryCapLeagueConfig', async original => ({
  ...await original<typeof import('@/lib/salary-cap/SalaryCapLeagueConfig')>(),
  getSalaryCapConfig: async () => ({ configId: 'cap', season: 2032, contractMaxYears: 4 }),
}))
vi.mock('@/lib/salary-cap/CapCalculationService', async original => ({
  ...await original<typeof import('@/lib/salary-cap/CapCalculationService')>(),
  refreshContractLedgers: vi.fn(async () => {}),
}))
vi.mock('@/lib/prisma', () => ({ prisma: ctx.prisma }))

// ---------------------------------------------------------------------------
// Import under test (after mocks are registered)
// ---------------------------------------------------------------------------

const { undoLastPick } = await import('@/lib/live-draft-engine/DraftSessionService')

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('undoLastPick', () => {
  beforeEach(() => {
    ctx.reset()
    vi.clearAllMocks()
  })

  it('returns false when no picks exist', async () => {
    ctx.store.picks = []
    expect(await undoLastPick('league-1')).toBe(false)
  })

  it('returns true on success', async () => {
    expect(await undoLastPick('league-1')).toBe(true)
  })

  it('deletes the last pick', async () => {
    await undoLastPick('league-1')
    expect(ctx.getCapture().deletedPickId).toBe('pick-1')
  })

  // A snake salary-cap pick signed a rookie contract; taking the pick back takes the contract back.
  it("takes back the undone pick's rookie contract", async () => {
    await undoLastPick('league-1')
    expect(ctx.getCapture().deletedContractWhere).toEqual({
      leagueId: 'league-1', rosterId: 'roster-a', playerId: 'draft-1', source: { in: ['rookie_draft', 'startup_snake'] }, yearSigned: 2032, status: 'active', contractYear: 1,
      metadata: { path: ['draftPickOverall'], equals: 1 },
    })
  })

  // A completed draft has written its rosters and season; taking its last pick off the board
  // would leave that player on a roster with no pick behind him.
  it('refuses to undo a completed draft', async () => {
    ctx.store.session.status = 'completed'
    expect(await undoLastPick('league-1')).toBe(false)
    expect(ctx.getCapture().deletedPickId).toBeNull()
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled()
  })

  describe('in_progress + timerSeconds set (standard case)', () => {
    it('resets timerEndAt to a full fresh window', async () => {
      const before = Date.now()
      await undoLastPick('league-1')
      const { capturedUpdateData } = ctx.getCapture()
      expect(capturedUpdateData?.timerEndAt).toBeInstanceOf(Date)
      const endMs = (capturedUpdateData!.timerEndAt as Date).getTime()
      // Must be ~90 s from before the call, not ~5 s (the stale leftover)
      expect(endMs).toBeGreaterThanOrEqual(before + 89_000)
      expect(endMs).toBeLessThanOrEqual(before + 91_000)
    })

    it('clears pausedRemainingSeconds so stale leftovers cannot corrupt the restored clock', async () => {
      await undoLastPick('league-1')
      expect(ctx.getCapture().capturedUpdateData?.pausedRemainingSeconds).toBeNull()
    })

    it('clears overnightFrozenPickSeconds', async () => {
      await undoLastPick('league-1')
      expect(ctx.getCapture().capturedUpdateData?.overnightFrozenPickSeconds).toBeNull()
    })
  })

  describe('paused — timer fields must not be overwritten', () => {
    beforeEach(() => {
      ctx.store.session.status = 'paused'
      ctx.store.session.timerEndAt = null
      ctx.store.session.pausedRemainingSeconds = 30
    })

    it('does not set timerEndAt in the update', async () => {
      await undoLastPick('league-1')
      expect(ctx.getCapture().capturedUpdateData).not.toHaveProperty('timerEndAt')
    })

    it('does not overwrite pausedRemainingSeconds (resume must still work)', async () => {
      await undoLastPick('league-1')
      expect(ctx.getCapture().capturedUpdateData).not.toHaveProperty('pausedRemainingSeconds')
    })

    it('still deletes the pick', async () => {
      await undoLastPick('league-1')
      expect(ctx.getCapture().deletedPickId).toBe('pick-1')
    })
  })

  describe('in_progress + untimed (timerSeconds null)', () => {
    beforeEach(() => {
      ctx.store.session.timerSeconds = null
      ctx.store.session.timerEndAt = null
    })

    it('does not set timerEndAt in the update', async () => {
      await undoLastPick('league-1')
      expect(ctx.getCapture().capturedUpdateData).not.toHaveProperty('timerEndAt')
    })

    it('still deletes the pick', async () => {
      await undoLastPick('league-1')
      expect(ctx.getCapture().deletedPickId).toBe('pick-1')
    })
  })
})
