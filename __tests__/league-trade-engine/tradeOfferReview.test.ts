// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/leagues/[leagueId]/trades/offer-review/route'

const mock = vi.hoisted(() => ({
  prepare: vi.fn(), grade: vi.fn(), salary: vi.fn(), basis: vi.fn(), prices: vi.fn(), period: vi.fn(),
  session: vi.fn(), access: vi.fn(), limit: vi.fn(), conflicts: vi.fn(),
}))
vi.mock('next-auth', () => ({ getServerSession: mock.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/league/league-access', () => ({ assertLeagueMember: mock.access }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: mock.limit }))
vi.mock('@/lib/league-trade-engine/tradeService', () => ({ prepareTradeOffer: mock.prepare }))
vi.mock('@/lib/league-trade-engine/serverTradeDecision', () => ({ proposalOneGrade: mock.grade }))
vi.mock('@/lib/core/forecast/scoringDifferences', () => ({ nflScoringDifferences: mock.conflicts }))
vi.mock('@/lib/salary-cap/TradeContractSettlement', () => ({
  previewTradeContracts: mock.salary, SalaryCapSettlementRefused: class extends Error {},
}))
vi.mock('@/lib/trade-deadline/tradeDeadlineWindow', () => ({ resolveServerTradeWeek: mock.period }))
vi.mock('@/lib/decision-os/world/assemble', () => ({ narrowScoringSettings: (s: unknown) => s }))
vi.mock('@/lib/decision-os/trade/leagueWeekPricing', () => ({
  leagueWeekBasis: mock.basis, priceLeagueWeek: mock.prices, isLeagueWeekRefusal: (v: object) => 'refuse' in v,
}))

const assets = [
  { itemType: 'player', itemReference: 'a1', fromRosterId: 'a', toRosterId: 'b' },
  { itemType: 'player', itemReference: 'b1', fromRosterId: 'b', toRosterId: 'a' },
]
const offer = { proposerRosterId: 'a', receiverRosterId: 'b', assets }
const prepared = () => ({
  league: { id: 'L', settings: {}, rosterSize: 3, sport: 'NFL', starters: ['QB'], season: 2026, platform: 'manual' },
  proposer: { id: 'a', playerData: { players: ['a1', 'a2'] } },
  receiver: { id: 'b', playerData: { players: ['b1', 'b2'] } },
  offerAssets: assets, deadline: { passed: false }, held: false,
})
function request(body: unknown = offer) {
  return POST(new Request('https://example.org', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ leagueId: 'L' }) })
}
const read = async (body: unknown = offer) => (await request(body)).json()

beforeEach(() => {
  vi.resetAllMocks()
  mock.session.mockResolvedValue({ user: { id: 'manager' } })
  mock.limit.mockReturnValue({ success: true })
  mock.access.mockResolvedValue({ ok: true })
  mock.prepare.mockResolvedValue(prepared())
  mock.conflicts.mockReturnValue([])
  mock.period.mockResolvedValue({ week: 9, inSeason: true })
  mock.basis.mockResolvedValue({ week: { season: '2026', week: 9 } })
  mock.prices.mockResolvedValue(new Map(Object.entries({ a1: 20, a2: 19, b1: 10, b2: 5 })
    .map(([playerId, projectedPoints]) => [playerId, { playerId, projectedPoints, position: 'QB' }])))
  mock.grade.mockResolvedValue({ graded: true, giveValue: 10, getValue: 15, letter: 'A' })
  mock.salary.mockResolvedValue(null)
})

describe('unsent offer review', () => {
  it('re-optimizes both lineups separately, with one scoring week and no approval or raw inputs', async () => {
    const response = await request()
    expect(response.headers.get('cache-control')).toContain('no-store')
    const data = await response.json()
    expect(data).toMatchObject({ issue: null, values: { give: 10, get: 15 },
      lineups: { week: 9, season: '2026', points: [
        { before: 20, after: 19, delta: -1 }, { before: 10, after: 20, delta: 10 },
      ] },
    })
    expect(mock.prepare).toHaveBeenCalledWith({ ...offer, proposedByUserId: 'manager', leagueId: 'L' }, 'review')
    expect(mock.prices).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(data)).not.toMatch(/playerData|manager|letter|veto|rosterId/)
  })

  it('reports required drops on the receiving team and keeps a future salary violation visible', async () => {
    const p = prepared()
    p.league.rosterSize = 2
    p.offerAssets = [assets[0]]
    mock.prepare.mockResolvedValue(p)
    mock.salary.mockResolvedValue([{ rosterId: 'b', year: 2026, spaceBefore: 40, spaceAfter: 10,
      violation: 'ceiling', violationYear: 2027, privateField: 'secret' }])
    const result = await read({ ...offer, assets: p.offerAssets })
    expect(result).toMatchObject({ lineups: { reason: 'drops' }, teams: [
      { size: { before: 2, after: 1, drops: 0 } },
      { size: { before: 2, after: 3, drops: 1 }, cap: { violationYear: 2027, violation: 'ceiling' } },
    ] })
    expect(JSON.stringify(result)).not.toContain('secret')
    expect(mock.prices).not.toHaveBeenCalled()
  })

  it('does not turn incomplete coverage or a failed salary read into a zero or a pass', async () => {
    mock.prices.mockResolvedValue(new Map())
    mock.grade.mockResolvedValue({ graded: false })
    mock.salary.mockRejectedValue(new Error('db details'))
    expect(await read()).toMatchObject({ lineups: { reason: 'missing' }, values: null, capIssue: 'unavailable' })
  })

  it('withholds projections on mismatched periods, scoring conflicts, reserves and unknown slots', async () => {
    mock.period.mockResolvedValueOnce({ week: 8, inSeason: true })
    expect((await read()).lineups).toEqual({ reason: 'week' })
    mock.conflicts.mockReturnValueOnce(['pass_td'])
    expect((await read()).lineups).toEqual({ reason: 'conflict' })
    const p = prepared()
    mock.prepare.mockResolvedValueOnce({ ...p, receiver: { ...p.receiver, playerData: { ...p.receiver.playerData, reserve: ['b1'] } } })
    expect((await read()).lineups).toEqual({ reason: 'reserve' })
    p.league.starters = ['UNKNOWN']
    mock.prepare.mockResolvedValueOnce(p)
    expect((await read()).lineups).toEqual({ reason: 'slots' })
  })

  it('keeps conditional pick terms out of unconditional valuations and shows a commissioner hold', async () => {
    const pick = { ...assets[0], itemType: 'future_pick', metadata: { pickTerms: { type: 'protected' } } }
    mock.prepare.mockResolvedValue({ ...prepared(), offerAssets: [pick], held: true })
    expect(await read({ ...offer, assets: [pick] })).toMatchObject({ held: true, terms: true, values: null, lineups: { reason: 'noPlayers' } })
    expect(mock.grade).not.toHaveBeenCalled()
  })

  it('rejects unauthenticated, rate-limited and nonmember requests before review', async () => {
    mock.session.mockResolvedValueOnce(null)
    expect((await request()).status).toBe(401)
    mock.limit.mockReturnValueOnce({ success: false })
    expect((await request()).status).toBe(429)
    mock.access.mockResolvedValueOnce({ ok: false, status: 403 })
    expect((await request()).status).toBe(403)
    expect(mock.prepare).not.toHaveBeenCalled()
  })

  it('rejects manager, value, drop and third-team injection', async () => {
    for (const body of [
      { ...offer, proposedByUserId: 'other' }, { ...offer, proposerDrops: ['a2'] }, { ...offer, receiverRosterId: 'a' },
      { ...offer, assets: [{ ...assets[0], toRosterId: 'c' }] }, { ...offer, assets: [{ ...assets[0], value: 100 }] },
    ]) expect((await request(body)).status).toBe(400)
    expect(mock.prepare).not.toHaveBeenCalled()
  })

  it.each([['PLAYER_NOT_OWNED', 'assets'], ['PICK_TERMS_INVALID', 'protection'], ['TRADE_DEADLINE', 'deadline'],
    ['INSUFFICIENT_FAAB', 'budget'], ['TRADES_DISABLED', 'eligibility']])('sanitizes %s before returning it', async (code, issue) => {
    mock.prepare.mockRejectedValue(Object.assign(new Error('private roster identifier'), { code }))
    expect(await read()).toEqual({ issue })
    expect(mock.salary).not.toHaveBeenCalled()
  })
})
