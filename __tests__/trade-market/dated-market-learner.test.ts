import { describe, expect, it } from 'vitest'

import {
  captureDayFor,
  computeDatedBook,
  computeDatedTradeValue,
  DATED_MAX_ADJUSTMENT,
  datedCentreRatio,
  datedTierBaselines,
  datedLearnerLive,
  DATED_HALF_LIFE_DAYS,
  effectiveSample,
  recencyWeight,
  weightedMedian,
  type DatedGather,
} from '@/lib/trade-market/datedMarketLearner'
import { bookKey, gatherFormatObservations, recalculateFormatMarkets } from '@/lib/trade-market/formatMarkets'

/** An environment holding only these variables. `NodeJS.ProcessEnv` requires NODE_ENV here; the code under test reads one key. */
const ENV = (vars: Record<string, string> = {}) => vars as unknown as NodeJS.ProcessEnv

/**
 * Trade learning, step 2 (owner's call, 2026-11-22): each completed trade is measured against the chart ON ITS DATE,
 * as a ratio, and recent trades count more — computed in shadow beside the current market until switched live.
 */

const DAY = 24 * 60 * 60 * 1000
const NOW = new Date('2026-11-22T12:00:00Z')
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY)
const utcDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())

describe('the pieces', () => {
  it('recent trades count more: the weight halves every half-life; no date, no weight', () => {
    expect(recencyWeight(NOW, NOW)).toBe(1)
    expect(recencyWeight(daysAgo(DATED_HALF_LIFE_DAYS), NOW)).toBeCloseTo(0.5, 6)
    expect(recencyWeight(daysAgo(2 * DATED_HALF_LIFE_DAYS), NOW)).toBeCloseTo(0.25, 6)
    expect(recencyWeight(null, NOW)).toBe(0)
  })

  it('a trade is measured on the newest capture on or before it, within two weeks — never a later one', () => {
    const days = [utcDay(daysAgo(40)), utcDay(daysAgo(20)), utcDay(daysAgo(5))]
    expect(captureDayFor(days, daysAgo(10))).toBe(utcDay(daysAgo(20)))
    expect(captureDayFor(days, daysAgo(3))).toBe(utcDay(daysAgo(5)))
    // Before every capture, or more than two weeks after the last one before it: not measured.
    expect(captureDayFor(days, daysAgo(60))).toBeNull()
    expect(captureDayFor([utcDay(daysAgo(40))], daysAgo(20))).toBeNull()
    expect(captureDayFor(days, null)).toBeNull()
  })

  it('weighted median and effective sample', () => {
    expect(weightedMedian([{ value: 1, weight: 1 }, { value: 2, weight: 1 }, { value: 9, weight: 5 }])).toBe(9)
    expect(weightedMedian([])).toBeNull()
    expect(effectiveSample([1, 1, 1, 1])).toBeCloseTo(4)
    // Ten trades, nine of them a year stale: worth barely more than the one recent trade.
    expect(effectiveSample([1, ...Array(9).fill(0.06)])).toBeLessThan(2.5)
  })

  it('it is the market that publishes; TRADE_MARKET_LEARNER=current is the only way back', () => {
    expect(datedLearnerLive(ENV())).toBe(true)
    expect(datedLearnerLive(ENV({ TRADE_MARKET_LEARNER: 'dated' }))).toBe(true)
    expect(datedLearnerLive(ENV({ TRADE_MARKET_LEARNER: ' Current ' }))).toBe(false)
    // A typo leaves the measured-better market on.
    expect(datedLearnerLive(ENV({ TRADE_MARKET_LEARNER: 'curent' }))).toBe(true)
  })
})

