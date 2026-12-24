import { describe, expect, it, vi } from 'vitest'
import {
  acceptableCounter, alreadyAhead, counterDropText, counterNoteText, counterSentence, draftCounters, offerNeedsCounter, pickCounters, threeIdeas,
  type CounterAsset, type CounterMove, type PlannedCounter,
} from '@/lib/decision-os/trade/counterPlan'
import { buildCounterPlan, type UnpricedCounterAsset } from '@/lib/decision-os/trade/buildCounterPlan'
import { gradeTrade, withYourTeamLetter, type TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import type { TradeAssetInput } from '@/lib/trade-value-console/types'

const player = (name: string, value: number, projectedPoints?: number): CounterAsset =>
  ({ key: `player:${name}`, kind: 'player', name, position: 'WR', input: { kind: 'player', name, rosterPlayerId: name }, value, projectedPoints })
const pick = (year: number, round: number, value: number): CounterAsset =>
  ({ key: `pick:${year}:${round}:1`, kind: 'pick', name: `${year} round ${round} pick`, position: null, input: { kind: 'pick', year, round, originalRosterId: '1' }, value })
const faab = (amount: number, value: number): CounterAsset =>
  ({ key: 'faab', kind: 'faab', name: `$${amount} FAAB`, position: null, input: { kind: 'faab', amount }, value })

const moves = (drafts: Array<{ move: CounterMove }>) => [...new Set(drafts.map((draft) => draft.move))]

describe('which counters are worth trying', () => {
  // You send 1,000 and get 700: 300 short.
  const offer = { give: [player('Mine', 1000)], get: [player('Theirs', 700)] }

  it('asks for the player whose value is nearest what the offer is short by', () => {
    const drafts = draftCounters({ ...offer, mine: [], theirs: [player('Far', 100), player('Near', 310), player('Big', 900), player('Close', 260)] })
    const asks = drafts.filter((draft) => draft.move === 'ask_player')
    expect(asks.map((draft) => draft.added?.name)).toEqual(['Near', 'Close'])
    expect(asks[0]!.get.map((asset) => asset.name)).toEqual(['Theirs', 'Near'])
    expect(asks[0]!.give).toBe(offer.give)
  })

  it('asks for a pick or FAAB, never more FAAB than they have left', () => {
    const drafts = draftCounters({ ...offer, mine: [], theirs: [], theirPicks: [pick(2027, 2, 320), pick(2027, 1, 2000)], theirFaab: { valuePerDollar: 5, available: 100 } })
    expect(drafts.find((draft) => draft.move === 'ask_pick')?.added?.name).toBe('2027 round 2 pick')
    expect(drafts.find((draft) => draft.move === 'ask_faab')?.added).toMatchObject({ name: '$60 FAAB', input: { kind: 'faab', amount: 60 } })
    const poor = draftCounters({ ...offer, mine: [], theirs: [], theirFaab: { valuePerDollar: 5, available: 40 } })
    expect(poor.find((draft) => draft.move === 'ask_faab')?.added?.name).toBe('$40 FAAB')
    expect(draftCounters({ ...offer, mine: [], theirs: [], theirFaab: { valuePerDollar: 5, available: 10 } })).toEqual([])
  })

  it('looks for more when the team wants a margin, and calls an even deal short of it', () => {
    // Wants 10% more than the 1,000 it sends: 400 short instead of 300.
    const drafts = draftCounters({ ...offer, margin: 0.1, mine: [], theirs: [player('Even', 300), player('Close', 390), player('Margin', 410)] })
    // 390 is nearer than 410 was to an even deal, and still leaves it short of what it wants.
    expect(drafts.filter((draft) => draft.move === 'ask_player').map((draft) => draft.added?.name)).toEqual(['Margin'])
    // An even deal is short of the margin by 100, so it asks for something small instead of only offering a swap.
    const small = draftCounters({ give: [player('Mine', 1000)], get: [player('Same', 1000)], margin: 0.1, mine: [], theirs: [player('Bench', 120), player('Star', 600)] })
    expect(small.map((draft) => [draft.move, draft.added?.name])).toEqual([['ask_player', 'Bench']])
    const even = [player('Same', 1000)]
    expect(alreadyAhead([player('Mine', 1000)], even)).toBe(false)
    expect(alreadyAhead([player('Mine', 1000)], [player('More', 1100)])).toBe(true)
    expect(alreadyAhead([player('Mine', 1000)], [player('More', 1100)], 0.15)).toBe(false)
  })

  it('raises the FAAB already in the offer instead of listing it twice', () => {
    const drafts = draftCounters({ give: [player('Mine', 1000)], get: [player('Theirs', 650), faab(10, 50)], mine: [], theirs: [], theirFaab: { valuePerDollar: 5, available: 100 } })
    const ask = drafts.find((draft) => draft.move === 'ask_faab')!
    expect(ask.get.filter((asset) => asset.kind === 'faab')).toEqual([expect.objectContaining({ name: '$70 FAAB', input: { kind: 'faab', amount: 70 } })])
    expect(ask.added?.name).toBe('$60 FAAB')
  })

  it('holds back one of yours only when you are sending more than one', () => {
    const two = draftCounters({ give: [player('Star', 900), player('Extra', 300)], get: [player('Theirs', 900)], mine: [], theirs: [] })
    expect(two).toEqual([expect.objectContaining({ move: 'keep', removed: expect.objectContaining({ name: 'Extra' }), added: null })])
    expect(two[0]!.give.map((asset) => asset.name)).toEqual(['Star'])
    expect(moves(draftCounters({ ...offer, mine: [], theirs: [] }))).toEqual([])
  })

  it('swaps one player for another on either side, by the difference between them', () => {
    const drafts = draftCounters({ ...offer, mine: [player('Cheaper', 720), player('Same', 990)], theirs: [player('Better', 1010)] })
    expect(drafts.find((draft) => draft.move === 'send_instead')).toMatchObject({ added: { name: 'Cheaper' }, removed: { name: 'Mine' }, delta: 280 })
    expect(drafts.find((draft) => draft.move === 'ask_instead')).toMatchObject({ added: { name: 'Better' }, removed: { name: 'Theirs' }, delta: 310 })
    expect(drafts.some((draft) => draft.added?.name === 'Same')).toBe(false)
  })

  it('never proposes someone already in the offer, or an asset with no value', () => {
    const drafts = draftCounters({ ...offer, mine: [player('Mine', 700)], theirs: [player('Theirs', 300), player('Nobody', 0)] })
    expect(drafts).toEqual([])
  })

  it('improves a level offer with like-for-like swaps, best projection first, and never asks for more', () => {
    const drafts = draftCounters({ give: [player('Mine', 1000, 10)], get: [player('Theirs', 980, 9)],
      mine: [player('My bench', 1000, 4)], theirs: [player('Hot', 990, 15), player('Cold', 985, 3), player('Bargain', 40, 30)], theirPicks: [pick(2027, 3, 60)], theirFaab: { valuePerDollar: 1, available: 100 } })
    expect(moves(drafts).sort()).toEqual(['ask_instead', 'send_instead'])
    expect(drafts.filter((draft) => draft.move === 'ask_instead').map((draft) => draft.added?.name)).toEqual(['Hot', 'Cold'])
  })

  it('asks for nothing when you are already well ahead', () => {
    expect(draftCounters({ give: [player('Mine', 500)], get: [player('Theirs', 900)], mine: [player('A', 100)], theirs: [player('B', 400)] })).toEqual([])
  })
})

const market = (give: number, get: number) => gradeTrade({ giveValue: give, getValue: get, giveMarket: give, getMarket: get, unpriced: 0, giveCount: 1, getCount: 1,
  basis: 'League test', scoringApplied: false, needApplied: false, needGap: null, lines: [], moves: [] })
/** A grade whose letters are each team's own: `you` and `them` are percent gaps on their own rosters. */
const letters = (you: number, them: number): TradeGradeView => {
  const view = market(1000, 1000)
  if (!view.graded) throw new Error('withheld')
  const fit = (pct: number) => ({ giveValue: 1000 - pct * 10, getValue: 1000, percentDiff: pct, moves: [] })
  return withYourTeamLetter({ ...view, rosterFit: fit(you), partnerFit: fit(them) })
}

describe('what counts as a counter', () => {
  it('needs the offer to leave you at C or worse', () => {
    expect(offerNeedsCounter(letters(-30, 30))).toBe(true)
    expect(offerNeedsCounter(letters(0, 0))).toBe(true)
    expect(offerNeedsCounter(letters(17, 0))).toBe(false)
    expect(offerNeedsCounter({ graded: false, reason: 'No price', basis: null })).toBe(false)
  })

  it('must leave BOTH teams at C or better', () => {
    const offer = letters(-30, 30)
    expect(acceptableCounter(offer, letters(0, 0))).toBe(true)
    expect(acceptableCounter(offer, letters(17, 0))).toBe(true)
    expect(acceptableCounter(offer, letters(30, -30))).toBe(false)
    expect(acceptableCounter(offer, letters(-20, 20))).toBe(false)
  })

  it('must improve on the offer, not only repeat its letter', () => {
    expect(acceptableCounter(letters(0, 0), letters(1, 0))).toBe(false)
    expect(acceptableCounter(letters(-4, 0), letters(4, 0))).toBe(true)
  })
})

describe('which three are shown', () => {
  const planned = (name: string, move: CounterMove, letter: PlannedCounter['letter'], partnerLetter: PlannedCounter['letter'], pct = 0): PlannedCounter =>
    ({ move, give: [], get: [], added: player(name, 1), removed: null, delta: 0, letter, partnerLetter, leagueValuePct: pct, giveValue: 1, getValue: 1, drops: 0 })

  it('shows different kinds of change before a second of the same kind', () => {
    const picked = pickCounters([planned('P1', 'ask_player', 'B', 'B'), planned('P2', 'ask_player', 'B', 'C'), planned('K', 'keep', 'C', 'C'), planned('F', 'ask_faab', 'C', 'C', 3)])
    expect(picked.map((counter) => counter.added?.name)).toEqual(['P1', 'K', 'F'])
  })

  it('ranks by the worse-off team first, then by your own letter', () => {
    const picked = pickCounters([planned('Mine only', 'keep', 'A', 'C'), planned('Both', 'ask_pick', 'B', 'B')])
    expect(picked.map((counter) => counter.added?.name)).toEqual(['Both', 'Mine only'])
  })

  it('is three counters, or fewer counters filled up with other teams, two of those at most', () => {
    expect(threeIdeas(['a', 'b', 'c', 'd'], ['x', 'y'])).toEqual({ counters: ['a', 'b', 'c'], others: [] })
    expect(threeIdeas(['a'], ['x', 'y', 'z'])).toEqual({ counters: ['a'], others: ['x', 'y'] })
    expect(threeIdeas(['a', 'b'], ['x', 'y'])).toEqual({ counters: ['a', 'b'], others: ['x'] })
    expect(threeIdeas([], ['x', 'y', 'z'])).toEqual({ counters: [], others: ['x', 'y'] })
  })

  it('says why there are fewer than three, in English and Spanish', () => {
    expect(counterNoteText({ kind: 'works' })).toBe('This offer already works for you, so there is nothing to ask for.')
    expect(counterNoteText({ kind: 'none' })).toBe('No counter we checked leaves both teams at a C or better.')
    expect(counterNoteText({ kind: 'fewer' })).toBe('These are the only counters we checked that leave both teams at a C or better and pass the rule checks we can run.')
    expect(counterNoteText({ kind: 'rules' })).toBe('We found counters that leave both teams at a C or better, but none passed this league’s rule, roster and salary cap checks.')
    expect(counterNoteText({ kind: 'ungraded', reason: 'Joe Example has no price.' })).toBe('Counters need a graded offer. Joe Example has no price.')
    expect(counterNoteText({ kind: 'ahead' })).toBe('You already get more than you give on league price, so asking for more would only cost the other team.')
    expect(counterNoteText({ kind: 'nothing' })).toBe('We found nothing either team could add or swap to improve this deal.')
    for (const kind of ['works', 'ahead', 'nothing', 'none', 'rules', 'fewer'] as const) expect(counterNoteText({ kind }, 'es')).not.toBe(counterNoteText({ kind }))
  })

  it('ends with one full stop after a name like "Omar Cooper Jr."', () => {
    const jr = { move: 'ask_instead', added: 'Jordyn Tyson', removed: 'Omar Cooper Jr.' } as const
    expect(counterSentence(jr, 'Kings')).toBe('Ask for Jordyn Tyson instead of Omar Cooper Jr.')
    expect(counterSentence(jr, 'Kings', 'es')).toBe('Pide a Jordyn Tyson en lugar de Omar Cooper Jr.')
  })

  it('says when a full roster means dropping somebody, and nothing when it does not', () => {
    expect(counterDropText(1)).toBe('Your roster is full, so you would drop 1 player.')
    expect(counterDropText(2)).toBe('Your roster is full, so you would drop 2 players.')
    expect(counterDropText(1, 'es')).toBe('Tu plantilla está llena, así que tendrías que soltar a 1 jugador.')
    expect(counterDropText(0)).toBeNull()
    expect(counterDropText(undefined)).toBeNull()
  })

  it('says each one in a sentence, in English and Spanish', () => {
    const say = (move: CounterMove, lang: 'en' | 'es' = 'en') => counterSentence({ move, added: 'Parker Vance', removed: 'Rico Valdez' }, 'Night Shift', lang)
    expect(say('ask_player')).toBe('Ask Night Shift to add Parker Vance.')
    expect(say('keep')).toBe('Keep Rico Valdez and leave the rest as it is.')
    expect(say('send_instead')).toBe('Send Parker Vance instead of Rico Valdez.')
    expect(say('ask_instead')).toBe('Ask for Parker Vance instead of Rico Valdez.')
    expect(say('ask_player', 'es')).toBe('Pide a Night Shift que agregue Parker Vance.')
    expect(counterSentence({ move: 'ask_pick', added: '2027 round 2 pick', removed: null }, 'Night Shift')).toBe('Ask Night Shift to add their 2027 round 2 pick.')
    expect(counterSentence({ move: 'ask_pick', added: '2027 round 2 pick', removed: null }, 'Night Shift', 'es')).toBe('Pide a Night Shift que agregue su selección de ronda 2 de 2027.')
  })
})

describe('planning one offer end to end', () => {
  const VALUES: Record<string, number> = { Mine: 1000, Theirs: 700, Helper: 300, Second: 260, Cheaper: 700, 'Bad fit': 320, 'No price': NaN }
  const unpriced = (name: string): UnpricedCounterAsset => ({ key: `player:${name}`, kind: 'player', name, position: 'WR', input: { kind: 'player', name, rosterPlayerId: name } })
  const valueOf = (asset: TradeAssetInput) => asset.kind === 'player' ? VALUES[asset.name!]! : asset.kind === 'faab' ? asset.amount * 4 : 310

  /** A stand-in for the one grader: adds the values up, and withholds a deal with an unpriced asset, as the real one does. */
  const grader = () => vi.fn(async (give: TradeAssetInput[], get: TradeAssetInput[], forBoth: boolean): Promise<TradeGradeView> => {
    if ([...give, ...get].some((asset) => !Number.isFinite(valueOf(asset)))) return { graded: false, reason: 'No price', basis: null }
    const sum = (assets: TradeAssetInput[]) => assets.reduce((total, asset) => total + valueOf(asset), 0)
    const view = market(sum(give), sum(get))
    if (!view.graded) return view
    const lines = [...give.map((asset) => ({ side: 'give' as const, asset })), ...get.map((asset) => ({ side: 'get' as const, asset }))]
      .map(({ side, asset }) => ({ side, name: asset.kind === 'player' ? asset.name! : asset.kind, leagueValue: valueOf(asset) }))
    const graded = { ...view, lines } as TradeGradeView
    // "Bad fit" is even on value and useless to the other team's roster once he leaves it.
    return forBoth && get.some((asset) => asset.kind === 'player' && asset.name === 'Bad fit') && graded.graded ? { ...graded, partnerLetter: 'D' } : graded
  })
  const base = { give: [unpriced('Mine')], get: [unpriced('Theirs')], mine: [] as UnpricedCounterAsset[], theirs: [] as UnpricedCounterAsset[],
    theirPicks: [] as UnpricedCounterAsset[], theirFaab: null, allowed: async () => ({ drops: 0 }) }

  it('returns three counters of different kinds, each graded whole for both teams', async () => {
    const grade = grader()
    const plan = await buildCounterPlan({ ...base, grade, mine: [unpriced('Cheaper')], theirs: [unpriced('Helper'), unpriced('Second')], theirFaab: 100 })
    expect(plan.counters.map((counter) => counter.move).sort()).toEqual(['ask_faab', 'ask_player', 'send_instead'])
    expect(plan.counters.every((counter) => counter.letter === 'C' && counter.partnerLetter === 'C')).toBe(true)
    expect(plan.note).toBeNull()
    // The offer itself and every shown counter were graded for both teams, not only on value.
    for (const counter of plan.counters) {
      expect(grade).toHaveBeenCalledWith(counter.give.map((asset) => asset.input), counter.get.map((asset) => asset.input), true)
    }
  })

  it('holds the whole graded deal to the margin, not only the sum of its parts', async () => {
    const whole = grader()
    // Two players for one lose a tenth once the deal is graded whole.
    const grade = vi.fn(async (give: TradeAssetInput[], get: TradeAssetInput[], forBoth: boolean): Promise<TradeGradeView> => {
      const view = await whole(give, get, forBoth)
      return forBoth && get.length > 1 && view.graded ? { ...view, getValue: view.getValue * 0.9 } : view
    })
    const offer = { ...base, grade, theirs: [unpriced('Helper'), unpriced('Second')], theirFaab: 100 }
    expect((await buildCounterPlan(offer)).counters.length).toBeGreaterThan(0)
    expect((await buildCounterPlan({ ...offer, margin: 0.03 })).counters).toEqual([])
  })

  it('drops a counter the other team would be wrong to accept', async () => {
    const plan = await buildCounterPlan({ ...base, grade: grader(), theirs: [unpriced('Bad fit')] })
    expect(plan).toEqual({ counters: [], note: { kind: 'none' } })
  })

  it('drops a counter the league’s rules refuse, or whose rules could not be read, and uses the next one', async () => {
    const allowed = vi.fn(async (_give: unknown, get: CounterAsset[]) => {
      if (get.some((asset) => asset.name === 'Helper')) return false
      if (get.some((asset) => asset.kind === 'faab')) throw new Error('unreadable')
      return { drops: 1 }
    })
    const plan = await buildCounterPlan({ ...base, grade: grader(), theirs: [unpriced('Helper'), unpriced('Second')], theirFaab: 100, allowed })
    expect(plan.counters.map((counter) => [counter.added?.name, counter.drops])).toEqual([['Second', 1]])
    expect(plan.note).toEqual({ kind: 'fewer' })
  })

  it('blames the league’s rules, not the letters, when that is what stopped every counter', async () => {
    const plan = await buildCounterPlan({ ...base, grade: grader(), theirs: [unpriced('Helper')], theirFaab: 100, allowed: async () => false })
    expect(plan).toEqual({ counters: [], note: { kind: 'rules' } })
  })

  it('still prices the rest of a roster when one player has no price', async () => {
    const plan = await buildCounterPlan({ ...base, grade: grader(), theirs: [unpriced('No price'), unpriced('Helper')] })
    expect(plan.counters.map((counter) => counter.added?.name)).toEqual(['Helper'])
  })

  it('says why there is nothing to counter, and searches nothing', async () => {
    const good = grader()
    const works = await buildCounterPlan({ ...base, grade: good, give: [unpriced('Theirs')], get: [unpriced('Mine')], theirs: [unpriced('Helper')] })
    expect(works).toEqual({ counters: [], note: { kind: 'works' } })
    expect(good).toHaveBeenCalledTimes(1)
    const ungraded = await buildCounterPlan({ ...base, grade: grader(), get: [unpriced('No price')], theirs: [unpriced('Helper')] })
    expect(ungraded).toEqual({ counters: [], note: { kind: 'ungraded', reason: 'No price' } })
  })

  it('does not ask for more when you already get more, even if your own letter is only a C', async () => {
    const real = grader()
    const grade = vi.fn(async (...args: Parameters<typeof real>) => ({ ...await real(...args), letter: 'C' }) as TradeGradeView)
    const plan = await buildCounterPlan({ ...base, grade, give: [unpriced('Theirs')], get: [unpriced('Mine')], theirs: [unpriced('Helper')] })
    expect(plan).toEqual({ counters: [], note: { kind: 'ahead' } })
    expect(grade).toHaveBeenCalledTimes(1)
  })

  it('says nothing was found when no player, pick or FAAB comes near the gap', async () => {
    expect(await buildCounterPlan({ ...base, grade: grader() })).toEqual({ counters: [], note: { kind: 'nothing' } })
  })
})
