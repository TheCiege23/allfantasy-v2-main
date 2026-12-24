import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * A Pirate League renews as the format it is.
 *
 * It stores its base in `leagueType` (`pirate` = Pirate Redraft, `keeper` = Pirate Keeper, `best_ball` = Pirate
 * Best Ball) and `pirate` in `leagueVariant`. The renew screen offered Redraft / Keeper / Dynasty, and the step
 * that applies a switch writes the chosen type into `leagueVariant`:
 *  - Pirate Keeper switched to Redraft lost `pirate`, kept `leagueType: 'keeper'`, and had every roster reset;
 *  - Pirate Redraft switched to Keeper kept `leagueType: 'pirate'` under `leagueVariant: 'keeper'`.
 * Either way the league stopped matching any format the rest of the app knows.
 */

const m = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  leagueFindUnique: vi.fn(),
  leagueUpdate: vi.fn(),
  rosterUpdateMany: vi.fn(),
  renew: vi.fn(),
  nativeRenew: vi.fn(),
  transaction: vi.fn(),
  membership: vi.fn(),
}))

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/commissioner/CommissionerChangeNotifier', () => ({ notifyCommissionerChange: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/commissioner/CommissionerRatingTrigger', () => ({ checkAndTriggerRatingIfOffseason: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueMembership: m.membership }))
vi.mock('@/lib/live-draft-engine/DraftSessionService', () => ({ buildSlotOrderForLeague: vi.fn().mockResolvedValue([]) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    zombieLeague: { findUnique: vi.fn().mockResolvedValue(null) },
    league: { findUnique: m.leagueFindUnique, update: m.leagueUpdate },
    leagueSeason: { upsert: vi.fn().mockResolvedValue({}), findUnique: vi.fn().mockResolvedValue(null) },
    redraftSeason: { findFirst: vi.fn().mockResolvedValue(null) },
    leagueTeam: { updateMany: vi.fn().mockResolvedValue({ count: 0 }), count: vi.fn().mockResolvedValue(0) },
    roster: { updateMany: m.rosterUpdateMany, findMany: vi.fn().mockResolvedValue([]) },
    leagueSettings: { findUnique: vi.fn().mockResolvedValue(null) },
    leagueWaiverSettings: { findUnique: vi.fn().mockResolvedValue(null) },
    findLeagueListing: { upsert: vi.fn(), findFirst: vi.fn().mockResolvedValue(null) },
    legacyTournamentLeague: { findFirst: vi.fn().mockResolvedValue(null) },
    $transaction: m.transaction,
  },
}))
vi.mock('@/lib/redraft/offseason/renewRedraftLeague', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/redraft/offseason/renewRedraftLeague')>()),
  renewRedraftLeague: m.renew,
}))
vi.mock('@/lib/redraft/offseason/renewNativeRedraft', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/redraft/offseason/renewNativeRedraft')>()),
  renewNativeRedraft: m.nativeRenew,
}))
vi.mock('@/lib/league/commissionerAccess', async () => (await import('./helpers/commissionerAccessMock')).accessFromOwner(() => 'commish'))

import { isSamePirateRenewalFormat, pirateRenewalLock } from '@/lib/leagues/renewalPolicy'

const SPORTS = ['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER'] as const

const PIRATE_REDRAFT = { leagueType: 'pirate', leagueVariant: 'pirate' }
const PIRATE_KEEPER = { leagueType: 'keeper', leagueVariant: 'pirate', keeperCount: 3 }
const PIRATE_BEST_BALL = { leagueType: 'best_ball', leagueVariant: 'pirate', bestBallMode: true }

function league(overrides: Record<string, unknown> = {}) {
  return {
    userId: 'commish',
    season: 2026,
    settings: {},
    leagueType: 'redraft',
    leagueVariant: 'redraft',
    bestBallMode: false,
    platform: 'manual',
    isDynasty: false,
    sport: 'NFL',
    name: 'Black Flag',
    scoring: 'points',
    waiverBudget: 100,
    status: 'complete',
    lifecycleState: 'offseason',
    lifecycleMetadata: {},
    leagueSize: 12,
    zombieLeague: null,
    teams: [
      { id: 't1', teamName: 'One', ownerName: 'A', avatarUrl: null, isOrphan: false, isCommissioner: true, wins: 10, losses: 4, pointsFor: 1500, platformUserId: 'u1', currentRank: 1 },
    ],
    ...overrides,
  }
}