describe('one player', () => {
  const obs = (ratios: Array<[number, number]>) => ratios.map(([ratio, weight], i) => ({ transactionId: `t${i}`, ratio, weight }))

  it('recent trades decide the price: old trades at par, recent ones at a premium — the market rises', () => {
    const v = computeDatedTradeValue({
      playerId: 'p', playerName: 'A Player', position: 'WR', baseValue: 1000, tierBaselineRatio: 1,
      observations: obs([[1, 0.05], [1, 0.05], [1, 0.05], [1.1, 1], [1.1, 1], [1.1, 1]]),
    })
    expect(v.published).toBe(true)
    expect(v.direction).toBe('rising')
    // The recent trades say +10%. They are worth about 3.3 trades, so 3.3 / 13.3 of that is believed.
    expect(v.adjustmentPercent).toBe(2.5)
    expect(v.reasons[0]).toMatch(/measured on the chart of its own day/)
    expect(v.reasons[1]).toMatch(/\+10% against the chart; evidence worth about 3 recent trades counts for 25% of it/)
  })

  it('a move is believed by the evidence the weights leave: twenty trades, seventeen of them stale, move a price like three', () => {
    const at = (weights: number[]) =>
      computeDatedTradeValue({ playerId: 'p', playerName: null, position: null, baseValue: 1000, tierBaselineRatio: 1, observations: obs(weights.map((w) => [1.3, w] as [number, number])) })
    // The same +30% measured twenty times. All recent: two thirds of it. Seventeen of them stale: a quarter of it.
    expect(at(Array(20).fill(1))).toMatchObject({ published: true, adjustmentPercent: 20 })
    expect(at([...Array(3).fill(1), ...Array(17).fill(0.01)])).toMatchObject({ published: true, adjustmentPercent: 7.5 })
  })

  it('a price can follow the trades past the old 12% limit, and stops at 40%', () => {
    const at = (ratio: number, n: number) =>
      computeDatedTradeValue({ playerId: 'p', playerName: null, position: null, baseValue: 1000, tierBaselineRatio: 1, observations: obs(Array(n).fill([ratio, 1]) as Array<[number, number]>) })
    // Thirty recent trades at 60% of his price: -40% measured, three quarters believed.
    const fell = at(0.6, 30)
    expect(fell).toMatchObject({ adjustmentPercent: -30, marketValue: 700, direction: 'falling' })
    expect(fell.reasons.join(' ')).not.toMatch(/held at/)
    // Thirty at three times his price would be +150%: held at the limit, and it says so.
    const soared = at(3, 30)
    expect(soared).toMatchObject({ adjustmentPercent: DATED_MAX_ADJUSTMENT, marketValue: 1400 })
    expect(soared.reasons.join(' ')).toMatch(/Move held at ±40%/)
    expect(at(0.1, 30).adjustmentPercent).toBe(-DATED_MAX_ADJUSTMENT)
  })

  it('below five trades nothing moves; the tier baseline corrects for what players at this value normally fetch', () => {
    expect(computeDatedTradeValue({ playerId: 'p', playerName: null, position: null, baseValue: 1000, tierBaselineRatio: 1, observations: obs([[2, 1], [2, 1]]) })).toMatchObject({ published: false, marketValue: 1000 })
    const atPar = computeDatedTradeValue({ playerId: 'p', playerName: null, position: null, baseValue: 1000, tierBaselineRatio: 0.8, observations: obs(Array(20).fill([0.8, 1])) })
    expect(atPar).toMatchObject({ published: true, adjustmentPercent: 0, direction: 'stable' })
  })

  it('the book comparison: how many each market publishes and the median gap between them', () => {
    const gather: DatedGather = {
      byPlayer: new Map([['p', { name: null, position: null, baseValue: 1000, observations: obs(Array(20).fill([1.05, 1])) }]]),
      tradesUsed: 20,
      skipped: { no_dated_chart: 7 },
    }
    const current = [{ playerId: 'p', playerName: null, position: null, baseValue: 1000, marketValue: 1100, adjustmentPercent: 10, adjustmentPoints: 100, confidence: 80, sampleSize: 20, direction: 'rising' as const, published: true, reasons: [] }]
    const { comparison } = computeDatedBook(gather, current)
    // One player, so his 5% premium IS his tier's baseline: the dated market moves him 0, the current one +10 — a gap of 10.
    expect(comparison).toMatchObject({ published: 1, bothPublished: 1, medianGapPercent: 10, onlyCurrent: 0, onlyDated: 0, skipped: { no_dated_chart: 7 } })
  })

  it('a book is centred on the players it publishes: prices move against each other, the market as a whole does not', () => {
    // Five heavily traded players fetch 100% to 140% of their price. Forty players traded once fetch 80%, and
    // they are most of the trades, so every tier's baseline sits near 80% and all five would read as "up".
    const byPlayer: DatedGather['byPlayer'] = new Map()
    ;[1.0, 1.1, 1.2, 1.3, 1.4].forEach((ratio, i) =>
      byPlayer.set(`star${i}`, { name: null, position: null, baseValue: 1000 + i * 2000, observations: obs(Array(6).fill([ratio, 1]) as Array<[number, number]>).map((o) => ({ ...o, transactionId: `s${i}-${o.transactionId}` })) }),
    )
    for (let i = 0; i < 40; i++) byPlayer.set(`thin${i}`, { name: null, position: null, baseValue: 500 + i * 250, observations: [{ transactionId: `thin-${i}`, ratio: 0.8, weight: 1 }] })
    const gather: DatedGather = { byPlayer, tradesUsed: 70, skipped: {} }

    // The control: without centring these five are NOT centred, so the assertion below can fail.
    const centre = datedCentreRatio(gather, datedTierBaselines(gather))
    expect(centre).toBeGreaterThan(1.2)

    const { values, comparison } = computeDatedBook(gather, [])
    const moves = values.filter((v) => v.published).map((v) => v.adjustmentPercent).sort((a, b) => a - b)
    expect(moves).toHaveLength(5)
    expect(comparison.medianAdjustment).toBe(0)
    expect(moves[0]!).toBeLessThan(0)
    expect(moves[4]!).toBeGreaterThan(0)
    // Nobody traded fewer than five times is published, centred or not.
    expect(values.filter((v) => v.playerId.startsWith('thin')).every((v) => !v.published)).toBe(true)
  })

  it('with nobody to publish, nothing is centred on', () => {
    expect(datedCentreRatio({ byPlayer: new Map(), tradesUsed: 0, skipped: {} }, () => 1)).toBe(1)
  })
})

