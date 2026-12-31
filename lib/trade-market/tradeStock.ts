import { nextDraftYear } from './pickMarketLearner'

/**
 * Trade stock: which way a player is moving in the trades managers really finish. PURE.
 *
 * 🛑 OUR OWN TRADES ONLY. NO OUTSIDE PRICE IS READ HERE, ON PURPOSE (2026-12-30). FantasyCalc's terms (effective
 * 2026-10-10) say its values and anything derived from them may not be used to build a substitute for its calculator
 * "or other key features", and rising and falling players is one of them. Do not price a side of a trade with
 * `PlayerValueSnapshot` in this file, or anywhere that feeds it.
 *
 * HOW: each finished trade says its two sides were worth about the same. Give every player and pick one price so that,
 * across all the trades together, the sides come out as even as they can; recent trades count for more. The unit means
 * nothing on its own, so no number is ever shown: only the direction.
 *
 * ── What was measured before this was allowed to draw an arrow (production, read-only, 7,228 football trades, 168 days) ──
 *  - PRICES: for dynasty superflex players with 20+ trades, the order matches the outside chart at r = 0.94 and the
 *    typical gap is 12%. One-season leagues do NOT work (r = 0.5): a rental's price depends on the week. Dynasty only.
 *  - ONE PLAYER'S OWN LAST FEW TRADES CANNOT DO IT. Averaging his own deals gives a move no better than chance.
 *    Pricing everybody at once is what works.
 *  - DIRECTION: over five end dates two weeks apart, players with MOVE_MIN_TRADES or more recent trades at both ends and
 *    a move of a third or more went the same way as the outside chart 52 times in 55 (1 clearly opposite). At a fifth it
 *    was 95 of 112 (10 clearly opposite), so a fifth is not enough to say it.
 *  - THE SIZE IS NOT RELIABLE, so it is never printed: the direction can be right with the size off by half.
 *  - "GOES EVEN WITH <PLAYER>" WAS TRIED AND DROPPED: a quarter of the pairs were more than a third apart outside.
 */

const DAY_MS = 24 * 60 * 60 * 1000

export type StockSide = { players: string[]; picks: Array<[season: number, round: number]>; faab: number }
export type StockDeal = { id: string; at: number; a: StockSide; b: StockSide }

/** The trades behind a price or a direction. */
export const STOCK_HISTORY_DAYS = 168
/** The trades counted on the card: twelve weeks. */
export const STOCK_COUNT_DAYS = 84
/** Fewer trades than this and nothing is said at all: it means little, and it would point at somebody's private deal. */
export const STOCK_MIN_TRADES = 3

/** "Two months ago". */
export const MOVE_GAP_DAYS = 60
const MOVE_HALF_LIFE_DAYS = 21
/** Recent-weighted trades he needs at BOTH ends. */
export const MOVE_MIN_TRADES = 8
/** Up by 35% or down by 26%. Anything smaller is "no big move": the trades cannot tell it from noise. */
export const MOVE_MIN_LOG = 0.3
const MAX_ASSETS = 12
const MIN_WEIGHT = 0.02
/** A trade this lopsided starts to count for less: one bad deal should not move a player. */
const FAIR_LOG = 0.35
const PRIOR = 0.08
const ITERATIONS = 900

export type StockEntry = {
  /** Finished trades in the last `STOCK_COUNT_DAYS` days. */
  trades: number
  /** The newest one, epoch ms. */
  last: number
  /** Only with enough recent trades at both ends; absent means we do not know, never "steady". */
  move?: 'up' | 'down' | 'steady'
}

const playerKey = (id: string) => `P${id}`

function assetsOf(side: StockSide, at: number): string[] {
  const draft = nextDraftYear(new Date(at))
  return [
    ...side.players.map(playerKey),
    ...side.picks.map(([season, round]) => `K${Math.min(2, Math.max(0, season - draft))}-${Math.min(4, Math.max(1, round))}`),
    ...(side.faab > 0 ? ['F'] : []),
  ]
}

const median = (xs: readonly number[]): number => {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]!
}

/** Lets other work on this thread run: the job shares it with every other scheduled job. */
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))

export type TradePrices = { log: Map<string, number>; weight: Map<string, number> }

