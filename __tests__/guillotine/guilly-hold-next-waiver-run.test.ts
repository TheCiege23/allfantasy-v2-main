// @vitest-environment node
/**
 * THE BIDS ON A CHOPPED ROSTER ARE DUE WHEN THE HOLD ENDS, NOT A WEEK LATER (2026-12-15).
 *
 * NFL, default settings, real dates (all UTC):
 *
 *   Mon 2026-11-30 15:00  a team files a claim                          (the "old claim")
 *   Tue 2026-12-01 10:00  the league's one weekly run; held, the week's chop has not landed
 *   Wed 2026-12-02 10:00  the blind window before Thursday's run opens: claims from here on are held
 *   Thu 2026-12-03 01:00  the chop lands (Wednesday evening in the US)
 *   Thu 2026-12-03 01:03  a team bids on one of the chopped players
 *   Thu 2026-12-03 01:05  first cron tick after the chop: the old claim is due and settles
 *   Thu 2026-12-03 22:00  the hold ends (5 PM ET, before the 8:15 PM kickoff); the bid is due
 *
 * Until 2026-12-16 the sport's run was set to Wednesday 12:00 UTC, BEFORE the chop, so every NFL chop was a "late"
 * one and its bids settled 24 hours on, around Thursday's kickoff (lib/guillotine/sportConfig.ts).
 *
 * The 01:05 run moved `nextRunAt` to the next scheduled run, Tue 2026-12-08 10:00, so the cron read "before
 * nextRunAt" all week — and on that Tuesday the run is held again by the next chop. The bid went out about
 * a week late. The run now leaves `nextRunAt` at the end of the hold.
 *
 * Real here: the waiver engine, the waiver-state service, the blind-hold rules, the wake-up
 * (lib/waiver-wire/guilly-held-claims.ts) and the cron's discovery. The DB is the in-memory fake below.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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

type WaiverState = { leagueId: string; nextRunAt: Date | null; lastRunAt?: Date | null; processingLocked: boolean }

const h = vi.hoisted(() => ({
  claims: [] as Array<{ id: string; createdAt: Date; status: string }>,
  rosters: [] as Array<{ id: string; playerData: unknown; waiverPriority: number; faabRemaining: number; redraftRosterId: string | null; platformUserId: string }>,
  league: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  state: null as null | Record<string, unknown>,
  lastChop: null as null | { choppedAt: Date; choppedInPeriod: number | null },
  lastChopRead: vi.fn(),
  jobs: new Map<string, { status: string }>(),
  jobRead: vi.fn(),
  jobReadThrows: false,
  byeDayKey: null as string | null,
  dropHolds: new Map<string, { playerId: string; droppedAt: Date; until: Date; droppedByRosterId: string }>(),
  claimUpdate: vi.fn(),
  rosterUpdate: vi.fn(),
  txnCreate: vi.fn(),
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
    waiverClaim: {
      findMany: async () => h.claims,
      update: h.claimUpdate,
      groupBy: async () => (h.claims.length ? [{ leagueId: 'L', _count: { _all: h.claims.length } }] : []),
      count: async ({ where }: { where: { createdAt?: { lt: Date } } }) =>
        h.claims.filter((c) => !where.createdAt || c.createdAt < where.createdAt.lt).length,
    },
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
    waiverRun: { create: async () => ({ id: 'run' }), update: async () => ({}), updateMany: async () => ({ count: 0 }), findFirst: async () => null, findMany: async () => [] },
    waiverTransaction: { create: h.txnCreate, findMany: async () => [] },
    waiverResult: { createMany: vi.fn() },
    redraftSeason: { findFirst: async () => null },
    redraftRosterPlayer: { findFirst: async () => null },
    guillotineRosterState: {
      // The latest chop (blindWaiverCutoff.ts) and the chopped teams (guillotineGuard.ts).
      findFirst: async () => {
        h.lastChopRead()
        return h.lastChop
      },
      findMany: async () => (h.lastChop ? [{ rosterId: 'OUT' }] : []),
    },
    // The one row the cron reads and the run writes: LeagueWaiverState.
    leagueWaiverState: {
      findUnique: async () => (h.state ? { ...h.state } : null),
      upsert: async ({ create, update }: { create: Record<string, unknown>; update: Record<string, unknown> }) => {
        h.state = h.state ? { ...h.state, ...update } : { ...create }
        return { ...h.state }
      },
    },
    // The cron's job rows, keyed on the league and the UTC day of nextRunAt.
    automationJob: {
      findUnique: async ({ where }: { where: { idempotencyKey: string } }) => {
        h.jobRead(where.idempotencyKey)
        if (h.jobReadThrows) throw new Error('db down')
        return h.jobs.get(where.idempotencyKey) ?? null
      },
    },
    $transaction: h.tx,
  },
}))
vi.mock('@/lib/waiver-wire/settings-service', () => ({ getEffectiveLeagueWaiverSettings: async () => h.settings }))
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
// The chop has landed in every run below, so the "chop still pending" hold is not what is under test.
vi.mock('@/lib/guillotine/chopBeforeWaivers', () => ({ guillotineChopPendingForWaivers: async () => ({ hold: false }) }))
vi.mock('@/lib/guillotine/chopAuctionHold', async (orig) => ({
  ...(await orig<typeof import('@/lib/guillotine/chopAuctionHold')>()),
  loadChopAuctionHeldPlayerIds: async () => new Set<string>(),
}))
vi.mock('@/lib/guillotine/byeDayLoad', async (orig) => ({
  ...(await orig<typeof import('@/lib/guillotine/byeDayLoad')>()),
  guillotineByeDayKey: async () => h.byeDayKey,
}))
vi.mock('@/lib/league/faabMirror', () => ({ copyGenericFaabToRedraft: async () => {} }))
// A dropped player's waiver hold, only for the one test that sets `h.dropHolds`; every other test has none.
vi.mock('@/lib/waiver-wire/dropped-player-waivers', async (orig) => {
  const real = await orig<typeof import('@/lib/waiver-wire/dropped-player-waivers')>()
  return {
    ...real,
    maxHoldHours: (policy: Parameters<typeof real.maxHoldHours>[0]) => (h.dropHolds.size ? 24 : real.maxHoldHours(policy)),
    loadDroppedPlayerHolds: async () => h.dropHolds,
  }
})

import { processWaiverClaimsForLeague } from '@/lib/waiver-wire/process-engine'
import { buildWaiverProcessIdempotencyKey, discoverDueWaiverLeagues } from '@/lib/automation/jobs/waivers/discoverDueWaiverLeagues'
import { blindWaiverCutoff, blindWaiverReleaseAt, byeDayAwardPending, guillotineClaimsCutoff, guillotineClaimsReleaseAt } from '@/lib/guillotine/blindWaiverCutoff'
import { capNextRunAt, refreshLeagueWaiverNextRunAt } from '@/lib/waiver-wire/waiver-state-service'
import { guillyHoldWakeAt, isWaiverRunDayKeyUsed, startOfNextUtcDay } from '@/lib/waiver-wire/guilly-held-claims'

const at = (iso: string) => new Date(iso)

const OLD_CLAIM_AT = at('2026-11-30T15:00:00Z')
const WEEKLY_RUN = at('2026-12-01T10:00:00Z')
const CHOP_AT = at('2026-12-03T01:00:00Z')
const BID_AT = at('2026-12-03T01:03:00Z')
const FIRST_TICK_AFTER_CHOP = at('2026-12-03T01:05:00Z')
const WINDOW_OPENS = '2026-12-02T10:00:00.000Z'
const HOLD_ENDS = '2026-12-03T22:00:00.000Z'
const FIRST_TICK_AFTER_HOLD = at('2026-12-03T22:05:00Z')
/** Thursday night football, 8:15 PM ET: the awarded players have to be in hand by now. */
const THURSDAY_KICKOFF = at('2026-12-04T01:15:00Z')
const NEXT_WEEKLY_RUN = '2026-12-08T10:00:00.000Z'