/** One superflex dynasty league; a QB has since soared on today's chart, so today's chart misreads the old trade. */
function fakePrisma(extraDated = 0) {
  const recentDay = utcDay(daysAgo(60))
  const writes: Array<{ calculationVersion: string; reasons: string[] }> = []
  const trades = [
    ...Array.from({ length: extraDated }, (_, i) => ({ transactionId: `t-more-${i}`, historyId: 'h', season: 2026, tradeDate: daysAgo(58), playersGiven: ['1'], playersReceived: ['2'], picksGiven: [], picksReceived: [] })),
    // 60 days ago: QB "1" for RB "2", even on that day's chart.
    { transactionId: 't-dated', historyId: 'h', season: 2026, tradeDate: daysAgo(58), playersGiven: ['1'], playersReceived: ['2'], picksGiven: [], picksReceived: [] },
    // 400 days ago: no capture anywhere near it.
    { transactionId: 't-old', historyId: 'h', season: 2025, tradeDate: daysAgo(400), playersGiven: ['1'], playersReceived: ['2'], picksGiven: [], picksReceived: [] },
  ]
  const today: Record<string, number> = { '1': 6000, '2': 2800 }
  const onRecentDay: Record<string, number> = { '1': 3000, '2': 3000 }
  return {
    leagueTrade: { findMany: async () => trades },
    leagueTradeHistory: { findMany: async () => [{ id: 'h', sleeperLeagueId: 'P-SF' }] },
    league: { findMany: async () => [{ id: 'L', platformLeagueId: 'P-SF', leagueType: 'dynasty', settings: { roster_positions: ['QB', 'SUPER_FLEX', 'RB', 'WR', 'TE'] } }] },
    leagueSeason: { findMany: async () => [] },
    leagueDynastySeason: { findMany: async () => [] },
    $queryRaw: async (q: { sql: string; values: unknown[] }) => {
      if (q.sql.includes('date_trunc')) return q.values[1] === 'SUPERFLEX' && q.values[0] === 'DYNASTY' ? [{ day: new Date(recentDay) }] : []
      if (!q.sql.includes('PlayerValueSnapshot')) return []
      const [ids, , format, qbFormat] = q.values as [string[], string, string, string]
      return format === 'DYNASTY' && qbFormat === 'SUPERFLEX' ? ids.filter((id) => id in today).map((id) => ({ sleeperId: id, value: today[id] })) : []
    },
    playerValueSnapshot: {
      findMany: async (a: { where: { sleeperId: { in: string[] }; capturedAt: { gte: Date } } }) =>
        a.where.capturedAt.gte.getTime() === recentDay ? a.where.sleeperId.in.map((id) => ({ sleeperId: id, value: onRecentDay[id] })) : [],
    },
    sportsPlayer: {
      findMany: async () => [
        { sleeperId: '1', name: 'A Quarterback', position: 'QB', source: 'sleeper', fetchedAt: new Date() },
        { sleeperId: '2', name: 'A Running Back', position: 'RB', source: 'sleeper', fetchedAt: new Date() },
      ],
    },
    allFantasyMarketPlayerValue: {
      findUnique: async () => null,
      upsert: async (a: { create: { calculationVersion: string; reasons: string[] } }) => {
        writes.push({ calculationVersion: a.create.calculationVersion, reasons: a.create.reasons })
        return { id: 'row', marketValue: 0, adjustmentPercent: 0, confidence: 0, sampleSize: 0 }
      },
    },
    allFantasyMarketValueAudit: { create: async () => ({}) },
    writes,
  }
}

