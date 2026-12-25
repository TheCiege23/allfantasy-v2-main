import { describe, expect, it, vi } from 'vitest'

import {
  computePickMarket,
  describePickMarket,
  equivalentRoundBucket,
  nextDraftYear,
  parsePicks,
  pickObservationFor,
  PICK_MIN_EFFECTIVE_SAMPLE,
  type ParsedPick,
  type PickObservation,
  type PickRoundBucket,
} from '@/lib/trade-market/pickMarketLearner'
import { bookKey, gatherFormatObservations, recalculateFormatMarkets, teamsFromSettings } from '@/lib/trade-market/formatMarkets'
import { runScheduledMarketRecalc } from '@/lib/trade-market/scheduledMarketRecalc'
import { structuralWeight } from '@/lib/trade-market/datedMarketLearner'

/**
 * Trade learning, step 3 (owner's call, 2026-11-22): what managers paid for draft picks. Since 2026-12-24 it is measured
 * against the picks' own LIST price, by round, because that is the price the answer is applied to.
 */

/** A superflex chart's own pick prices, about as captured on 2026-12-23. */
const LIST: Record<number, number[]> = { 2027: [2900, 1750, 1126, 811], 2028: [2372, 1515, 1010, 812], 2029: [2001, 1373, 962, 806] }
const listPrice = (p: ParsedPick): number | null => LIST[p.season]?.[p.round - 1] ?? null

const DAY = 24 * 60 * 60 * 1000
const NOW = new Date('2026-11-22T12:00:00Z')
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY)

describe('the pieces', () => {
  it('the draft a trade waits for: this year\'s until July, next year\'s from August', () => {
    expect(nextDraftYear(new Date('2026-03-01T00:00:00Z'))).toBe(2026)
    expect(nextDraftYear(new Date('2026-07-31T23:00:00Z'))).toBe(2026)
    expect(nextDraftYear(new Date('2026-08-01T00:00:00Z'))).toBe(2027)
    expect(nextDraftYear(new Date('2026-11-20T00:00:00Z'))).toBe(2027)
  })

  it('a round is read as the 12-team round it equals: identity at 12 teams, a 4-team 3rd is a 1st, a 32-team 2nd is late', () => {
    expect([1, 2, 3, 4, 5].map((r) => equivalentRoundBucket(r, 12))).toEqual([1, 2, 3, 4, 4])
    expect(equivalentRoundBucket(3, 4)).toBe(1)
    expect(equivalentRoundBucket(2, 32)).toBe(4)
    expect(equivalentRoundBucket(2, null)).toBe(2)
  })

  it('pick columns: {season, round} entries; anything unreadable is null, an empty or missing column is no picks', () => {
    expect(parsePicks([{ season: '2027', round: 1 }])).toEqual([{ season: 2027, round: 1 }])
    expect(parsePicks([{ season: 2027 }])).toBeNull()
    expect(parsePicks(['1.01'])).toBeNull()
    expect(parsePicks(null)).toEqual([])
    expect(teamsFromSettings({ num_teams: 10 })).toBe(10)
    expect(teamsFromSettings({ settings: { num_teams: 14 } })).toBe(14)
    expect(teamsFromSettings({ num_teams: 'many' })).toBeNull()
  })

  it('one trade, one equation: list prices of picks given count +, received −; the players and FAAB say what they had to make up', () => {
    const obs = pickObservationFor({
      transactionId: 't', tradeDate: new Date('2026-10-01T00:00:00Z'), teams: 12, pickPrice: listPrice,
      picksGiven: [{ season: 2027, round: 1 }, { season: 2028, round: 2 }], picksReceived: [{ season: 2029, round: 2 }],
      playersGivenValue: 0, playersReceivedValue: 3000, faabReceivedValue: 50, faabGivenValue: 0, weight: 0.5,
    }) as PickObservation
    expect(obs.net).toEqual({ 1: 2900, 2: 1515 - 1373 })
    expect(obs.y).toBe(3050)
    expect(obs.size).toBe(3000 + 2900 + 1515 + 1373)
    expect(obs.weight).toBe(0.5)
  })

  it('a trade it cannot read is named, not guessed: no picks, an unreadable pick, a pick already drafted, no list price, picks that cancel', () => {
    const base = { transactionId: 't', tradeDate: new Date('2026-10-01T00:00:00Z'), teams: 12, pickPrice: listPrice, playersGivenValue: 900, playersReceivedValue: 900, weight: 1 }
    expect(pickObservationFor({ ...base, picksGiven: [], picksReceived: [] })).toBe('no_picks')
    expect(pickObservationFor({ ...base, picksGiven: [{ round: 1 }], picksReceived: [] })).toBe('unparseable_pick')
    expect(pickObservationFor({ ...base, picksGiven: [{ season: 2026, round: 1 }], picksReceived: [] })).toBe('pick_already_drafted')
    expect(pickObservationFor({ ...base, picksGiven: [{ season: 2035, round: 1 }], picksReceived: [] })).toBe('pick_not_priced')
    expect(pickObservationFor({ ...base, picksGiven: [{ season: 2027, round: 2 }], picksReceived: [{ season: 2027, round: 2 }] })).toBe('picks_cancel')
  })
})