/** A native NFL Guilly league as creation writes it, on the sport's default weekly run: Tuesday 10:00 UTC. */
const NFL_GUILLY = {
  id: 'L', platform: 'allfantasy', rosterSize: 20, sport: 'NFL', isDynasty: false, season: 2026,
  leagueType: 'guillotine', leagueVariant: null, guillotineMode: true, settings: {}, timezone: null, waiverHours: 0,
}
const WEEKLY = { waiverType: 'faab', normalizedWaiverType: 'faab', waiverEngineConfig: {}, allowZeroFaabBid: true, processingDayOfWeek: 2, processingTimeUtc: '10:00', processingDays: [2] }
const DAILY_NOON = { ...WEEKLY, processingDayOfWeek: null, processingTimeUtc: '12:00', processingDays: [0, 1, 2, 3, 4, 5, 6] }

function claim(id: string, rosterId: string, addPlayerId: string, faabBid: number, createdAt: Date): Claim {
  return {
    id, leagueId: 'L', rosterId, addPlayerId, dropPlayerId: null, faabBid, priorityOrder: 1, status: 'pending', metadata: null, createdAt,
    roster: { id: rosterId, platformUserId: `u${rosterId}`, playerData: [], faabRemaining: 100, waiverPriority: 1 },
  }
}
const oldClaim = () => claim('old', 'A', 'free-agent', 5, OLD_CLAIM_AT)
const bidOnChoppedPlayer = () => claim('bid', 'B', 'chopped-player', 40, BID_AT)

