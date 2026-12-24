/**
 * The league half of the counter plan: which assets a team can really still move in THIS league, and that the trades
 * offered with other teams never include the team that made the offer, a used pick, or a deal somebody would lose.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { findPicks, injuries, gradeDeal, createGrader } = vi.hoisted(() => ({
  findPicks: vi.fn(), injuries: vi.fn(), gradeDeal: vi.fn(), createGrader: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: { futureDraftPick: { findMany: findPicks } } }))
vi.mock('@/lib/injuries/currentInjuryDesignations', () => ({ resolveCurrentInjuryDesignations: injuries }))
vi.mock('@/lib/decision-os/trade/leagueTradeGrader', () => ({ createLeagueTradeGrader: createGrader, gradeDeal }))
vi.mock('@/lib/waiver-wire/transaction-eligibility', () => ({ assertWaiverClaimEligibility: vi.fn() }))

import { loadCounterPlan } from '@/lib/decision-os/trade/loadCounterPlan'
import { loadTradeOptions } from '@/lib/decision-os/trade/loadTradeOptions'
import { firstTradablePickSeason } from '@/lib/decision-os/trade/tradablePicks'
import { tradeAdviceSchema } from '@/lib/decision-os/trade/tradeAdvice'
import { gradeTrade } from '@/lib/decision-os/trade/tradeGrade'
import type { TradeAssetInput } from '@/lib/trade-value-console/types'

const VALUE: Record<string, number> = { Mine: 1000, Theirs: 700, Helper: 300, Hurt: 310, Extra: 310 }
const valueOf = (asset: TradeAssetInput) => asset.kind === 'player' ? VALUE[asset.name!] ?? 0 : asset.kind === 'faab' ? asset.amount * 4 : asset.round === 2 ? 305 : 900
const sum = (assets: TradeAssetInput[]) => assets.reduce((total, asset) => total + valueOf(asset), 0)

type Side = { assets: TradeAssetInput[] }
const graded = (give: TradeAssetInput[], get: TradeAssetInput[]) => {
  const view = gradeTrade({ giveValue: sum(give), getValue: sum(get), giveMarket: sum(give), getMarket: sum(get), unpriced: 0, giveCount: give.length, getCount: get.length,
    basis: 'League test', scoringApplied: false, needApplied: false, needGap: null, lines: [], moves: [] })
  return { ...view, lines: [...give.map((asset) => ({ side: 'give', leagueValue: valueOf(asset) })), ...get.map((asset) => ({ side: 'get', leagueValue: valueOf(asset) }))] }
}

const pickRow = (round: number, originalRosterId = 'R-them', season = 2027) =>
  ({ id: `row-${season}-${round}-${originalRosterId}`, currentOwnerId: 'R-them', originalRosterId, pickSeason: season, round })

beforeEach(() => {
  vi.clearAllMocks()
  findPicks.mockResolvedValue([])
  injuries.mockResolvedValue(new Map())
  createGrader.mockResolvedValue({ leagueId: 'L' })
  gradeDeal.mockImplementation(async (_grader: unknown, deal: { give: Side; get: Side }) => graded(deal.give.assets, deal.get.assets))
})

const league = { id: 'L', sport: 'NFL', platform: 'sleeper', season: 2026, status: 'in_season', waiverType: 'rolling' }
const base = {
  league, userId: 'me', partner: 'Night Shift', partnerRosterId: 'R-them', partnerAliases: ['R-them', '7'],
  give: [{ kind: 'player' as const, name: 'Mine', rosterPlayerId: 'm1' }], get: [{ kind: 'player' as const, name: 'Theirs', rosterPlayerId: 't1' }],
  giveIds: ['m1'], getIds: ['t1'],
  mine: [{ id: 'm1', name: 'Mine', position: 'WR' }],
  theirs: [{ id: 't1', name: 'Theirs', position: 'WR' }],
  teamNames: new Map([['R-kings', 'Kings']]), theirFaab: 100, allowed: async (): Promise<{ drops: number } | false> => ({ drops: 0 }),
}

describe('picks that can still be traded', () => {
  it('counts only later seasons once the league has drafted, whatever the saved status of an old pick', () => {
    for (const status of ['in_season', 'post_season', 'complete', 'offseason', null]) expect(firstTradablePickSeason({ season: 2026, status })).toBe(2027)
    for (const status of ['pre_draft', 'drafting', 'setup']) expect(firstTradablePickSeason({ season: 2026, status })).toBe(2026)
  })

  it('asks only for picks the other team owns, and says when one started with somebody else', async () => {
    findPicks.mockResolvedValue([pickRow(2, 'R-kings')])
    const plan = await loadCounterPlan(base)
    expect(findPicks.mock.calls[0]![0].where).toMatchObject({ leagueId: 'L', currentOwnerId: { in: ['R-them', '7'] }, status: 'active', pickSeason: { gte: 2027 } })
    expect(plan.counters).toHaveLength(1)
    expect(plan.counters[0]).toMatchObject({ move: 'ask_pick', added: '2027 round 2 pick (from Kings)' })
    expect(plan.counters[0]!.get.at(-1)).toEqual({ kind: 'pick', id: 'row-2027-2-R-kings', name: '2027 round 2 pick (from Kings)', season: 2027, round: 2, originalRosterId: 'R-kings' })
  })

  it('leaves a round alone when the offer already has a pick from it and does not say whose', async () => {
    // Short by 305 after their 2nd is counted, so their other 2nd is exactly what would even it out.
    findPicks.mockResolvedValue([pickRow(2)])
    const asked = async (originalRosterId?: string) => (await loadCounterPlan({ ...base, giveIds: ['m1', 'x1'],
      give: [...base.give, { kind: 'player', name: 'Extra', rosterPlayerId: 'x1' }],
      get: [...base.get, { kind: 'pick', year: 2027, round: 2, ...(originalRosterId ? { originalRosterId } : {}) }] })).counters.map((counter) => counter.move)
    expect(await asked('R-kings')).toContain('ask_pick')
    expect(await asked()).not.toContain('ask_pick')
  })
})

describe('FAAB', () => {
  it('is never asked for in a league that does not use it, even though every league row carries a $100 budget', async () => {
    expect(await loadCounterPlan(base)).toMatchObject({ counters: [], note: { kind: 'nothing' } })
    const faab = await loadCounterPlan({ ...base, league: { ...league, waiverType: 'faab' } })
    expect(faab.counters).toEqual([expect.objectContaining({ move: 'ask_faab', added: '$75 FAAB' })])
    expect(faab.counters[0]!.get.at(-1)).toEqual({ kind: 'faab', name: '$75 FAAB', amount: 75 })
  })

  it('is never asked for on a platform where managers cannot send it', async () => {
    expect((await loadCounterPlan({ ...base, league: { ...league, waiverType: 'faab', platform: 'espn' } })).counters).toEqual([])
  })
})

describe('players', () => {
  const theirs = [...base.theirs, { id: 'h1', name: 'Helper', position: 'RB' }, { id: 'h2', name: 'Hurt', position: 'RB' }]

  it('skips a player who is ruled out, and grades each counter for both teams on this league’s chart', async () => {
    injuries.mockResolvedValue(new Map([['h2', { status: 'Out' }]]))
    const plan = await loadCounterPlan({ ...base, theirs })
    expect(plan.counters.map((counter) => counter.added)).toEqual(['Helper'])
    expect(createGrader).toHaveBeenCalledWith({ leagueId: 'L', userId: 'me' })
    const whole = gradeDeal.mock.calls.filter(([, deal]) => deal.viewerSide)
    expect(whole.length).toBeGreaterThan(1)
    expect(whole.every(([, deal]) => deal.partner === 'R-them')).toBe(true)
  })

  it('hands the rule check the roster ids that would move, and drops what it refuses', async () => {
    const allowed = vi.fn(async (_deal: { sends: string[]; receives: string[] }): Promise<{ drops: number } | false> => false)
    const plan = await loadCounterPlan({ ...base, theirs, allowed })
    expect(allowed).toHaveBeenCalledWith(expect.objectContaining({ sends: ['m1'], receives: ['t1', 'h1'] }))
    expect(plan).toMatchObject({ counters: [], note: { kind: 'rules' } })
  })

  it('says the league’s values could not be read instead of finding nothing', async () => {
    createGrader.mockResolvedValue(null)
    expect((await loadCounterPlan({ ...base, theirs })).note).toMatchObject({ kind: 'ungraded' })
  })

  it('fits the saved advice shape, with the drop it needs', async () => {
    expect((await loadCounterPlan({ ...base, theirs })).counters[0]).not.toHaveProperty('drops')
    const plan = await loadCounterPlan({ ...base, theirs, allowed: async () => ({ drops: 1 }) })
    expect(plan.counters[0]).toMatchObject({ drops: 1 })
    const parsed = tradeAdviceSchema.safeParse({ action: 'counter', headline: 'Counter the offer', reasons: [], leagueValuePct: -30, you: null, partner: null, counterPlan: plan })
    expect(parsed.success && parsed.data.counterPlan).toEqual(plan)
  })
})

describe('trades with other teams', () => {
  const player = (id: string, position: string, projectedPoints: number, young = false) => ({ id, playerId: id, name: id, position, projectedPoints, young })
  const options = {
    leagueId: 'L', platform: 'sleeper', sport: 'NFL', season: 2026, status: 'in_season', userId: 'me', goal: 'win-now' as const, unit: 'points', period: 'Week 16',
    slots: ['C', 'D'], eligibility: { C: ['C'], D: ['D'] }, focusPositions: [], offeredGiveIds: new Set<string>(),
    mine: { id: 'R-me', name: 'Me', players: [player('weak C', 'C', 5), player('defender', 'D', 10), player('reserve D', 'D', 9)] },
    allMyPlayers: [], nativeInjuries: [], injuryOnly: false, offerLineup: null, offerGrade: { graded: false as const, reason: 'x', basis: null },
    teams: ['R-them', 'R-kings'].map((id) => ({ id, name: id, players: [player(`${id} C`, 'C', 12), player(`${id} C2`, 'C', 11), player(`${id} D`, 'D', 4)] })),
  }
  const letters = (letter: string, partnerLetter: string) => gradeDeal.mockImplementation(async () =>
    ({ graded: true, letter, partnerLetter, percentDiff: 2, giveValue: 100, getValue: 102, lines: [], leagueType: null }))

  it('never lists the team that made the offer', async () => {
    letters('B', 'C')
    const all = await loadTradeOptions(options)
    expect(all.alternatives.map((option) => option.teamId).sort()).toEqual(['R-kings', 'R-them'])
    const answered = await loadTradeOptions({ ...options, opponentId: 'R-them' })
    expect(answered.alternatives.map((option) => option.teamId)).toEqual(['R-kings'])
    expect(answered.alternatives[0]).toMatchObject({ letter: 'B', partnerLetter: 'C' })
    expect(gradeDeal.mock.calls.at(-1)![1]).toMatchObject({ viewerSide: true, partner: 'R-kings' })
  })

  it('drops a trade that is a D or worse for either team', async () => {
    letters('B', 'D')
    expect((await loadTradeOptions(options)).alternatives).toEqual([])
    letters('D', 'B')
    expect((await loadTradeOptions(options)).alternatives).toEqual([])
  })

  it('blames the salary cap only when the cap is what stopped a trade, and never says an unchecked cap is clear', async () => {
    const clear = 'Both teams clear the salary cap and floor through the scheduled contract years.'
    const unchecked = 'This league’s player contracts are not saved here, so the salary cap was not checked.'
    const run = (cap: boolean | 'unchecked') => loadTradeOptions({ ...options, opponentId: 'R-them', checkCap: async () => cap })
    letters('B', 'C')
    expect((await run(true)).alternatives[0]!.reasons).toContain(clear)
    const open = (await run('unchecked')).alternatives[0]!.reasons
    expect(open).toContain(unchecked)
    expect(open).not.toContain(clear)
    expect(await run(false)).toMatchObject({ alternatives: [], note: 'No priceable trade in this search cleared both teams’ cap rules.' })
    letters('B', 'D')
    expect((await run(true)).note).toBe('No one-for-one upgrade cleared the lineup and value checks in this search.')
  })

  it('looks only at drafts still ahead when it offers a pick to a rebuilding team', async () => {
    letters('C', 'C')
    findPicks.mockResolvedValue([{ ...pickRow(1, 'R-kings'), currentOwnerId: 'R-kings' }])
    const rebuild = await loadTradeOptions({ ...options, goal: 'rebuild', opponentId: 'R-them' })
    expect(findPicks.mock.calls[0]![0].where.pickSeason).toEqual({ gte: 2027 })
    expect(rebuild.alternatives).toEqual([expect.objectContaining({ teamId: 'R-kings', pick: { year: 2027, round: 1 } })])
  })
})
