// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/leagues/[leagueId]/trades/offer-review/route'

const mock = vi.hoisted(() => ({
  teams: vi.fn(), prepare: vi.fn(), grade: vi.fn(), salary: vi.fn(), basis: vi.fn(), prices: vi.fn(), period: vi.fn(),
  session: vi.fn(), access: vi.fn(), limit: vi.fn(), conflicts: vi.fn(),
}))
vi.mock('next-auth', () => ({ getServerSession: mock.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: { leagueTeam: { findMany: mock.teams } } }))
vi.mock('@/lib/league/league-access', () => ({ assertLeagueMember: mock.access }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: mock.limit }))
vi.mock('@/lib/league-trade-engine/tradeService', () => ({ prepareTradeOffer: mock.prepare }))
vi.mock('@/lib/decision-os/trade/leagueTradeGrader', () => ({
  createLeagueTradeGrader: async () => ({}),
  loadNativePlayerNames: async () => (id: string) => 'Player ' + id,
  gradeDeal: mock.grade,
}))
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
  proposer: { id: 'a', platformUserId: 'first', playerData: { players: ['a1', 'a2'] } },
  receiver: { id: 'b', platformUserId: 'second', playerData: { players: ['b1', 'b2'] } },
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
  mock.teams.mockResolvedValue([])
  mock.prepare.mockResolvedValue(prepared())
  mock.conflicts.mockReturnValue([])
  mock.period.mockResolvedValue({ week: 9, inSeason: true })
  mock.basis.mockResolvedValue({ week: { season: '2026', week: 9 } })
  mock.prices.mockResolvedValue(new Map(Object.entries({ a1: 20, a2: 19, b1: 10, b2: 5 })
    .map(([playerId, projectedPoints]) => [playerId, { playerId, projectedPoints, position: 'QB' }])))
  mock.grade.mockResolvedValue({ graded: true, giveValue: 10, getValue: 15, letter: 'A', sideAdvantage: 'you', percentDiff: 40, lines: [] })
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
    const pick = { ...assets[0], itemType: 'future_pick', metadata: { pickTerms: { kind: 'protected', top: 3, ifProtected: 'stays' } } }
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