/** One price for everything traded, as of `end`. Logs, in a unit of its own. */
export async function priceFromTrades(deals: readonly StockDeal[], end: number, halfLifeDays: number): Promise<TradePrices> {
  const index = new Map<string, number>()
  const weightOf: number[] = []
  const rows: Array<{ a: Int32Array; b: Int32Array; w: number; fair: number }> = []
  for (const d of deals) {
    if (d.at > end) continue
    const w = Math.pow(0.5, (end - d.at) / DAY_MS / halfLifeDays)
    if (w < MIN_WEIGHT) continue
    const a = assetsOf(d.a, d.at)
    const b = assetsOf(d.b, d.at)
    if (a.length === 0 || b.length === 0 || a.length + b.length > MAX_ASSETS) continue
    const ids = (keys: string[]) =>
      Int32Array.from(keys, (k) => {
        let i = index.get(k)
        if (i === undefined) {
          i = index.size
          index.set(k, i)
          weightOf.push(0)
        }
        weightOf[i]! += w
        return i
      })
    rows.push({ a: ids(a), b: ids(b), w, fair: 1 })
  }

  const n = index.size
  const log = new Float64Array(n)
  const worth = new Float64Array(n)
  const grad = new Float64Array(n)
  const m1 = new Float64Array(n)
  const m2 = new Float64Array(n)
  for (let it = 1; it <= ITERATIONS; it++) {
    for (let i = 0; i < n; i++) {
      worth[i] = Math.exp(log[i]!)
      grad[i] = PRIOR * log[i]!
    }
    for (const r of rows) {
      let a = 0
      let b = 0
      for (const i of r.a) a += worth[i]!
      for (const i of r.b) b += worth[i]!
      const gap = Math.log(a / b)
      if (it % 50 === 0) r.fair = Math.abs(gap) <= FAIR_LOG ? 1 : FAIR_LOG / Math.abs(gap)
      const k = 2 * r.w * r.fair * gap
      for (const i of r.a) grad[i]! += (k * worth[i]!) / a
      for (const i of r.b) grad[i]! -= (k * worth[i]!) / b
    }
    const step = it < 800 ? 0.05 : 0.015
    const c1 = 1 - 0.9 ** it
    const c2 = 1 - 0.999 ** it
    for (let i = 0; i < n; i++) {
      m1[i] = 0.9 * m1[i]! + 0.1 * grad[i]!
      m2[i] = 0.999 * m2[i]! + 0.001 * grad[i]! * grad[i]!
      log[i]! -= (step * (m1[i]! / c1)) / (Math.sqrt(m2[i]! / c2) + 1e-8)
    }
    if (it % 40 === 0) await breathe()
  }
  const out: TradePrices = { log: new Map(), weight: new Map() }
  for (const [k, i] of index) {
    out.log.set(k, log[i]!)
    out.weight.set(k, weightOf[i]!)
  }
  return out
}

/**
 * How each player's price moved over `MOVE_GAP_DAYS`, against the player in the middle: two pricings have no shared
 * unit, so a move only means something next to everybody else's.
 */
export async function movesFromTrades(deals: readonly StockDeal[], end: number): Promise<Map<string, { move: number; trades: number }>> {
  const now = await priceFromTrades(deals, end, MOVE_HALF_LIFE_DAYS)
  const then = await priceFromTrades(deals, end - MOVE_GAP_DAYS * DAY_MS, MOVE_HALF_LIFE_DAYS)
  const raw: Array<{ id: string; move: number; trades: number }> = []
  for (const [k, v] of now.log) {
    const before = then.log.get(k)
    if (before === undefined || k[0] !== 'P') continue
    raw.push({ id: k.slice(1), move: v - before, trades: Math.min(now.weight.get(k)!, then.weight.get(k)!) })
  }
  const middle = median(raw.filter((r) => r.trades >= MOVE_MIN_TRADES / 2).map((r) => r.move))
  return new Map(raw.map((r) => [r.id, { move: r.move - middle, trades: r.trades }]))
}

/**
 * Every player worth a line on his card. `priced`: whether this kind of league's trades can be priced at all (dynasty
 * football today); without it the card gets the count and nothing else.
 */
export async function buildTradeStock(
  deals: readonly StockDeal[],
  opts: { now: Date; priced: boolean },
): Promise<Map<string, StockEntry>> {
  const end = opts.now.getTime()
  const countFrom = end - STOCK_COUNT_DAYS * DAY_MS
  const used = deals.filter((d) => d.at <= end && d.at >= end - STOCK_HISTORY_DAYS * DAY_MS)
  const recent = new Map<string, StockEntry>()
  for (const d of used) {
    for (const id of new Set([...d.a.players, ...d.b.players])) {
      if (d.at < countFrom) continue
      const e = recent.get(id)
      if (!e) recent.set(id, { trades: 1, last: d.at })
      else {
        e.trades += 1
        e.last = Math.max(e.last, d.at)
      }
    }
  }
  for (const [id, e] of recent) if (e.trades < STOCK_MIN_TRADES) recent.delete(id)
  if (!opts.priced || recent.size === 0) return recent

  for (const [id, m] of await movesFromTrades(used, end)) {
    const e = recent.get(id)
    if (!e || m.trades < MOVE_MIN_TRADES) continue
    e.move = Math.abs(m.move) < MOVE_MIN_LOG ? 'steady' : m.move > 0 ? 'up' : 'down'
  }
  return recent
}
