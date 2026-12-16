// @vitest-environment node
/**
 * A CHOPPED TEAM NEVER WINS A WAIVER CLAIM (2026-12-15).
 *
 * The waiver run's only refusal was the specialty `rosterGuard`, looked up by `league.leagueVariant`. League
 * creation leaves that column null on every native Guilly league (`guillotineMode: true`, `leagueType:
 * 'guillotine'`), so the guard never ran: a team that filed a no-drop claim, was chopped, and still had its
 * FAAB was awarded the player over a team still alive.
 *
 * These run the engine's own claim loop (lib/waiver-wire/process-engine.ts) on the fake DB that
 * __tests__/guillotine/chop-auction-waiver-run.test.ts uses. The chopped team bids MORE than the survivor on
 * the same player, so the only thing that can stop it winning is the refusal under test.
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
  createdAt: Date
  roster: { id: string; platformUserId: string; playerData: unknown; faabRemaining: number; waiverPriority: number }
}

const h = vi.hoisted(() => ({
  claims: [] as unknown[],
  rosters: [] as Array<{ id: string; playerData: unknown; waiverPriority: number; faabRemaining: number; redraftRosterId: string | null; platformUserId: string }>,
  league: {} as Record<string, unknown>,
  chopped: [] as string[],
  choppedReadThrows: false,
  choppedRead: vi.fn(),
  configRowSaysGuilly: false,
  configRead: vi.fn(),
  variantGuard: vi.fn(),
  claimUpdate: vi.fn(),
  rosterUpdate: vi.fn(),
  txnCreate: vi.fn(),
  resultCreateMany: vi.fn(),
  runCreate: vi.fn(),
  tx: vi.fn(),
  moves: vi.fn(),
  hook: vi.fn(),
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
    waiverRun: { create: h.runCreate, update: async () => ({}), updateMany: async () => ({ count: 0 }), findFirst: async () => null, findMany: async () => [] },
    waiverTransaction: { create: h.txnCreate, findMany: async () => [] },
    waiverResult: { createMany: h.resultCreateMany },
    redraftSeason: { findFirst: async () => null },
    redraftRosterPlayer: { findFirst: async () => null },
    // The real guard (lib/guillotine/guillotineGuard.ts `getChoppedRosterIds`) reads this table.
    guillotineRosterState: {
      findMany: async (args: { where: { leagueId: string; choppedAt: { not: null } } }) => {
        h.choppedRead(args.where)
        if (h.choppedReadThrows) throw new Error('db down')
        return h.chopped.map((rosterId) => ({ rosterId }))
      },
    },
    $transaction: h.tx,
  },
}))
vi.mock('@/lib/waiver-wire/settings-service', () => ({
  getEffectiveLeagueWaiverSettings: async () => ({ waiverType: 'faab', normalizedWaiverType: 'faab', waiverEngineConfig: {}, allowZeroFaabBid: true }),
}))
vi.mock('@/lib/waiver-wire/waiver-state-service', () => ({
  getLeagueWaiverState: async () => null,
  upsertLeagueWaiverStateAfterRun: async () => {},
  refreshLeagueWaiverNextRunAt: async () => null,
}))
vi.mock('@/lib/waiver-wire/run-hooks', () => ({ onWaiverRunComplete: h.hook }))
vi.mock('@/lib/waiver-wire/season-phase-gate', () => ({ loadWaiverRunPhaseGate: async () => () => null }))
// Only another specialty format has a variant guard here: the Guilly refusal must not depend on this lookup.
vi.mock('@/lib/specialty-league/registry', () => ({
  getSpecialtySpecByVariant: (variant: string | null) => (variant === 'zombie' ? { rosterGuard: h.variantGuard } : null),
}))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', async (orig) => ({
  ...(await orig<typeof import('@/lib/guillotine/GuillotineLeagueConfig')>()),
  isGuillotineLeague: async (leagueId: string) => {
    h.configRead(leagueId)
    return h.configRowSaysGuilly
  },
}))
vi.mock('@/lib/survivor/SurvivorEffectEngine', () => ({ isWaiverFrozenForRoster: async () => false }))
vi.mock('@/lib/league/commissioner-roster-lock', () => ({ isCommissionerRosterLocked: async () => false }))
vi.mock('@/lib/redraft/tradeMoveLock', () => ({ isRedraftLeagueMovesLocked: async () => false }))
vi.mock('@/lib/analytics/recordAnalyticsEvent', () => ({ recordProductEvent: async () => {} }))
vi.mock('@/lib/ai-learning-system/recordEvent', () => ({ recordAfLearningEvent: vi.fn() }))
vi.mock('@/lib/ai-learning-system/resolveLeagueSport', () => ({ resolveLeagueSport: async () => 'NFL' }))
vi.mock('@/lib/league-runtime/redraftRosterMoveSync', () => ({ planRedraftRosterMoveWrites: h.moves }))
vi.mock('@/lib/guillotine/blindWaiverCutoff', () => ({ guillotineClaimsCutoff: async () => null }))
vi.mock('@/lib/guillotine/chopBeforeWaivers', () => ({ guillotineChopPendingForWaivers: async () => ({ hold: false }) }))
vi.mock('@/lib/guillotine/chopAuctionHold', async (orig) => ({
  ...(await orig<typeof import('@/lib/guillotine/chopAuctionHold')>()),
  loadChopAuctionHeldPlayerIds: async () => new Set<string>(),
}))
vi.mock('@/lib/league/faabMirror', () => ({ copyGenericFaabToRedraft: async () => {} }))

import { CHOPPED_TEAM_CLAIM_MESSAGE, processWaiverClaimsForLeague } from '@/lib/waiver-wire/process-engine'

/** A native Guilly league exactly as league creation writes it: the variant column is null. */
const AS_CREATED = {
  id: 'L', platform: 'allfantasy', rosterSize: 20, sport: 'NFL', isDynasty: false,
  leagueType: 'guillotine', leagueVariant: null, guillotineMode: true, settings: {}, timezone: null, waiverHours: 0,
}