/** Deterministic pseudo-random numbers, so the synthetic market is the same on every run. */
function rng(seed: number) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

type Multipliers = Partial<Record<PickRoundBucket, number>>
const listOf = (round: PickRoundBucket) => LIST[2027]![round - 1]!

/** A market where managers pay TRUTH times the list price: trades of one or two picks for players worth what they cost, ±10%. */
function syntheticTrades(truth: Multipliers, perRound: number, seed = 7, weight = () => 1): PickObservation[] {
  const r = rng(seed)
  const rounds = Object.keys(truth).map(Number) as PickRoundBucket[]
  const out: PickObservation[] = []
  for (const k of rounds) {
    for (let i = 0; i < perRound; i++) {
      const net: Partial<Record<PickRoundBucket, number>> = { [k]: listOf(k) }
      let worth = listOf(k) * truth[k]!
      let list = listOf(k)
      if (r() < 0.4) {
        // Sometimes a second pick rides along.
        const k2 = rounds[Math.floor(r() * rounds.length)]!
        net[k2] = (net[k2] ?? 0) + listOf(k2)
        worth += listOf(k2) * truth[k2]!
        list += listOf(k2)
      }
      const players = r() * 4000
      const y = worth * (0.9 + 0.2 * r())
      out.push({ transactionId: `${k}-${i}`, net, y, size: players * 2 + y + list, weight: weight() })
    }
  }
  return out
}

const TRUTH: Multipliers = { 1: 1.1, 2: 0.95, 3: 0.85, 4: 0.7 }

describe('learning what managers pay over the list price', () => {
  it('recovers it: 1sts at 110% of the list, 4ths at 70%', () => {
    const m = computePickMarket(syntheticTrades(TRUTH, 80), NOW)
    expect(m.classes.map((x) => x.round)).toEqual([1, 2, 3, 4])
    for (const c of m.classes) {
      expect(c.published).toBe(true)
      expect(Math.abs(c.multiplier - TRUTH[c.round]!) / TRUTH[c.round]!).toBeLessThan(0.08)
    }
    expect(describePickMarket('dynasty', m)).toContain('4/4 rounds measured against the list price')
  })

  it('🛑 a market that pays the list price learns ×1, whatever the list: there is no second price list left to correct for', () => {
    const m = computePickMarket(syntheticTrades({ 1: 1, 2: 1, 3: 1, 4: 1 }, 80), NOW)
    for (const c of m.classes) expect(Math.abs(c.multiplier - 1)).toBeLessThan(0.04)
  })

  it('a round with no trades keeps its list price, unpublished, and says why', () => {
    const m = computePickMarket(syntheticTrades({ 1: 1.1, 2: 0.95 }, 80), NOW)
    expect(m.classes.find((c) => c.round === 4)).toMatchObject({ published: false, trades: 0, multiplier: 1, note: expect.stringContaining('kept the list price') })
  })

  it('a handful of trades moves a round only part of the way, and does not publish it', () => {
    const c = computePickMarket(syntheticTrades({ 1: 1.8 }, 8), NOW).classes.find((x) => x.round === 1)!
    expect(c.effectiveSample).toBeLessThan(PICK_MIN_EFFECTIVE_SAMPLE)
    expect(c.published).toBe(false)
    expect(c.multiplier).toBeGreaterThan(1)
    expect(c.multiplier).toBeLessThan(1.8 * 0.97)
  })

  it('a few wild overpays cannot drag a round: they are down-weighted, not averaged in', () => {
    const fair = syntheticTrades({ 1: 1.1 }, 70)
    // A 1st alone for a player worth four times its price — a real-looking overpay, sized like an ordinary trade.
    const wild: PickObservation[] = Array.from({ length: 10 }, (_, i) => ({ transactionId: `wild-${i}`, net: { 1: 2900 }, y: 11_600, size: 14_500, weight: 1 }))
    const c = computePickMarket([...fair, ...wild], NOW).classes.find((x) => x.round === 1)!
    expect(Math.abs(c.multiplier - 1.1) / 1.1).toBeLessThan(0.1)
  })

  it('recent trades decide: last month\'s price outweighs last year\'s', () => {
    const old = syntheticTrades({ 1: 0.7 }, 60, 3, () => Math.pow(0.5, 365 / 90))
    const recent = syntheticTrades({ 1: 1.4 }, 60, 5, () => Math.pow(0.5, 30 / 90))
    const first = (obs: PickObservation[]) => computePickMarket(obs, NOW).classes.find((x) => x.round === 1)!.multiplier
    // Counted equally the two years split the difference; weighted by age, last month's price wins.
    expect(first([...old, ...recent].map((o) => ({ ...o, weight: 1 })))).toBeLessThan(1.2)
    expect(first([...old, ...recent])).toBeGreaterThan(1.22)
  })

  it('🛑 a later round measured above an earlier one is noise: the whole book keeps its list prices', () => {
    const m = computePickMarket(syntheticTrades({ 1: 1, 2: 1, 3: 0.7, 4: 1.3 }, 80), NOW)
    expect(m.classes.every((c) => !c.published)).toBe(true)
    expect(m.classes.some((c) => c.note.includes('a later round came out above an earlier one'))).toBe(true)
    // Control: the same 4ths beside ordinary 3rds, a step the chart's own prices leave room for.
    expect(computePickMarket(syntheticTrades({ 1: 1, 2: 1, 3: 1, 4: 1.08 }, 80), NOW).classes.every((c) => c.published)).toBe(true)
  })

  it('a multiplier outside ½ to 2 is not published', () => {
    const c = computePickMarket(syntheticTrades({ 1: 2.6 }, 120), NOW).classes.find((x) => x.round === 1)!
    expect(c.multiplier).toBeGreaterThan(2)
    expect(c).toMatchObject({ published: false, note: expect.stringContaining('outside') })
  })
})