async function post(body: unknown) {
  const { POST } = await import('@/app/api/commissioner/leagues/[leagueId]/renew/route')
  const req = new Request('http://localhost/api/commissioner/leagues/L1/renew', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return POST(req as never, { params: Promise.resolve({ leagueId: 'L1' }) })
}
async function get() {
  const { GET } = await import('@/app/api/commissioner/leagues/[leagueId]/renew/route')
  return GET(new Request('http://localhost/api/commissioner/leagues/L1/renew') as never, { params: Promise.resolve({ leagueId: 'L1' }) })
}
/** Every `league.update` this request made that tried to change the league's type columns. */
const typeWrites = () =>
  m.leagueUpdate.mock.calls.map(([arg]) => arg.data as Record<string, unknown>).filter((d) => 'leagueVariant' in d || 'leagueType' in d || 'isDynasty' in d)

beforeEach(() => {
  vi.clearAllMocks()
  m.getServerSession.mockResolvedValue({ user: { id: 'commish' } })
  m.membership.mockResolvedValue({ ok: true })
  m.leagueUpdate.mockResolvedValue({})
  m.rosterUpdateMany.mockResolvedValue({ count: 0 })
  m.transaction.mockImplementation(async (cb: (t: unknown) => unknown) => cb('route-tx'))
  m.nativeRenew.mockResolvedValue({ ok: true, completedSeason: 2026, nextSeason: 2027, seasonId: 's2', draftSessionId: 'd2', draft: null, alreadyRenewed: false })
  m.renew.mockResolvedValue({ ok: true, sessionId: 'draft-2', seasonId: 'season-2', season: 2027, orderMode: 'standings', slotOrder: [], rostersReset: 1, waiverClaimsCancelled: 0, tradesCancelled: 0, managersRemoved: 0 })
})

describe('pirateRenewalLock', () => {
  it('names the format each Pirate League renews as', () => {
    expect(pirateRenewalLock(PIRATE_REDRAFT)).toEqual({ kind: 'redraft_reset', label: 'Pirate Redraft' })
    expect(pirateRenewalLock(PIRATE_KEEPER)).toEqual({ kind: 'keeper_carry', label: 'Pirate Keeper' })
    expect(pirateRenewalLock(PIRATE_BEST_BALL)).toEqual({ kind: 'redraft_reset', label: 'Pirate Best Ball' })
    // The season simulation's shape: `redraft` in the type, `pirate` in the variant.
    expect(pirateRenewalLock({ leagueType: 'redraft', leagueVariant: 'pirate' })).toEqual({ kind: 'redraft_reset', label: 'Pirate Redraft' })
    expect(pirateRenewalLock({ leagueType: 'Keeper', leagueVariant: ' Pirate ' })).toEqual({ kind: 'keeper_carry', label: 'Pirate Keeper' })
  })

  it('leaves every other league alone', () => {
    for (const row of [
      { leagueType: 'redraft', leagueVariant: 'redraft' },
      { leagueType: 'keeper', leagueVariant: 'keeper' },
      { leagueType: 'dynasty', leagueVariant: 'dynasty', isDynasty: true },
      { leagueType: 'best_ball', leagueVariant: 'best_ball', bestBallMode: true },
      { leagueType: null, leagueVariant: null },
    ]) expect(pirateRenewalLock(row)).toBeNull()
  })

  it('does not lock a row that says dynasty into a roster reset', () => {
    expect(pirateRenewalLock({ leagueType: 'pirate', leagueVariant: 'dynasty', isDynasty: true })).toBeNull()
  })

  it('accepts only the format the league already is', () => {
    const redraft = { kind: 'redraft_reset' } as const
    const keeper = { kind: 'keeper_carry' } as const
    for (const same of [undefined, null, '', 'pirate', 'redraft', 'Redraft', 'best_ball']) expect(isSamePirateRenewalFormat(redraft, same)).toBe(true)
    for (const other of ['keeper', 'dynasty', 'devy', 'c2c', 'salary_cap', 'anything']) expect(isSamePirateRenewalFormat(redraft, other)).toBe(false)
    for (const same of [undefined, null, 'pirate', 'keeper', ' KEEPER ']) expect(isSamePirateRenewalFormat(keeper, same)).toBe(true)
    for (const other of ['redraft', 'best_ball', 'dynasty', 'devy']) expect(isSamePirateRenewalFormat(keeper, other)).toBe(false)
  })
})

describe('POST renew: a Pirate League cannot be switched to another format', () => {
  it.each(SPORTS.flatMap((sport) => [[sport, 'redraft'], [sport, 'dynasty']] as const))(
    '%s Pirate Keeper asked to renew as %s is refused before anything is written',
    async (sport, requested) => {
      m.leagueFindUnique.mockResolvedValue(league({ ...PIRATE_KEEPER, sport }))
      const res = await post({ leagueType: requested })
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ error: 'pirate_format_locked', message: expect.stringContaining('Pirate Keeper renews in the same format') })
      expect(m.renew).not.toHaveBeenCalled()
      expect(m.nativeRenew).not.toHaveBeenCalled()
      expect(m.rosterUpdateMany).not.toHaveBeenCalled()
      expect(m.leagueUpdate).not.toHaveBeenCalled()
    },
  )

  it.each(SPORTS.flatMap((sport) => [[sport, 'keeper'], [sport, 'dynasty']] as const))(
    '%s Pirate Redraft asked to renew as %s is refused before anything is written',
    async (sport, requested) => {
      m.leagueFindUnique.mockResolvedValue(league({ ...PIRATE_REDRAFT, sport }))
      const res = await post({ leagueType: requested })
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ error: 'pirate_format_locked', message: expect.stringContaining('Pirate Redraft renews in the same format') })
      expect(m.renew).not.toHaveBeenCalled()
      expect(m.nativeRenew).not.toHaveBeenCalled()
      expect(m.rosterUpdateMany).not.toHaveBeenCalled()
      expect(m.leagueUpdate).not.toHaveBeenCalled()
    },
  )

  it('Pirate Best Ball asked to renew as keeper is refused too', async () => {
    m.leagueFindUnique.mockResolvedValue(league(PIRATE_BEST_BALL))
    const res = await post({ leagueType: 'keeper' })
    expect(res.status).toBe(400)
    expect(m.renew).not.toHaveBeenCalled()
    expect(m.leagueUpdate).not.toHaveBeenCalled()
  })
})