describe('guidance on both sides of a proposal', () => {
  it('uses a single unambiguous record and reserves rebuild advice for dynasty leagues', async () => {
    const first = { platformUserId: 'first', wins: 8, losses: 2, ties: 0 }
    const second = { claimedByUserId: 'second', wins: 1, losses: 8, ties: 1 }
    mock.teams.mockResolvedValue([first, second])
    const p = prepared()
    mock.prepare.mockResolvedValueOnce({ ...p, league: { ...p.league, isDynasty: true } })
    expect((await read()).teams.map((t: any) => t.focus.focus)).toEqual(['contend', 'rebuild'])
    expect((await read()).teams[1].focus.focus).toBe('current')
    mock.teams.mockResolvedValue([first, first, { ...second, losses: 0 }])
    expect((await read()).teams.map((t: any) => t.focus)).toEqual([null, null])
  })

  const future = { ...assets[0], itemType: 'future_pick', itemReference: 'fdp:2027:2:original' }
  it('compares three prices for a future pick, leaving the actual offer unchanged', async () => {
    mock.prepare.mockResolvedValue({ ...prepared(), offerAssets: [future, assets[1]] })
    mock.grade.mockImplementation(async (_, input) => {
      const tier = input.give.assets[0].tier
      const value = tier === 'early' ? 90 : tier === 'late' ? 40 : 70
      return { graded: true, giveValue: value, getValue: 100, percentDiff: 30, sideAdvantage: 'you',
        lines: [{ side: 'give', assetKind: 'pick', leagueValue: value }] }
    })
    const result = await read({ ...offer, assets: [future, assets[1]] })
    expect(result.guidance).toMatchObject({ status: 'picks', counter: null, picks: [
      { year: 2027, round: 2, sent: true, value: 70, range: { early: 90, mid: 70, late: 40 } },
    ] })
    expect(result.values.give).toBe(70)
    expect(mock.grade).toHaveBeenCalledTimes(4)
  })

  it('keeps the exact board slot and never simulates its tier', async () => {
    const pick = { ...future, itemReference: 'rdp:d:2:original', itemType: 'rookie_pick' }
    mock.prepare.mockResolvedValue({ ...prepared(), offerAssets: [pick, assets[1]],
      redraftPicks: { picks: [{ pickId: pick.itemReference, round: 2, season: 2026, overall: 14 }] } })
    const result = await read({ ...offer, assets: [pick, assets[1]] })
    expect(result.guidance.picks[0]).toMatchObject({ year: 2026, overall: 14, range: null })
    expect(mock.grade).toHaveBeenCalledTimes(1)
  })

  it('carries existing protections forward, even without new offer terms', async () => {
    const p = prepared()
    p.league.settings = { pick_terms: { [future.itemReference]: {
      tradeId: 'private-trade', terms: { kind: 'protected', top: 4, ifProtected: 'rolls_over' },
    } } }
    mock.prepare.mockResolvedValue({ ...p, offerAssets: [future, assets[1]] })
    const result = await read({ ...offer, assets: [future, assets[1]] })
    expect(result.guidance).toMatchObject({ status: 'terms', counter: null, picks: [
      { value: null, range: null, terms: { kind: 'protected', top: 4, action: 'rolls_over' } },
    ] })
    expect(JSON.stringify(result)).not.toContain('private-trade')
    expect(mock.grade).not.toHaveBeenCalled()
  })

  function setupSwap() {
    const p = prepared()
    p.league.rosterSize = 2
    mock.prepare.mockImplementation(async input => ({ ...p, offerAssets: input.assets }))
    // Each side has a backup. Replacing a1 with a2 gives the other team a new starter.
    mock.grade.mockResolvedValueOnce({ graded: true, sideAdvantage: 'you', giveValue: 60, getValue: 100, percentDiff: 50, lines: [] })
      .mockResolvedValue({ graded: true, sideAdvantage: 'even', giveValue: 98, getValue: 100, percentDiff: 2, lines: [] })
    mock.prices.mockResolvedValue(new Map(Object.entries({ a1: 20, a2: 19, b1: 10, b2: 10 })
      .map(([playerId, projectedPoints]) => [playerId, { playerId, projectedPoints, position: 'QB' }])))
    return p
  }

  it('rechecks a balanced swap with the original counter link and shows both gains without sending', async () => {
    setupSwap()
    const result = await read({ ...offer, parentTradeId: 'parent' })
    expect(result.guidance.counter).toEqual({ from: 0, remove: 'Player a1', add: 'Player a2',
      edit: { from: 0, addId: 'a2', removeId: 'a1' },
      give: 98, get: 100, gains: [0, 9] })
    expect(mock.prepare).toHaveBeenLastCalledWith(expect.objectContaining({ parentTradeId: 'parent',
      assets: [{ ...assets[0], itemReference: 'a2' }, assets[1]] }), 'send')
    expect(mock.salary).toHaveBeenCalledTimes(2)
  })

  it.each(['protection', 'cap', 'hold', 'changed', 'deadline', 'unknown'])('suppresses the alternative after a %s refusal', async reason => {
    const p = setupSwap()
    mock.prepare.mockResolvedValueOnce(p).mockImplementationOnce(async input => {
      if (reason === 'protection') throw new Error('protected')
      return { ...p, offerAssets: input.assets, held: reason === 'hold', deadline: { passed: reason === 'deadline' },
        receiver: reason === 'changed' ? { ...p.receiver, playerData: [] } : p.receiver }
    })
    if (reason === 'cap') mock.salary.mockResolvedValueOnce(null).mockResolvedValueOnce([
      { rosterId: 'a', violation: null }, { rosterId: 'b', violation: 'ceiling', violationYear: 2028 },
    ])
    if (reason === 'unknown') mock.salary.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('unavailable'))
    expect((await read()).guidance.counter).toBeNull()
    expect(mock.prepare).toHaveBeenCalledTimes(2)
  })

  it('does not call a smaller value gap fair if one lineup loses points', async () => {
    setupSwap()
    mock.prices.mockResolvedValue(new Map(Object.entries({ a1: 20, a2: 19, b1: 10, b2: 5 })
      .map(([playerId, projectedPoints]) => [playerId, { playerId, projectedPoints, position: 'QB' }])))
    // Sending a2 keeps a1 starting, so make the other roster lose its best QB in the replacement.
    mock.prices.mockResolvedValueOnce(new Map(Object.entries({ a1: 20, a2: 5, b1: 10, b2: 4 })
      .map(([playerId, projectedPoints]) => [playerId, { playerId, projectedPoints, position: 'QB' }])))
    expect((await read()).guidance.counter).toBeNull()
    expect(mock.prepare).toHaveBeenCalledTimes(1)
  })
})
