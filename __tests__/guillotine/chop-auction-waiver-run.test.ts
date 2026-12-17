// @vitest-environment node
/**
 * The waiver run and the chop-night auction (lib/guillotine/chopAuctionHold.ts) can never both award a player: a claim
 * on a player the auction holds FAILS with the auction's reason, other claims settle as usual, and an unreadable hold
 * settles nothing (every claim stays pending). A league that is not Guilly never reads the hold. The process engine
 * and its fake DB are the ones __tests__/waiver-wire/waiver-run-redraft-holder.test.ts uses.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Claim = {
  id: string
  leagueId: string
  rosterId: string
  addPlayerId: string
  dropPlayerId: string | null
  faabBid: number
  priorityOrder: number
  status: string
  metadata: unknown
  roster: { id: string; platformUserId: string; playerData: unknown; faabRemaining: number; waiverPriority: number }
}

type RedraftRow = { rosterId: string; seasonId: string; playerId: string; ownerId: string; droppedAt: Date | null }

const h = vi.hoisted(() => ({
  claims: [] as unknown[],
  rosters: [] as Array<{ id: string; playerData: unknown; waiverPriority: number; faabRemaining: number; redraftRosterId: string | null; platformUserId: string }>,
  league: {} as Record<string, unknown>,
  seasons: [] as Array<{ id: string; createdAt: number }>,
  redraftRows: [] as RedraftRow[],
  redraftReadThrows: false,
  claimUpdate: vi.fn(),
  rosterUpdate: vi.fn(),
  txnCreate: vi.fn(),
  resultCreateMany: vi.fn(),
  tx: vi.fn(),
  moves: vi.fn(),
  hook: vi.fn(),
  holderRead: vi.fn(),
  held: new Set<string>(),
  holdThrows: false,
  holdCalls: 0,
}))

vi.mock('@/lib/automation/locks', () => ({
  acquireAutomationLock: async () => ({ ok: true, backend: 'postgres' }),
  releaseAutomationLock: async () => {},
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: async () => h.league },
    waiverClaim: { findMany: async () => h.claims, update: h.claimUpdate },
    roster: {
      findMany: async () => h.rosters,
      update: h.rosterUpdate,
      findUnique: async () => null,
      findFirst: async ({ where }: { where: { id: string } }) => {
        const r = h.rosters.find((x) => x.id === where.id)
        return r ? { id: r.id, redraftRosterId: r.redraftRosterId, platformUserId: r.platformUserId } : null
      },
    },
    leagueTeam: { findMany: async () => [] },
    waiverRun: { create: async () => ({ id: 'run' }), update: async () => ({}) },
    waiverTransaction: { create: h.txnCreate, findMany: async () => [] },
    waiverResult: { createMany: h.resultCreateMany },
    // The run reads the chopped teams of a Guilly league before it opens (2026-12-15); none here.
    guillotineRosterState: { findMany: async () => [] },
    redraftSeason: {
      findFirst: async () => {
        const newest = [...h.seasons].sort((a, b) => b.createdAt - a.createdAt)[0]
        return newest ? { id: newest.id } : null
      },
    },
    redraftRosterPlayer: {
      findFirst: async ({ where }: { where: { playerId: string; droppedAt: null; roster: { seasonId: string; leagueId: string } } }) => {
        h.holderRead(where)
        if (h.redraftReadThrows) throw new Error('db down')
        const row = h.redraftRows.find(
          (r) => r.playerId === where.playerId && r.droppedAt === null && r.seasonId === where.roster.seasonId,
        )
        return row ? { rosterId: row.rosterId, roster: { ownerId: row.ownerId } } : null
      },
    },
    $transaction: h.tx,
  },
}))
vi.mock('@/lib/waiver-wire/settings-service', () => ({
  getEffectiveLeagueWaiverSettings: async () => ({ waiverType: 'faab', normalizedWaiverType: 'faab', waiverEngineConfig: {}, allowZeroFaabBid: true }),
}))
vi.mock('@/lib/waiver-wire/waiver-state-service', () => ({ getLeagueWaiverState: async () => null, upsertLeagueWaiverStateAfterRun: async () => {} }))
vi.mock('@/lib/waiver-wire/run-hooks', () => ({ onWaiverRunComplete: h.hook }))
vi.mock('@/lib/waiver-wire/season-phase-gate', () => ({ loadWaiverRunPhaseGate: async () => () => null }))
vi.mock('@/lib/specialty-league/registry', () => ({ getSpecialtySpecByVariant: () => null }))
vi.mock('@/lib/survivor/SurvivorEffectEngine', () => ({ isWaiverFrozenForRoster: async () => false }))
vi.mock('@/lib/league/commissioner-roster-lock', () => ({ isCommissionerRosterLocked: async () => false }))
vi.mock('@/lib/redraft/tradeMoveLock', () => ({ isRedraftLeagueMovesLocked: async () => false }))
vi.mock('@/lib/analytics/recordAnalyticsEvent', () => ({ recordProductEvent: async () => {} }))
vi.mock('@/lib/ai-learning-system/recordEvent', () => ({ recordAfLearningEvent: vi.fn() }))
vi.mock('@/lib/ai-learning-system/resolveLeagueSport', () => ({ resolveLeagueSport: async () => 'NFL' }))
vi.mock('@/lib/league-runtime/redraftRosterMoveSync', () => ({ planRedraftRosterMoveWrites: h.moves }))
vi.mock('@/lib/guillotine/blindWaiverCutoff', () => ({ guillotineClaimsCutoff: async () => null }))
vi.mock('@/lib/guillotine/chopBeforeWaivers', () => ({ guillotineChopPendingForWaivers: async () => ({ hold: false }) }))
vi.mock('@/lib/league/faabMirror', () => ({ copyGenericFaabToRedraft: async () => {} }))

vi.mock('@/lib/guillotine/chopAuctionHold', async (orig) => ({
  ...(await orig<typeof import('@/lib/guillotine/chopAuctionHold')>()),
  loadChopAuctionHeldPlayerIds: async () => {
    h.holdCalls += 1
    if (h.holdThrows) throw new Error('db down')
    return h.held
  },
}))

import { processWaiverClaimsForLeague } from '@/lib/waiver-wire/process-engine'
import { CHOP_AUCTION_WAIVER_MESSAGE } from '@/lib/guillotine/chopAuctionHold'

const GUILLY = { id: 'L', platform: 'allfantasy', rosterSize: 20, sport: 'NFL', isDynasty: false, leagueType: 'redraft', guillotineMode: true, settings: {}, timezone: null, waiverHours: 0 }

function claim(rosterId: string, addPlayerId: string, faabBid: number, waiverPriority = 1): Claim {
  return {
    id: `c-${rosterId}-${addPlayerId}`, leagueId: 'L', rosterId, addPlayerId, dropPlayerId: null, faabBid, priorityOrder: 1,
    status: 'pending', metadata: null,
    roster: { id: rosterId, platformUserId: `u${rosterId}`, playerData: [], faabRemaining: 100, waiverPriority },
  }
}

const run = () => processWaiverClaimsForLeague('L', { runType: 'manual' })
const claimWrite = (claimId: string) => h.claimUpdate.mock.calls.find((c) => c[0].where.id === claimId)?.[0].data

beforeEach(() => {
  vi.clearAllMocks()
  h.league = GUILLY
  h.seasons = [{ id: 'S1', createdAt: 1 }]
  h.redraftRows = []
  h.held = new Set()
  h.holdThrows = false
  h.holdCalls = 0
  h.claimUpdate.mockReturnValue({})
  h.rosterUpdate.mockReturnValue({})
  h.txnCreate.mockReturnValue({})
  h.tx.mockResolvedValue([])
  h.moves.mockResolvedValue([])
  h.hook.mockResolvedValue(undefined)
  h.rosters = ['A', 'B'].map((id, i) => ({ id, playerData: [], waiverPriority: i + 1, faabRemaining: 100, redraftRosterId: `r${id}`, platformUserId: `u${id}` }))
})

describe('waiver run vs the chop-night auction', () => {
  it('fails a claim on a player in the auction, with the reason, and still settles the others', async () => {
    h.held = new Set(['7001'])
    h.claims = [claim('A', '7001', 40, 1), claim('B', '7002', 5, 2)]
    const results = await run()
    expect(results.map((r) => [r.addPlayerId, r.success])).toEqual([['7001', false], ['7002', true]])
    expect(results[0]!.message).toBe(CHOP_AUCTION_WAIVER_MESSAGE)
    expect(claimWrite('c-A-7001')).toMatchObject({ status: 'failed', resultMessage: CHOP_AUCTION_WAIVER_MESSAGE })
    expect(h.tx).toHaveBeenCalledTimes(1)
  })

  it('settles nothing when the hold cannot be read; every claim stays pending', async () => {
    h.holdThrows = true
    h.claims = [claim('A', '7001', 40)]
    expect(await run()).toEqual([])
    expect(h.claimUpdate).not.toHaveBeenCalled()
    expect(h.tx).not.toHaveBeenCalled()
  })

  it('a league that is not Guilly never reads the hold', async () => {
    h.league = { ...GUILLY, guillotineMode: false }
    h.held = new Set(['7001'])
    h.claims = [claim('A', '7001', 40)]
    const [r] = await run()
    expect(r).toMatchObject({ success: true })
    expect(h.holdCalls).toBe(0)
  })
})