describe('POST renew: a Pirate League renews as the format it is', () => {
  it.each(SPORTS.filter((s) => s !== 'NBA'))('%s Pirate Redraft resets rosters for a new draft and stays a Pirate League', async (sport) => {
    m.leagueFindUnique.mockResolvedValue(league({ ...PIRATE_REDRAFT, sport }))
    const res = await post({ draftOrder: 'standings' })
    expect(res.status).toBe(200)
    expect(m.renew).toHaveBeenCalledWith('L1', 'commish', expect.objectContaining({ draftOrder: 'standings', faabFamily: 'redraft' }))
    expect(typeWrites()).toEqual([])
  })

  it('NBA Pirate Redraft renews through the NBA engine, as a redraft', async () => {
    m.leagueFindUnique.mockResolvedValue(league({ ...PIRATE_REDRAFT, sport: 'NBA' }))
    const res = await post({ expectedSeason: 2026, draftOrder: 'standings' })
    expect(res.status).toBe(200)
    expect(m.nativeRenew).toHaveBeenCalledWith(expect.objectContaining({ leagueId: 'L1', expectedSeason: 2026, faabFamily: 'redraft' }))
    expect(m.renew).not.toHaveBeenCalled()
    expect(typeWrites()).toEqual([])
  })

  it.each(SPORTS)('%s Pirate Keeper keeps every roster and stays a Pirate Keeper league', async (sport) => {
    m.leagueFindUnique.mockResolvedValue(league({ ...PIRATE_KEEPER, sport }))
    const res = await post({})
    expect(res.status).toBe(200)
    // Keeper carry: no roster reset by either engine, and no legacy roster wipe.
    expect(m.renew).not.toHaveBeenCalled()
    expect(m.nativeRenew).not.toHaveBeenCalled()
    expect(m.rosterUpdateMany).not.toHaveBeenCalled()
    expect(typeWrites()).toEqual([])
  })

  it('naming the same format is not a switch', async () => {
    m.leagueFindUnique.mockResolvedValue(league(PIRATE_KEEPER))
    expect((await post({ leagueType: 'keeper' })).status).toBe(200)
    m.leagueFindUnique.mockResolvedValue(league(PIRATE_REDRAFT))
    expect((await post({ leagueType: 'redraft' })).status).toBe(200)
    expect(typeWrites()).toEqual([])
  })

  it('[control] a plain keeper league can still switch to redraft, and that switch is written', async () => {
    m.leagueFindUnique.mockResolvedValue(league({ leagueType: 'keeper', leagueVariant: 'keeper' }))
    const res = await post({ leagueType: 'redraft' })
    expect(res.status).toBe(200)
    expect(typeWrites()).toEqual([{ leagueVariant: 'redraft', isDynasty: false }])
  })
})

describe('GET renew: the screen is told which Pirate format it is', () => {
  it.each([
    ['Pirate Redraft', PIRATE_REDRAFT],
    ['Pirate Keeper', PIRATE_KEEPER],
    ['Pirate Best Ball', PIRATE_BEST_BALL],
  ] as const)('%s', async (label, row) => {
    m.leagueFindUnique.mockResolvedValue(league(row))
    const res = await get()
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ pirateFormatLabel: label })
  })

  it('[control] a redraft league gets none, so its screen still offers the three formats', async () => {
    m.leagueFindUnique.mockResolvedValue(league())
    expect(await (await get()).json()).toMatchObject({ pirateFormatLabel: null, leagueType: 'redraft' })
  })
})