const nextRunAt = () => (h.state?.nextRunAt instanceof Date ? h.state.nextRunAt.toISOString() : h.state?.nextRunAt ?? null)
const settled = (results: Array<{ claimId: string; success: boolean }>) => results.filter((r) => r.success).map((r) => r.claimId).sort()
const keyFor = (when: Date | string) => buildWaiverProcessIdempotencyKey('L', new Date(when))
/** The cron's run: the job key is the league plus the UTC day of the nextRunAt that made the league due. */
const cronRun = (scheduledFor: Date) => processWaiverClaimsForLeague('L', { runType: 'scheduled', idempotencyKey: keyFor(scheduledFor) })

beforeEach(() => {
  vi.clearAllMocks()
  h.league = NFL_GUILLY
  h.settings = WEEKLY
  h.state = { leagueId: 'L', nextRunAt: WEEKLY_RUN, processingLocked: false } satisfies WaiverState
  h.lastChop = { choppedAt: CHOP_AT, choppedInPeriod: 12 }
  h.jobs.clear()
  h.jobReadThrows = false
  h.byeDayKey = null
  h.dropHolds.clear()
  h.claimUpdate.mockReturnValue({})
  h.rosterUpdate.mockReturnValue({})
  h.txnCreate.mockReturnValue({})
  h.tx.mockResolvedValue([])
  h.moves.mockResolvedValue([])
  h.hook.mockResolvedValue(undefined)
  h.rosters = ['A', 'B', 'OUT'].map((id, i) => ({ id, playerData: [], waiverPriority: i + 1, faabRemaining: 100, redraftRosterId: `r${id}`, platformUserId: `u${id}` }))
  h.claims = [oldClaim(), bidOnChoppedPlayer()]
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => vi.useRealTimers())

describe('the audited NFL timeline', () => {
  it("the timeline is the one described: the chop lands inside the window and its bids are due before Thursday's kickoff", () => {
    const league = { sport: 'NFL', guillotineMode: true, leagueVariant: null }
    // At the first tick after the chop the cutoff is the window's opening: the old claim is due, the bid is held.
    expect(blindWaiverCutoff(league, CHOP_AT, FIRST_TICK_AFTER_CHOP)?.toISOString()).toBe(WINDOW_OPENS)
    expect(OLD_CLAIM_AT < at(WINDOW_OPENS) && BID_AT > CHOP_AT).toBe(true)
    expect(blindWaiverCutoff(league, CHOP_AT, at('2026-12-03T21:59:00Z'))?.toISOString()).toBe(WINDOW_OPENS)
    expect(blindWaiverCutoff(league, CHOP_AT, at(HOLD_ENDS))).toBeNull()
    expect(blindWaiverReleaseAt(league, CHOP_AT, FIRST_TICK_AFTER_CHOP)?.toISOString()).toBe(HOLD_ENDS)
    expect(at(HOLD_ENDS) < THURSDAY_KICKOFF).toBe(true)
  })

  it("a chop later than Thursday's run (a longer stat-correction wait) still gets its 24 hours", () => {
    const league = { sport: 'NFL', guillotineMode: true, leagueVariant: null }
    const late = at('2026-12-04T01:15:00Z') // 72 hours after Monday's kickoff
    expect(blindWaiverCutoff(league, late, at('2026-12-04T12:00:00Z'))?.toISOString()).toBe(late.toISOString())
    expect(blindWaiverReleaseAt(league, late, at('2026-12-04T12:00:00Z'))?.toISOString()).toBe('2026-12-05T01:15:00.000Z')
  })

  it('the run after the chop settles the old claim and leaves the next run at the end of the hold, not next week', async () => {
    vi.useFakeTimers({ now: FIRST_TICK_AFTER_CHOP, toFake: ['Date'] })
    const results = await cronRun(WEEKLY_RUN)

    expect(settled(results)).toEqual(['old'])
    expect(results.map((r) => r.claimId)).toEqual(['old']) // the bid was not touched: it is still pending
    expect(nextRunAt()).toBe(HOLD_ENDS)
    expect(nextRunAt()).not.toBe(NEXT_WEEKLY_RUN)
  })

  it('the cron then finds the bid due at the first tick after the hold ends, under a key no job has used', async () => {
    vi.useFakeTimers({ now: FIRST_TICK_AFTER_CHOP, toFake: ['Date'] })
    await cronRun(WEEKLY_RUN)
    h.jobs.set(keyFor(WEEKLY_RUN), { status: 'completed' }) // what the cron's envelope records for that run
    h.claims = [bidOnChoppedPlayer()]

    // Mid-hold and one tick early: not due.
    expect(await discoverDueWaiverLeagues({ now: at('2026-12-03T12:00:00Z') })).toEqual([])
    expect(await discoverDueWaiverLeagues({ now: at('2026-12-03T21:55:00Z') })).toEqual([])

    const due = await discoverDueWaiverLeagues({ now: FIRST_TICK_AFTER_HOLD })
    expect(due.map((d) => [d.leagueId, d.scheduledFor.toISOString(), d.metadata?.discoveryReason])).toEqual([['L', HOLD_ENDS, 'next_run_at_elapsed']])
    expect(due[0]!.idempotencyKey).toBe(keyFor(HOLD_ENDS))
    expect(h.jobs.has(due[0]!.idempotencyKey)).toBe(false)

    // That run settles the bid, and the league is back on its weekly schedule.
    vi.setSystemTime(FIRST_TICK_AFTER_HOLD)
    const results = await cronRun(due[0]!.scheduledFor)
    expect(settled(results)).toEqual(['bid'])
    expect(nextRunAt()).toBe(NEXT_WEEKLY_RUN)
  })

  it('a bid filed AFTER that run, later in the hold, is due at the end of the hold too', async () => {
    // The usual case: the run is minutes after the chop, and most bids on the chopped players come later.
    h.claims = [oldClaim()]
    vi.useFakeTimers({ now: FIRST_TICK_AFTER_CHOP, toFake: ['Date'] })
    expect(settled(await cronRun(WEEKLY_RUN))).toEqual(['old'])
    expect(nextRunAt()).toBe(HOLD_ENDS)

    h.claims = [claim('late-bid', 'B', 'chopped-player', 40, at('2026-12-03T18:00:00Z'))]
    expect(await discoverDueWaiverLeagues({ now: at('2026-12-03T18:05:00Z') })).toEqual([])
    expect((await discoverDueWaiverLeagues({ now: FIRST_TICK_AFTER_HOLD })).map((d) => d.scheduledFor.toISOString())).toEqual([HOLD_ENDS])
  })
})

/*
 * COLLEGE FOOTBALL, default settings, real 2026 week 8 (all UTC). Added to the hold 2026-12-15 (owner's decision).
 *
 *   Sun 10-25 02:20  the week's last kickoff (Saturday 10:20 PM ET)
 *   Mon 10-26 15:00  a team files a claim                                  (the "old claim")
 *   Tue 10-27 02:20  the chop lands, 48 hours after that kickoff (Monday night ET)
 *   Tue 10-27 10:00  the league's one weekly run: 7 hours and 40 minutes later, overnight in the US
 *   Wed 10-28 12:00  the hold ends: a full day to bid
 *
 * Without the hold, the 10:00 run took whatever was bid overnight and every later bid waited a week.
 */
describe('a college football Guilly league', () => {
  const CFB_CHOP = at('2026-10-27T02:20:00Z')
  const CFB_RUN = at('2026-10-27T10:00:00Z')
  const CFB_TICK = at('2026-10-27T10:05:00Z')
  const CFB_HOLD_ENDS = '2026-10-28T12:00:00.000Z'
  const overnightBid = () => claim('overnight', 'A', 'chopped-player', 10, at('2026-10-27T06:00:00Z'))
  const daytimeBid = () => claim('daytime', 'B', 'chopped-player', 40, at('2026-10-27T20:00:00Z'))

  beforeEach(() => {
    h.league = { ...NFL_GUILLY, sport: 'NCAAF' }
    h.state = { leagueId: 'L', nextRunAt: CFB_RUN, processingLocked: false }
    h.lastChop = { choppedAt: CFB_CHOP, choppedInPeriod: 8 }
    h.claims = [claim('old', 'A', 'free-agent', 5, at('2026-10-26T15:00:00Z')), overnightBid()]
  })

  it('the overnight run settles only the claim from before the chop, and the next run is the end of the hold', async () => {
    vi.useFakeTimers({ now: CFB_TICK, toFake: ['Date'] })
    const results = await cronRun(CFB_RUN)
    expect(results.map((r) => r.claimId)).toEqual(['old'])
    expect(nextRunAt()).toBe(CFB_HOLD_ENDS)
  })

  it('both bids settle together when the hold ends, and the higher one wins the player', async () => {
    vi.useFakeTimers({ now: CFB_TICK, toFake: ['Date'] })
    await cronRun(CFB_RUN)
    h.jobs.set(keyFor(CFB_RUN), { status: 'completed' })
    h.claims = [overnightBid(), daytimeBid()]

    expect(await discoverDueWaiverLeagues({ now: at('2026-10-28T11:55:00Z') })).toEqual([])
    const due = await discoverDueWaiverLeagues({ now: at('2026-10-28T12:05:00Z') })
    expect(due.map((d) => d.scheduledFor.toISOString())).toEqual([CFB_HOLD_ENDS])

    vi.setSystemTime(at('2026-10-28T12:05:00Z'))
    expect(settled(await cronRun(due[0]!.scheduledFor))).toEqual(['daytime'])
    expect(nextRunAt()).toBe('2026-11-03T10:00:00.000Z') // back on the weekly schedule
  })

  it('a chop that lands after the Wednesday run (a Monday game) still gets its 24 hours', () => {
    const league = { sport: 'NCAAF', guillotineMode: true, leagueVariant: null }
    const late = at('2026-11-25T23:30:00Z') // 48 hours after a Monday 6:30 PM ET kickoff
    expect(blindWaiverCutoff(league, late, at('2026-11-26T12:00:00Z'))?.toISOString()).toBe(late.toISOString())
    expect(blindWaiverReleaseAt(league, late, at('2026-11-26T12:00:00Z'))?.toISOString()).toBe('2026-11-26T23:30:00.000Z')
  })
})

describe('the run that could award nothing (its only due claim waits on a dropped player\'s hold)', () => {
  const dropHoldOnTheOldClaim = () =>
    h.dropHolds.set('free-agent', { playerId: 'free-agent', droppedAt: at('2026-12-02T20:00:00Z'), until: at('2026-12-03T20:00:00Z'), droppedByRosterId: 'Z' })

  it('still comes back when the Guilly hold ends, not next week', async () => {
    dropHoldOnTheOldClaim()
    const onSkip = vi.fn()
    vi.useFakeTimers({ now: FIRST_TICK_AFTER_CHOP, toFake: ['Date'] })
    const results = await processWaiverClaimsForLeague('L', { runType: 'scheduled', idempotencyKey: keyFor(WEEKLY_RUN), onSkip })

    expect(results).toEqual([])
    expect(onSkip).toHaveBeenCalledWith('claims_not_due')
    expect(nextRunAt()).toBe(HOLD_ENDS)
  })

  it('CONTROL: the same run in a league that is not Guilly moves to the next weekly run', async () => {
    h.league = { ...NFL_GUILLY, leagueType: 'redraft', guillotineMode: false }
    h.claims = [oldClaim()]
    dropHoldOnTheOldClaim()
    const onSkip = vi.fn()
    vi.useFakeTimers({ now: FIRST_TICK_AFTER_CHOP, toFake: ['Date'] })
    await processWaiverClaimsForLeague('L', { runType: 'scheduled', idempotencyKey: keyFor(WEEKLY_RUN), onSkip })

    expect(onSkip).toHaveBeenCalledWith('claims_not_due')
    expect(nextRunAt()).toBe(NEXT_WEEKLY_RUN)
    expect(h.jobRead).not.toHaveBeenCalled()
  })
})

// The last two sports to get blind bids (2026-12-27); before that they went to the next weekly run.
it.each(['NCAAB', 'SOCCER'])('a %s Guilly league comes back when the hold ends, like every other sport', async (sport) => {
  h.league = { ...NFL_GUILLY, sport }
  vi.useFakeTimers({ now: FIRST_TICK_AFTER_CHOP, toFake: ['Date'] })
  await cronRun(WEEKLY_RUN)
  const release = blindWaiverReleaseAt({ sport, guillotineMode: true, leagueVariant: null }, CHOP_AT, FIRST_TICK_AFTER_CHOP)
  expect(release).not.toBeNull()
  expect(nextRunAt()).toBe(release!.toISOString())
  expect(release! < new Date(NEXT_WEEKLY_RUN)).toBe(true)
})

describe('CONTROL: leagues with no Guilly hold keep exactly the schedule they had', () => {
  it('a league that is not Guilly: the same run moves nextRunAt to the next weekly run and reads nothing new', async () => {
    h.league = { ...NFL_GUILLY, leagueType: 'redraft', guillotineMode: false }
    vi.useFakeTimers({ now: FIRST_TICK_AFTER_CHOP, toFake: ['Date'] })
    const results = await cronRun(WEEKLY_RUN)

    expect(results.map((r) => r.claimId).sort()).toEqual(['bid', 'old']) // nothing is held
    expect(nextRunAt()).toBe(NEXT_WEEKLY_RUN)
    expect(h.lastChopRead).not.toHaveBeenCalled()
    expect(h.jobRead).not.toHaveBeenCalled()
  })

  it('an NFL Guilly league outside every hold: nextRunAt is the next weekly run', async () => {
    h.lastChop = null
    vi.useFakeTimers({ now: at('2026-12-05T15:00:00Z'), toFake: ['Date'] }) // Saturday: no window, no chop hold
    await cronRun(WEEKLY_RUN)
    expect(nextRunAt()).toBe(NEXT_WEEKLY_RUN)
    expect(h.jobRead).not.toHaveBeenCalled()
  })

  it('a commissioner\'s manual run is never held, settles everything, and keeps the schedule', async () => {
    vi.useFakeTimers({ now: FIRST_TICK_AFTER_CHOP, toFake: ['Date'] })
    const results = await processWaiverClaimsForLeague('L', { runType: 'manual' })
    expect(results.map((r) => r.claimId).sort()).toEqual(['bid', 'old'])
    expect(nextRunAt()).toBe(NEXT_WEEKLY_RUN)
  })

  it('capNextRunAt without a hold returns the scheduled run untouched', () => {
    const scheduled = at(NEXT_WEEKLY_RUN)
    expect(capNextRunAt(scheduled, null)).toBe(scheduled)
    expect(capNextRunAt(scheduled, undefined)).toBe(scheduled)
    expect(capNextRunAt(null, at(HOLD_ENDS))).toBeNull() // a league with no schedule has no clock to bring forward
    expect(capNextRunAt(scheduled, at('2026-12-09T00:00:00Z'))).toBe(scheduled) // a hold ending after the run changes nothing
    expect(capNextRunAt(scheduled, at(HOLD_ENDS))?.toISOString()).toBe(HOLD_ENDS)
    // A run earlier on the day the hold ends would spend that day before the bids are due: it moves to the end.
    expect(capNextRunAt(at('2026-12-03T12:00:00Z'), at(HOLD_ENDS))?.toISOString()).toBe(HOLD_ENDS)
    expect(capNextRunAt(at('2026-12-02T12:00:00Z'), at(HOLD_ENDS))?.toISOString()).toBe('2026-12-02T12:00:00.000Z')
  })
})

describe('the run key is one per UTC day: the wake-up never lands on a spent key', () => {
  const args = (over: Partial<Parameters<typeof guillyHoldWakeAt>[0]> = {}) => ({
    leagueId: 'L',
    league: { sport: 'NFL', guillotineMode: true, leagueVariant: null },
    cutoff: CHOP_AT,
    heldAsOf: FIRST_TICK_AFTER_CHOP,
    nextScheduledRunAfter: () => at(NEXT_WEEKLY_RUN),
    ...over,
  })

  it('wakes at the release when that day\'s key is free', async () => {
    expect((await guillyHoldWakeAt(args()))?.toISOString()).toBe(HOLD_ENDS)
    expect(h.jobRead).toHaveBeenCalledWith(keyFor(HOLD_ENDS))
  })

  it('no hold in force: no wake-up, and nothing is read', async () => {
    expect(await guillyHoldWakeAt(args({ cutoff: null }))).toBeNull()
    expect(h.lastChopRead).not.toHaveBeenCalled()
    expect(h.jobRead).not.toHaveBeenCalled()
  })

  it('a finished job already holds the release day\'s key: wait for the first instant of the next UTC day', async () => {
    h.jobs.set(keyFor(HOLD_ENDS), { status: 'completed' })
    expect((await guillyHoldWakeAt(args()))?.toISOString()).toBe('2026-12-04T00:00:00.000Z')
    expect(startOfNextUtcDay(at(HOLD_ENDS)).toISOString()).toBe('2026-12-04T00:00:00.000Z')
  })

  it('this run is about to finish the job that holds the release day\'s key: same wait', async () => {
    const own = { key: keyFor(HOLD_ENDS), completes: true }
    expect((await guillyHoldWakeAt(args({ own })))?.toISOString()).toBe('2026-12-04T00:00:00.000Z')
    // A skipped run's job runs again under the same key, so the key is still usable.
    expect((await guillyHoldWakeAt(args({ own: { ...own, completes: false } })))?.toISOString()).toBe(HOLD_ENDS)
  })

  it('a key is free only with no job or a skipped one; an unreadable job table counts as used', async () => {
    const day = at(HOLD_ENDS)
    expect(await isWaiverRunDayKeyUsed('L', day)).toBe(false)
    h.jobs.set(keyFor(day), { status: 'skipped' })
    expect(await isWaiverRunDayKeyUsed('L', day)).toBe(false)
    for (const status of ['completed', 'failed', 'running', 'pending']) {
      h.jobs.set(keyFor(day), { status })
      expect(await isWaiverRunDayKeyUsed('L', day)).toBe(true)
    }
    h.jobs.clear()
    h.jobReadThrows = true
    expect(await isWaiverRunDayKeyUsed('L', day)).toBe(true)
  })

  it('the league has a scheduled run later the same UTC day: no wake-up, that run settles the claims', async () => {
    // A wake-up run at 22:00 would spend the day's key and the 23:00 run after it would be refused for good.
    expect(await guillyHoldWakeAt(args({ nextScheduledRunAfter: () => at('2026-12-03T23:00:00Z') }))).toBeNull()
  })

  it("in the engine: on a daily run, that day's run moves to the end of the hold, so the bid settles before kickoff", async () => {
    h.settings = DAILY_NOON
    h.state = { leagueId: 'L', nextRunAt: at('2026-12-02T12:00:00Z'), processingLocked: false }
    vi.useFakeTimers({ now: FIRST_TICK_AFTER_CHOP, toFake: ['Date'] })
    expect(settled(await cronRun(at('2026-12-02T12:00:00Z')))).toEqual(['old'])
    // Thursday 12:00 would find the bid held and spend Thursday's only key: the bid then waited for Friday.
    expect(nextRunAt()).toBe(HOLD_ENDS)

    h.claims = [bidOnChoppedPlayer()]
    vi.setSystemTime(FIRST_TICK_AFTER_HOLD)
    expect(settled(await cronRun(at(HOLD_ENDS)))).toEqual(['bid'])
    expect(FIRST_TICK_AFTER_HOLD < THURSDAY_KICKOFF).toBe(true)
    expect(nextRunAt()).toBe('2026-12-04T12:00:00.000Z') // back on the daily schedule
  })

  it("in the engine: a hold that ends hours before that day's own run leaves the daily schedule alone", async () => {
    h.settings = DAILY_NOON
    h.state = { leagueId: 'L', nextRunAt: at('2026-12-03T12:00:00Z'), processingLocked: false }
    h.lastChop = { choppedAt: at('2026-12-04T01:00:00Z'), choppedInPeriod: 12 } // a late chop: held to Saturday 01:00
    vi.useFakeTimers({ now: at('2026-12-04T01:05:00Z'), toFake: ['Date'] })
    h.claims = [oldClaim()]
    expect(settled(await cronRun(at('2026-12-03T12:00:00Z')))).toEqual(['old'])
    // Saturday 12:00 settles the bid; a wake-up at 01:00 would spend Saturday's key eleven hours earlier.
    expect(nextRunAt()).toBe('2026-12-04T12:00:00.000Z')
  })
})

describe('holds the wake-up is not for', () => {
  it('🛑 a bye-day hold releases at the award time the Chop page shows, not the evening before', async () => {
    h.league = { ...NFL_GUILLY, sport: 'NBA', settings: { guillotine_bye_day: { enabled: true, fromWeek: 1 } } }
    h.byeDayKey = '2026-12-03'
    const league = { sport: 'NBA', guillotineMode: true, leagueVariant: null }
    // CONTROL: the bye-day hold is in force (claims since the chop wait)...
    expect((await guillotineClaimsCutoff('L', FIRST_TICK_AFTER_CHOP, league))?.toISOString()).toBe(CHOP_AT.toISOString())
    // ...until 12:00 UTC on the day after the bye day, and the cron runs nothing for the league before that.
    expect((await guillotineClaimsReleaseAt('L', FIRST_TICK_AFTER_CHOP, league))?.toISOString()).toBe('2026-12-04T12:00:00.000Z')
    expect(await byeDayAwardPending('L', at('2026-12-04T00:05:00Z'), league)).toBe(true)
    expect(await byeDayAwardPending('L', at('2026-12-04T11:55:00Z'), league)).toBe(true)
    expect(await byeDayAwardPending('L', at('2026-12-04T12:00:00Z'), league)).toBe(false)
    expect(await guillotineClaimsCutoff('L', at('2026-12-04T12:00:00Z'), league)).toBeNull()
    // The bye-day hold is a rule of its own, for every sport that has bye days.
    expect(await byeDayAwardPending('L', at('2026-12-04T00:05:00Z'), { ...league, sport: 'NCAAB' })).toBe(true)
  })

  it('[control] no bye day: nothing is pending an award', async () => {
    expect(await byeDayAwardPending('L', FIRST_TICK_AFTER_CHOP, { sport: 'NFL', guillotineMode: true, leagueVariant: null })).toBe(false)
  })

  it('an early chop and the calendar window release at the sport\'s own run', () => {
    const league = { sport: 'NFL', guillotineMode: true, leagueVariant: null }
    // The window before Thursday 22:00 UTC opened Wednesday 10:00; no chop yet this week.
    expect(blindWaiverReleaseAt(league, null, at('2026-12-09T12:00:00Z'))?.toISOString()).toBe('2026-12-10T22:00:00.000Z')
    // A chop on Tuesday, more than 72 hours after last Thursday's run, is an early chop: held to Thursday 22:00.
    expect(blindWaiverReleaseAt(league, at('2026-12-08T13:00:00Z'), at('2026-12-08T13:05:00Z'))?.toISOString()).toBe('2026-12-10T22:00:00.000Z')
    // Nothing held: nothing to release.
    expect(blindWaiverReleaseAt(league, null, at('2026-12-05T15:00:00Z'))).toBeNull()
    expect(blindWaiverReleaseAt({ sport: 'NCAAB', guillotineMode: false, leagueVariant: 'redraft' }, CHOP_AT, FIRST_TICK_AFTER_CHOP)).toBeNull()
  })
})

describe('refreshLeagueWaiverNextRunAt (the run that could award nothing) takes the same cap', () => {
  it('brings the refreshed run forward to the end of the hold, and leaves it alone without one', async () => {
    const now = FIRST_TICK_AFTER_CHOP
    expect((await refreshLeagueWaiverNextRunAt('L', now, null, { markRan: true }))?.toISOString()).toBe(NEXT_WEEKLY_RUN)
    expect((await refreshLeagueWaiverNextRunAt('L', now, null, { markRan: true, notAfter: at(HOLD_ENDS) }))?.toISOString()).toBe(HOLD_ENDS)
    expect(nextRunAt()).toBe(HOLD_ENDS)
  })
})