const PLAYER = '7001'

function claim(rosterId: string, addPlayerId: string, faabBid: number, waiverPriority: number): Claim {
  return {
    id: `c-${rosterId}-${addPlayerId}`, leagueId: 'L', rosterId, addPlayerId, dropPlayerId: null, faabBid, priorityOrder: 1,
    status: 'pending', metadata: null, createdAt: new Date('2026-12-01T09:00:00Z'),
    roster: { id: rosterId, platformUserId: `u${rosterId}`, playerData: [], faabRemaining: 100, waiverPriority },
  }
}

const claimWrite = (claimId: string) => h.claimUpdate.mock.calls.find((c) => c[0].where.id === claimId)?.[0].data
const outcome = (results: Array<{ rosterId: string; success: boolean; message?: string }>) =>
  Object.fromEntries(results.map((r) => [r.rosterId, r.success ? 'won' : r.message]))

beforeEach(() => {
  vi.clearAllMocks()
  h.league = AS_CREATED
  h.chopped = ['CHOPPED']
  h.choppedReadThrows = false
  h.configRowSaysGuilly = false
  h.variantGuard.mockResolvedValue(true)
  h.claimUpdate.mockReturnValue({})
  h.rosterUpdate.mockReturnValue({})
  h.txnCreate.mockReturnValue({})
  h.runCreate.mockResolvedValue({ id: 'run' })
  h.tx.mockResolvedValue([])
  h.moves.mockResolvedValue([])
  h.hook.mockResolvedValue(undefined)
  h.rosters = ['CHOPPED', 'ALIVE'].map((id, i) => ({ id, playerData: [], waiverPriority: i + 1, faabRemaining: 100, redraftRosterId: `r${id}`, platformUserId: `u${id}` }))
  // Same player. The chopped team filed first, has the better priority and the bigger bid.
  h.claims = [claim('CHOPPED', PLAYER, 60, 1), claim('ALIVE', PLAYER, 10, 2)]
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

describe('waiver run in a native Guilly league created with leagueVariant null', () => {
  it('fails the chopped team\'s claim and awards the player to the team still alive', async () => {
    const results = await processWaiverClaimsForLeague('L')

    expect(outcome(results)).toEqual({ CHOPPED: CHOPPED_TEAM_CLAIM_MESSAGE, ALIVE: 'won' })
    expect(claimWrite(`c-CHOPPED-${PLAYER}`)).toMatchObject({ status: 'failed', resultMessage: CHOPPED_TEAM_CLAIM_MESSAGE })
    // One award transaction, and it is the survivor's.
    expect(h.tx).toHaveBeenCalledTimes(1)
    expect(h.rosterUpdate.mock.calls.map((c) => c[0].where.id)).toEqual(['ALIVE'])
    expect(h.choppedRead).toHaveBeenCalledWith({ leagueId: 'L', choppedAt: { not: null } })
  })

  it('says so in words a manager can read, without the retired "Guillotine" name', () => {
    expect(CHOPPED_TEAM_CLAIM_MESSAGE).toMatch(/chopped/)
    expect(CHOPPED_TEAM_CLAIM_MESSAGE).not.toMatch(/guillotine/i)
  })

  it('CONTROL: with no team chopped the same claims settle on the bids, so the refusal is what decided it', async () => {
    h.chopped = []
    const results = await processWaiverClaimsForLeague('L')
    expect(outcome(results).CHOPPED).toBe('won')
    expect(outcome(results).ALIVE).not.toBe('won')
  })

  it('settles nothing, and reports a skip, when the chopped teams cannot be read', async () => {
    h.choppedReadThrows = true
    const onSkip = vi.fn()
    expect(await processWaiverClaimsForLeague('L', { onSkip })).toEqual([])
    expect(onSkip).toHaveBeenCalledWith('guillotine_state_unreadable')
    expect(h.runCreate).not.toHaveBeenCalled()
    expect(h.claimUpdate).not.toHaveBeenCalled()
    expect(h.tx).not.toHaveBeenCalled()
  })
})

describe('the league is recognised as Guilly however it is marked', () => {
  it.each([
    ['guillotineMode alone', { guillotineMode: true, leagueType: null, leagueVariant: null }],
    ['leagueType alone', { guillotineMode: false, leagueType: 'guillotine', leagueVariant: null }],
    ['leagueVariant alone', { guillotineMode: false, leagueType: null, leagueVariant: 'guillotine' }],
    ['an imported league with only the mode flag', { platform: 'sleeper', guillotineMode: true, leagueType: null, leagueVariant: null }],
  ])('%s', async (_label, marks) => {
    h.league = { ...AS_CREATED, ...marks }
    const results = await processWaiverClaimsForLeague('L')
    expect(outcome(results)).toEqual({ CHOPPED: CHOPPED_TEAM_CLAIM_MESSAGE, ALIVE: 'won' })
  })

  it('a league marked by nothing but its Guilly config row', async () => {
    h.league = { ...AS_CREATED, platform: 'sleeper', guillotineMode: false, leagueType: null, leagueVariant: null }
    h.configRowSaysGuilly = true
    const results = await processWaiverClaimsForLeague('L')
    expect(h.configRead).toHaveBeenCalledWith('L')
    expect(outcome(results)).toEqual({ CHOPPED: CHOPPED_TEAM_CLAIM_MESSAGE, ALIVE: 'won' })
  })

  it('CONTROL: a native league that is no longer Guilly ignores chop rows left over from when it was', async () => {
    h.league = { ...AS_CREATED, guillotineMode: false, leagueType: 'redraft', leagueVariant: null }
    h.configRowSaysGuilly = true
    const results = await processWaiverClaimsForLeague('L')
    expect(outcome(results).CHOPPED).toBe('won')
    expect(h.choppedRead).not.toHaveBeenCalled()
    expect(h.configRead).not.toHaveBeenCalled()
  })

  it('CONTROL: a league with no Guilly mark and no config row reads no chop rows', async () => {
    h.league = { ...AS_CREATED, platform: 'sleeper', guillotineMode: false, leagueType: null, leagueVariant: null }
    const results = await processWaiverClaimsForLeague('L')
    expect(outcome(results).CHOPPED).toBe('won')
    expect(h.choppedRead).not.toHaveBeenCalled()
  })
})

describe('the variant guard other specialty formats rely on is unchanged', () => {
  it('still refuses a roster its own format says is out, with the message it always had', async () => {
    h.league = { ...AS_CREATED, guillotineMode: false, leagueType: 'zombie', leagueVariant: 'zombie' }
    h.variantGuard.mockImplementation(async (_leagueId: string, rosterId: string) => rosterId !== 'CHOPPED')
    const results = await processWaiverClaimsForLeague('L')
    expect(outcome(results)).toEqual({ CHOPPED: 'Roster cannot make waiver claims (eliminated or inactive).', ALIVE: 'won' })
    expect(h.choppedRead).not.toHaveBeenCalled()
  })
})
