/**
 * The league half of the counter plan: which assets a team can really still move in THIS league, and that the trades
 * offered with other teams never include the team that made the offer, a used pick, or a deal somebody would lose.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { injuries, gradeDeal, createGrader } = vi.hoisted(() => ({ injuries: vi.fn(), gradeDeal: vi.fn(), createGrader: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/injuries/currentInjuryDesignations', () => ({ resolveCurrentInjuryDesignations: injuries }))
vi.mock('@/lib/decision-os/trade/leagueTradeGrader', () => ({ createLeagueTradeGrader: createGrader, gradeDeal }))
vi.mock('@/lib/waiver-wire/transaction-eligibility', () => ({ assertWaiverClaimEligibility: vi.fn() }))

import { loadCounterPlan } from '@/lib/decision-os/trade/loadCounterPlan'
import { loadTradeOptions } from '@/lib/decision-os/trade/loadTradeOptions'
import type { TradablePick } from '@/lib/decision-os/trade/tradablePicks'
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

const pick = (round: number, rosterId = 'R-them', originalRosterId = rosterId, season = 2027): TradablePick =>
  ({ id: `fdp:${season}:${round}:${originalRosterId}`, rosterId, originalRosterId, season, round, native: false, fromTeam: originalRosterId === rosterId ? null : 'Kings' })

beforeEach(() => {
  vi.clearAllMocks()
  injuries.mockResolvedValue(new Map())
  createGrader.mockResolvedValue({ leagueId: 'L' })
  gradeDeal.mockImplementation(async (_grader: unknown, deal: { give: Side; get: Side }) => graded(deal.give.assets, deal.get.assets))
})

const league = { id: 'L', sport: 'NFL', platform: 'sleeper', season: 2026, status: 'in_season', waiverType: 'rolling' }
const base = {
  league, userId: 'me', partner: 'Night Shift', partnerRosterId: 'R-them', theirPicks: [] as TradablePick[],
  give: [{ kind: 'player' as const, name: 'Mine', rosterPlayerId: 'm1' }], get: [{ kind: 'player' as const, name: 'Theirs', rosterPlayerId: 't1' }],
  giveIds: ['m1'], getIds: ['t1'],
  mine: [{ id: 'm1', name: 'Mine', position: 'WR' }],
  theirs: [{ id: 't1', name: 'Theirs', position: 'WR' }],
  theirFaab: 100, allowed: async (): Promise<{ drops: number } | false> => ({ drops: 0 }),
}

describe('picks', () => {
  it('asks for one the other team holds, and says when it started with somebody else', async () => {
    const plan = await loadCounterPlan({ ...base, theirPicks: [pick(2, 'R-them', 'R-kings')] })
    expect(plan.counters).toHaveLength(1)
    expect(plan.counters[0]).toMatchObject({ move: 'ask_pick', added: '2027 round 2 pick (from Kings)' })
    expect(plan.counters[0]!.get.at(-1)).toEqual({ kind: 'pick', id: 'fdp:2027:2:R-kings', name: '2027 round 2 pick (from Kings)', season: 2027, round: 2, originalRosterId: 'R-kings' })
    expect((await loadCounterPlan({ ...base, theirPicks: [pick(2)] })).counters[0]).toMatchObject({ added: '2027 round 2 pick' })
  })

  it('prices a native pick the way a native offer sends it: on the pro draft', async () => {
    const asked = (native: boolean) => loadCounterPlan({ ...base, theirPicks: [{ ...pick(2), native }] }).then(() =>
      gradeDeal.mock.calls.flatMap(([, deal]) => deal.get.assets).filter((asset: TradeAssetInput) => asset.kind === 'pick').at(-1))
    expect(await asked(true)).toMatchObject({ draftSide: 'canton' })
    expect(await asked(false)).not.toHaveProperty('draftSide')
  })

  it('keeps two of this season’s own picks from one round apart, and never calls their year 0', async () => {
    const own = (slot: string) => ({ kind: 'pick' as const, year: 0, round: 2, redraftPickId: `rdp:s1:2:${slot}` })
    const plan = await loadCounterPlan({ ...base, give: [own('R-me'), own('R-kings')], giveIds: [], get: [{ kind: 'pick', year: 0, round: 2, redraftPickId: 'rdp:s1:2:R-them' }], getIds: [] })
    const kept = plan.counters.find((counter) => counter.move === 'keep')!
    expect(kept.give).toHaveLength(1)
    expect(kept.give[0]).toMatchObject({ kind: 'pick', id: expect.stringMatching(/^rdp:s1:2:R-(me|kings)$/), season: 2026, name: '2026 round 2 pick' })
  })

  it('leaves a round alone when the offer already has a pick from it and does not say whose', async () => {
    // Short by 305 after their 2nd is counted, so their other 2nd is exactly what would even it out.
    const asked = async (originalRosterId?: string) => (await loadCounterPlan({ ...base, theirPicks: [pick(2)], giveIds: ['m1', 'x1'],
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

  it('grades both teams from the named team\'s chair, with no user, when the plan is for somebody else\'s team', async () => {
    const plan = await loadCounterPlan({ ...base, theirs, asTeam: 'R-ghosts' })
    expect(plan.counters.length).toBeGreaterThan(0)
    expect(createGrader).toHaveBeenCalledWith({ leagueId: 'L', userId: null })
    const both = gradeDeal.mock.calls.filter(([, deal]) => deal.partner)
    expect(both.length).toBeGreaterThan(1)
    expect(both.every(([, deal]) => deal.partner === 'R-them' && deal.ownTeam === 'R-ghosts' && deal.viewerSide === false)).toBe(true)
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

/** A deal the reader is still building: it may suit them and be one the other team would be wrong to accept. */
describe('changes to a deal you are building', () => {
  const mine = [...base.mine, { id: 'e1', name: 'Helper', position: 'RB' }]
  const theirs = [...base.theirs, { id: 'h1', name: 'Hurt', position: 'RB' }]
  const build = { ...base, mine, theirs, bothWays: { yourPicks: [] as TradablePick[], yourFaab: 80 } }
  // You send Theirs (700) and get Mine (1000): good for you, 300 short for them.
  const ahead = { ...build, give: [{ kind: 'player' as const, name: 'Theirs', rosterPlayerId: 'm1' }], get: [{ kind: 'player' as const, name: 'Mine', rosterPlayerId: 't1' }] }

  it('says what you could add when the deal suits you and they would be wrong to accept it', async () => {
    const plan = await loadCounterPlan(ahead)
    expect(plan).toMatchObject({ helps: 'them', partner: 'Night Shift' })
    expect(plan.counters.map((counter) => [counter.move, counter.added])).toEqual([['add_player', 'Helper']])
    expect(plan.counters[0]).toMatchObject({ give: [{ name: 'Theirs' }, { name: 'Helper', id: 'e1' }], get: [{ name: 'Mine' }] })
    // Both letters are read from your chair, like every other letter on the screen.
    expect([plan.counters[0]!.letter, plan.counters[0]!.partnerLetter]).toEqual(['C', 'C'])
  })

  it('offers your own picks and FAAB, never theirs', async () => {
    const plan = await loadCounterPlan({ ...ahead, league: { ...league, waiverType: 'faab' }, theirFaab: 0, theirPicks: [pick(2)],
      bothWays: { yourPicks: [pick(2, 'R-me')], yourFaab: 80 } })
    expect(plan.counters.map((counter) => [counter.move, counter.added]).sort()).toEqual([
      ['add_faab', '$75 FAAB'], ['add_pick', '2027 round 2 pick'], ['add_player', 'Helper']])
    expect(plan.counters.find((counter) => counter.move === 'add_pick')!.give.at(-1)).toMatchObject({ kind: 'pick', id: 'fdp:2027:2:R-me' })
    expect(plan.counters.every((counter) => counter.get.length === 1)).toBe(true)
  })

  it('reads each team’s OWN letter: a deal even on league value can still be wrong for their roster', async () => {
    // Level on price. Their roster turns it into a D until they get the extra player.
    gradeDeal.mockImplementation(async (_grader: unknown, deal: { give: Side; get: Side }) => {
      const view = graded(deal.give.assets, deal.get.assets)
      const helped = deal.give.assets.length > 1
      return view.graded ? { ...view, letter: 'B', partnerLetter: helped ? 'C' : 'D', letterBasis: 'your_team', partnerLetterBasis: 'their_team', percentDiff: 12,
        rosterFit: { giveValue: 1, getValue: 1, percentDiff: 12, moves: [] }, partnerFit: { giveValue: 1, getValue: 1, percentDiff: helped ? 0 : -25, moves: [] },
        market: { letter: 'C', partnerLetter: 'C', label: 'Even', percentDiff: 0, giveValue: 1, getValue: 1 } } : view
    })
    const plan = await loadCounterPlan(ahead)
    expect(plan.helps).toBe('them')
    expect(plan.counters[0]).toMatchObject({ added: 'Helper', letter: 'B', partnerLetter: 'C' })
  })

  it('asks the other team for more when it is you who would lose, exactly as for an offer you received', async () => {
    const received = await loadCounterPlan({ ...base, mine, theirs })
    const building = await loadCounterPlan(build)
    expect(received.counters.length).toBeGreaterThan(0)
    expect(building).toEqual({ ...received, helps: 'you' })
  })

  it('says there is nothing to fix when neither team would be wrong to accept, and prices nobody', async () => {
    const plan = await loadCounterPlan({ ...build, give: [{ kind: 'player', name: 'Hurt', rosterPlayerId: 'm1' }], get: [{ kind: 'player', name: 'Extra', rosterPlayerId: 't1' }], mine: [base.mine[0]!], theirs: [base.theirs[0]!] })
    expect(plan).toMatchObject({ helps: 'you', counters: [], note: { kind: 'fair' } })
  })

  it('never sweetens an offer somebody sent YOU', async () => {
    const { bothWays: _, ...received } = ahead
    const plan = await loadCounterPlan(received)
    expect(plan.helps).toBeUndefined()
    expect(plan).toMatchObject({ counters: [], note: { kind: 'works' } })
  })

  it('checks the league’s rules on the deal from your side, and says it is they who may need to drop', async () => {
    const allowed = vi.fn(async (_deal: { sends: string[]; receives: string[]; helped: string }): Promise<{ drops: number } | false> => ({ drops: 1 }))
    const plan = await loadCounterPlan({ ...ahead, allowed })
    expect(allowed).toHaveBeenCalledWith(expect.objectContaining({ sends: ['m1', 'e1'], receives: ['t1'], helped: 'them' }))
    expect(plan.counters[0]).toMatchObject({ drops: 1 })
    allowed.mockResolvedValue(false)
    expect(await loadCounterPlan({ ...ahead, allowed })).toMatchObject({ helps: 'them', counters: [], note: { kind: 'rules' } })
  })

  it('fits the saved advice shape', async () => {
    const plan = await loadCounterPlan(ahead)
    const parsed = tradeAdviceSchema.safeParse({ action: 'accept', headline: 'x', reasons: [], leagueValuePct: 30, you: null, partner: null, counterPlan: plan })
    expect(parsed.success && parsed.data.counterPlan).toEqual(plan)
  })
})

describe('trades with other teams', () => {
  const player = (id: string, position: string, projectedPoints: number, young = false) => ({ id, playerId: id, name: id, position, projectedPoints, young })
  const options = {
    leagueId: 'L', platform: 'sleeper', sport: 'NFL', userId: 'me', goal: 'win-now' as const, unit: 'points', period: 'Week 16',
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

  it('finds a rebuilding team a pick another team holds, never one of its own or the offering team’s', async () => {
    letters('C', 'C')
    const rebuild = await loadTradeOptions({ ...options, goal: 'rebuild', opponentId: 'R-them', picks: [pick(1, 'R-me'), pick(1, 'R-them'), pick(1, 'R-kings')] })
    expect(rebuild.alternatives).toEqual([expect.objectContaining({ teamId: 'R-kings', pick: { year: 2027, round: 1 } })])
    expect((await loadTradeOptions({ ...options, opponentId: 'R-them', picks: [pick(1, 'R-kings')] })).alternatives.every((option) => !option.pick)).toBe(true)
  })
})