/** The chart's pick rows on two days: the trade's own, and a later one with every price doubled. */
const PICK_ROWS = (tradeDay: number) => [tradeDay, tradeDay + 30 * DAY].flatMap((day, i) =>
  LIST[2027]!.map((value, r) => ({ name: `2027 ${['1st', '2nd', '3rd', '4th'][r]}`, value: value * (i + 1), capturedAt: new Date(day) })))

/** A 4-team superflex dynasty league: one trade of a next-draft 3rd — a 12-team 1st there — for a player, on the trade's day. */
function fakePrisma() {
  const tradeDay = Date.UTC(2026, 9, 10)
  const trades = [
    { transactionId: 't-pick', historyId: 'h', season: 2026, tradeDate: new Date(tradeDay + 3 * 3600_000), playersGiven: [], playersReceived: ['2'], picksGiven: [{ season: 2027, round: 3 }], picksReceived: [] },
    { transactionId: 't-plain', historyId: 'h', season: 2026, tradeDate: new Date(tradeDay + 3 * 3600_000), playersGiven: ['1'], playersReceived: ['2'], picksGiven: [], picksReceived: [] },
  ]
  return {
    leagueTrade: { findMany: async () => trades },
    leagueTradeHistory: { findMany: async () => [{ id: 'h', sleeperLeagueId: 'P-SF' }] },
    league: { findMany: async () => [{ id: 'L', platformLeagueId: 'P-SF', leagueType: 'dynasty', settings: { num_teams: 4, roster_positions: ['QB', 'SUPER_FLEX', 'RB', 'WR', 'TE'] } }] },
    leagueSeason: { findMany: async () => [] },
    leagueDynastySeason: { findMany: async () => [] },
    $queryRaw: async (q: { sql: string; values: unknown[] }) => {
      if (q.sql.includes('date_trunc')) return q.values[0] === 'DYNASTY' && q.values[1] === 'SUPERFLEX' ? [{ day: new Date(tradeDay) }] : []
      if (!q.sql.includes('PlayerValueSnapshot')) return []
      const [ids, , format, qbFormat] = q.values as [string[], string, string, string]
      return format === 'DYNASTY' && qbFormat === 'SUPERFLEX' ? ids.map((id) => ({ sleeperId: id, value: 3000 })) : []
    },
    playerValueSnapshot: {
      findMany: async (a: { where: { position?: string; qbFormat?: string; sleeperId: { in: string[] }; capturedAt: { gte: Date } } }) =>
        a.where.position === 'PICK' ? PICK_ROWS(tradeDay) :
        a.where.capturedAt.gte.getTime() === tradeDay ? a.where.sleeperId.in.map((id) => ({ sleeperId: id, value: id === '2' ? 1300 : 2000 })) : [],
    },
    sportsPlayer: { findMany: async () => [] },
    allFantasyMarketPlayerValue: { findUnique: async () => null, upsert: async () => ({ id: 'row', marketValue: 0 }) },
    allFantasyMarketValueAudit: { create: async () => ({}) },
  }
}