describe('the gather', () => {
  it('measures a trade on its own day\'s chart as a ratio, weights it by age, and leaves out a trade with no capture near it', async () => {
    const g = await gatherFormatObservations(fakePrisma() as never, { sinceSeason: 2024, now: NOW })
    const key = bookKey({ format: 'DYNASTY', qbFormat: 'SUPERFLEX' })
    const dated = g.byBookDated.get(key)!
    const qb = dated.byPlayer.get('1')!
    // Even on that day's chart (3000 for 3000) — where today's chart would call it 2800 paid for a 6000 player.
    expect(qb.observations).toHaveLength(1)
    expect(qb.observations[0]!.ratio).toBeCloseTo(1, 6)
    expect(qb.observations[0]!.weight).toBeCloseTo(Math.pow(0.5, 58 / DATED_HALF_LIFE_DAYS), 6)
    expect(qb.baseValue).toBe(6000)
    expect(dated.skipped).toMatchObject({ no_dated_chart: 1 })
    expect(dated.tradesUsed).toBe(1)
    // The current market is untouched: still measured on today's chart.
    expect(g.byBook.get(key)!.byPlayer.get('1')!.observations.map((o) => o.observedValue).sort()).toEqual([2800, 2800])
  })

  it('the dated market publishes by default; TRADE_MARKET_LEARNER=current publishes the today\'s-chart one', async () => {
    const old = await recalculateFormatMarkets(fakePrisma() as never, { sinceSeason: 2024, dryRun: true, now: NOW, env: ENV({ TRADE_MARKET_LEARNER: 'current' }) })
    const live = await recalculateFormatMarkets(fakePrisma() as never, { sinceSeason: 2024, dryRun: true, now: NOW, env: ENV() })
    const sf = (r: typeof old) => r.books.find((b) => b.concept.includes('superflex') || b.book.qbFormat === 'SUPERFLEX')!
    expect(sf(old)).toMatchObject({ learner: 'current', tradesUsed: 2 })
    expect(sf(live)).toMatchObject({ learner: 'dated', tradesUsed: 1 })
    expect(sf(old).dated).toMatchObject({ tradesUsed: 1, skipped: { no_dated_chart: 1 } })
  })

  it('what is WRITTEN follows the switch: the dated market\'s rows by default, the today\'s-chart rows when switched back', async () => {
    const oldDb = fakePrisma(5)
    await recalculateFormatMarkets(oldDb as never, { sinceSeason: 2024, dryRun: false, writeLineupFactors: false, now: NOW, env: ENV({ TRADE_MARKET_LEARNER: 'current' }) })
    const liveDb = fakePrisma(5)
    await recalculateFormatMarkets(liveDb as never, { sinceSeason: 2024, dryRun: false, writeLineupFactors: false, now: NOW, env: ENV() })
    expect(oldDb.writes.length).toBeGreaterThan(0)
    expect(oldDb.writes.every((w) => w.calculationVersion === 'ct2.1' && !w.reasons.join(' ').includes('chart of its own day'))).toBe(true)
    expect(liveDb.writes.length).toBeGreaterThan(0)
    expect(liveDb.writes.every((w) => w.calculationVersion === 'ct3.2-dated' && w.reasons.join(' ').includes('chart of its own day'))).toBe(true)
  })

  it('after a book is written, the OTHER rule\'s prices in that book stop counting; nothing is deleted', async () => {
    const run = async (env: NodeJS.ProcessEnv, dryRun = false) => {
      const db = fakePrisma(5)
      const retireCalls: Array<{ where: { sport: string; leagueConcept: string; sourceVersion: string; published: boolean; calculationVersion: { not: string } }; data: { published: boolean } }> = []
      Object.assign(db.allFantasyMarketPlayerValue, { updateMany: async (a: (typeof retireCalls)[number]) => (retireCalls.push(a), { count: 3 }) })
      const r = await recalculateFormatMarkets(db as never, { sinceSeason: 2024, dryRun, writeLineupFactors: false, now: NOW, env })
      return { r, retireCalls, writes: db.writes }
    }

    const live = await run(ENV())
    const written = live.r.books.filter((b) => b.written > 0)
    expect(written.length).toBeGreaterThan(0)
    // One retirement per book that wrote, none for a book that wrote nothing.
    expect(live.retireCalls.map((c) => c.where.leagueConcept).sort()).toEqual(written.map((b) => b.concept).sort())
    for (const c of live.retireCalls) {
      expect(c.where).toMatchObject({ sport: 'NFL', sourceVersion: 'completed-trade-signals', published: true, calculationVersion: { not: 'ct3.2-dated' } })
      expect(c.data).toEqual({ published: false })
    }
    expect(written.every((b) => b.retired === 3)).toBe(true)

    // Switched back, it is this rule's rows that are retired.
    const back = await run(ENV({ TRADE_MARKET_LEARNER: 'current' }))
    expect(back.retireCalls.length).toBeGreaterThan(0)
    expect(back.retireCalls.every((c) => c.where.calculationVersion.not === 'ct2.1')).toBe(true)

    // A dry run writes nothing and retires nothing.
    const dry = await run(ENV(), true)
    expect(dry.writes).toHaveLength(0)
    expect(dry.retireCalls).toHaveLength(0)
  })

  it('a store that cannot retire, or a failed retirement, never costs the prices just written', async () => {
    const noUpdateMany = fakePrisma(5)
    const a = await recalculateFormatMarkets(noUpdateMany as never, { sinceSeason: 2024, dryRun: false, writeLineupFactors: false, now: NOW, env: ENV() })
    expect(a.books.some((b) => b.written > 0)).toBe(true)
    expect(a.books.every((b) => b.retired === undefined)).toBe(true)

    const failing = fakePrisma(5)
    Object.assign(failing.allFantasyMarketPlayerValue, { updateMany: async () => { throw new Error('timeout') } })
    const b = await recalculateFormatMarkets(failing as never, { sinceSeason: 2024, dryRun: false, writeLineupFactors: false, now: NOW, env: ENV() })
    expect(b.books.some((x) => x.written > 0)).toBe(true)
    expect(failing.writes.length).toBeGreaterThan(0)
  })
})