describe('reading the trades', () => {
  it('a dynasty trade with a pick becomes an equation on its own day\'s chart; a trade with no pick adds none', async () => {
    const g = await gatherFormatObservations(fakePrisma() as never, { sinceSeason: 2024, now: NOW })
    const picks = g.byBookPicks.get(bookKey({ format: 'DYNASTY', qbFormat: 'SUPERFLEX' }))!
    expect(picks.observations).toHaveLength(1)
    // The 2027 3rd of a 4-team league (a 12-team 1st; next draft, traded in October) bought a player worth 1300 that
    // day — not today's 3000.
    expect(picks.observations[0]).toMatchObject({ transactionId: 't-pick', y: 1300 })
    // Priced off the chart of the TRADE'S day, as the grade prices it: a 4-team 3rd sits inside that day's 1st-round row,
    // not at 950 and not at the later day's doubled price.
    const { net } = picks.observations[0]!
    expect(Object.keys(net)).toEqual(['1'])
    expect(net[1]).toBeGreaterThan(2000)
    expect(net[1]).toBeLessThan(3000)
    // Weighted on the two-year structural half-life, not the player market's 90 days.
    expect(picks.observations[0]!.weight).toBeCloseTo(structuralWeight(new Date(Date.UTC(2026, 9, 10) + 3 * 3600_000), NOW), 6)
    expect(picks.skipped).toEqual({})
    expect(g.byBookPicks.has(bookKey({ format: 'REDRAFT', qbFormat: 'SUPERFLEX' }))).toBe(false)
  })

  it('every run computes it for both dynasty books; TRADE_PICK_LEARNER=off computes nothing', async () => {
    const on = await recalculateFormatMarkets(fakePrisma() as never, { sinceSeason: 2024, dryRun: true, now: NOW, env: {} })
    expect(on.pickMarkets.map((m) => bookKey(m.book))).toEqual(['DYNASTY:ONE_QB', 'DYNASTY:SUPERFLEX'])
    expect(on.pickMarkets[1]!.tradesUsed).toBe(1)
    const off = await recalculateFormatMarkets(fakePrisma() as never, { sinceSeason: 2024, dryRun: true, now: NOW, env: { TRADE_PICK_LEARNER: 'off' } })
    expect(off.pickMarkets).toEqual([])
  })
})

describe('the scheduled run', () => {
  it('stores the structural pass\'s pick market (every season from 2020) once; its failure falls back to the widest window', async () => {
    const market = (tradesUsed: number) => ({ book: { format: 'DYNASTY' as const, qbFormat: 'SUPERFLEX' as const }, concept: 'c', generatedAt: '', tradesUsed, classes: [], skipped: {} })
    const recalc = vi.fn(async (_p: unknown, o: { sinceSeason: number }) => ({
      books: [], pickMarkets: [market(o.sinceSeason)], lineup: { factors: [] } as never, lineupWritten: false, tradesUsed: 0, tradesStamped: 0, skipped: {},
    }))
    const writePicks = vi.fn(async () => undefined)
    const r = await runScheduledMarketRecalc({} as never, { now: NOW, recalc: recalc as never, writeLineup: vi.fn() as never, stampAll: vi.fn(async () => null) as never, writePicks })
    expect(writePicks).toHaveBeenCalledTimes(1)
    expect(r.pickMarkets.map((m) => m.sinceSeason)).toEqual([2020])
    expect(r.pickMarkets[0]!.tradesUsed).toBe(2020)
    expect(r.pickMarketsWritten).toBe(true)
    expect(r.structural).toMatchObject({ sinceSeason: 2020, ok: true })
    // The structural pass skips every book, so no market is rewritten by it.
    const structuralCall = recalc.mock.calls.find((c) => (c[1] as { sinceSeason: number }).sinceSeason === 2020)![1] as { skipBooks: Set<string>; stampTrades: boolean }
    expect(structuralCall.skipBooks.size).toBe(4)
    expect(structuralCall.stampTrades).toBe(false)

    const structuralFails = vi.fn(async (_p: unknown, o: { sinceSeason: number }) => {
      if (o.sinceSeason === 2020) throw new Error('timeout')
      return { books: [], pickMarkets: [market(o.sinceSeason)], lineup: { factors: [] } as never, lineupWritten: false, tradesUsed: 0, tradesStamped: 0, skipped: {} }
    })
    const fallback = await runScheduledMarketRecalc({} as never, { now: NOW, recalc: structuralFails as never, writeLineup: vi.fn() as never, stampAll: vi.fn(async () => null) as never, writePicks: vi.fn(async () => undefined) })
    expect(fallback.pickMarkets.map((m) => m.sinceSeason)).toEqual([2024])
    expect(fallback.structural.ok).toBe(false)

    const failing = await runScheduledMarketRecalc({} as never, { now: NOW, recalc: recalc as never, writeLineup: vi.fn() as never, stampAll: vi.fn(async () => null) as never, writePicks: vi.fn(async () => { throw new Error('db down') }) })
    expect(failing.pickMarketsWritten).toBe(false)
  })
})

void daysAgo
