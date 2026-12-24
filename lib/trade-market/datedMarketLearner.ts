import {
  COMPLETED_MIN_SAMPLE,
  type CompletedTradeMarketValue,
} from './completedTradeObservations'

/**
 * THE TRADE MARKET, MEASURED ON THE DAY EACH TRADE HAPPENED (owner's call, 2026-11-22 — trade learning, step 2).
 *
 * The completed-trade market (`completedTradeObservations.ts`, `formatMarkets.ts`) reads what managers paid for a player
 * against what the chart says he is worth. It measured every trade against TODAY's chart. A 2025 trade of a player
 * whose value has since tripled then reads as a wild overpay for whatever he was traded for, and that old trade counts
 * as much as last week's.
 *
 * Here each trade is measured against the chart as it stood ON ITS DATE — the nearest daily capture on or before it,
 * within two weeks — and recorded as a RATIO: what the other side paid for him over his own value that day. A ratio
 * travels across time where an absolute value does not, so it is applied to today's value at the end. Recent trades
 * count more: each trade's weight halves every 90 days, and the published move is capped on the EFFECTIVE sample those
 * weights leave, so a pile of old trades cannot stand in for a few recent ones.
 *
 * ⚠ A TRADE WITH NO CAPTURE NEAR ITS DATE IS NOT MEASURED, never priced on a later chart under its date. Daily captures
 * began in 2026, so older trades fall outside this market until values for those seasons can be inferred from the
 * trades themselves — the next step.
 *
 * 🛑 THIS IS THE MARKET THAT PUBLISHES (2026-12-23, owner's go-ahead for "prices follow recent trades"). It ran in
 * shadow for a month. Measured on 3,275 later trades it had never seen (six cut-off dates, Oct 1 to Dec 10, 2026; a
 * trade's miss is how far apart its two sides price):
 *
 *     no trade data             miss 0.7564
 *     the today's-chart market  miss 0.7431   1.75% better (± 0.48)
 *     this market, old ±12 cap  miss 0.7433   1.73% better (± 0.35)   <- the cap, not the dating, was holding it back
 *     this market, as below     miss 0.7269   3.89% better (± 0.65)
 *     right sizes, wrong players              1.16% WORSE             <- the control: the gain is the players, not the size
 *
 * 🛑 THE DYNASTY HALF OF THAT TABLE WAS WRONG (found 2026-12-24). Both the learning and this test priced picks on the old
 * curve (a 1st = 950; the grade says about 2,900), so the test rewarded the very error it should have caught. Scored on
 * the prices the grade really uses, 1,904 later superflex trades:
 *
 *     as it shipped, picks on the old curve      8-9% WORSE than no trade data
 *     picks on the chart of the day (now)        level with no trade data (-0.4%, ± 0.8)
 *
 * The rule below is unchanged (halving or doubling the trust, or a tighter limit, measured level too); its input is
 * fixed. Redraft trades carry no picks and their results stand.
 *
 * What the first test said: nearly all of the gain is superflex dynasty (2,310 of the trades: +2.9% over the old market, ± 0.8). The other three
 * books are level with it inside their error bars, never measurably worse. It was ahead in all six periods.
 *
 * What the old market got wrong, and why "a 1st three months ago, a 3rd now" graded badly: it measured every trade on
 * TODAY's chart. A player whose price has fallen was traded, back then, for what he was worth back then, so against
 * today's price each of those trades reads as an overpay and the market pushed him UP: 367 of 608 players whose own
 * price fell 35% or more in 60 days. Measured on the day of each trade, that is 136 of 342.
 *
 * THREE THINGS CHANGED WITH THE SWITCH, all measured in the same run:
 *   - THE MOVE IS BELIEVED IN PROPORTION TO THE EVIDENCE, n / (n + 10), where n is the trades the recency weights
 *     leave. Five recent trades count for a third of what they measured, ten for half, thirty for three quarters.
 *     That replaces the 4 / 8 / 12% steps.
 *   - THE LIMIT IS ±40%, not ±12%. On the trades where a player's move was past 12%, letting it run was 5.3% closer
 *     (± 1.1); past 25%, 5.9% closer (± 1.4). No limit at all measured only 0.4 points better than 40, so 40 stays
 *     as the guard against one strange month.
 *   - THE BOOK IS CENTRED ON THE PLAYERS IT PUBLISHES (`datedCentreRatio`): the market as a whole does not move, only
 *     prices relative to each other. Without it the published median drifted as far as -3.3% in the smallest book,
 *     which the writer's centring gate refuses. Accuracy was the same with it (3.89 against 3.84).
 *
 * `TRADE_MARKET_LEARNER=current` goes back to the today's-chart market at the next recalculation. No other value does.
 *
 * PURE apart from nothing — every function here takes its inputs and returns its answer.
 */

export const TRADE_MARKET_LEARNER_ENV = 'TRADE_MARKET_LEARNER'
/** A trade's weight halves every this many days. */
export const DATED_HALF_LIFE_DAYS = 90
/** A trade is measured on a capture at most this many days before it, or not at all. */
export const DATED_MAX_CAPTURE_GAP_DAYS = 14
const DAY_MS = 24 * 60 * 60 * 1000
/** The most the dated market moves a chart value, whatever the evidence. See the header for the measurement. */
export const DATED_MAX_ADJUSTMENT = 40
/** A measured move is believed n / (n + this), n being the trades the recency weights leave. */
export const DATED_SHRINK_TRADES = 10

/** On unless `TRADE_MARKET_LEARNER=current`. A typo therefore leaves the measured-better market on, not off. */
export function datedLearnerLive(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env[TRADE_MARKET_LEARNER_ENV] ?? '').trim().toLowerCase() !== 'current'
}

/** 1 for a trade made now, ½ after one half-life, ¼ after two. 0 for a trade with no date or a future date. */
export function recencyWeight(tradeDate: Date | null, now: Date): number {
  if (!tradeDate) return 0
  const ageDays = (now.getTime() - tradeDate.getTime()) / DAY_MS
  if (!Number.isFinite(ageDays) || ageDays < -1) return 0
  return Math.pow(0.5, Math.max(0, ageDays) / DATED_HALF_LIFE_DAYS)
}

/**
 * A STRUCTURAL weight halves every two years, not every 90 days. A player's price moves week to week, so his market
 * wants recent trades; what a pick class, a contender's posture or a team's need is worth is far steadier, and a 90-day
 * half-life would throw away every season but the current one (the pick, posture and need learners use this).
 */
export const STRUCTURAL_HALF_LIFE_DAYS = 730

export function structuralWeight(tradeDate: Date | null, now: Date): number {
  if (!tradeDate) return 0
  const ageDays = (now.getTime() - tradeDate.getTime()) / DAY_MS
  if (!Number.isFinite(ageDays) || ageDays < -1) return 0
  return Math.pow(0.5, Math.max(0, ageDays) / STRUCTURAL_HALF_LIFE_DAYS)
}

/** The newest capture day (UTC midnight, ms) on or before the trade, within the gap; null when there is none. `days` ascending. */
export function captureDayFor(days: readonly number[], tradeDate: Date | null): number | null {
  if (!tradeDate) return null
  const t = tradeDate.getTime()
  let best: number | null = null
  for (const d of days) {
    if (d > t) break
    best = d
  }
  return best != null && t - best <= DATED_MAX_CAPTURE_GAP_DAYS * DAY_MS ? best : null
}

/** The value at which half the total weight lies on each side. */
export function weightedMedian(pairs: ReadonlyArray<{ value: number; weight: number }>): number | null {
  const usable = pairs.filter((p) => Number.isFinite(p.value) && p.weight > 0).sort((a, b) => a.value - b.value)
  const total = usable.reduce((s, p) => s + p.weight, 0)
  if (total <= 0) return null
  let run = 0
  for (const p of usable) {
    run += p.weight
    if (run >= total / 2) return p.value
  }
  return usable[usable.length - 1]!.value
}

/** How many equally weighted trades the evidence is worth: (Σw)² / Σw². Ten trades all a year old count for less than ten. */
export function effectiveSample(weights: readonly number[]): number {
  const sum = weights.reduce((s, w) => s + w, 0)
  const sq = weights.reduce((s, w) => s + w * w, 0)
  return sq > 0 ? (sum * sum) / sq : 0
}

export type DatedObservation = {
  transactionId: string
  /** What the other side paid for him, over his own value — both on the chart of the trade's date. */
  ratio: number
  weight: number
}

export type DatedGather = {
  byPlayer: Map<string, { name: string | null; position: string | null; baseValue: number; observations: DatedObservation[] }>
  tradesUsed: number
  /** Trades not measured here, by reason (`no_dated_chart`, `undated`, the attribution's own reasons). */
  skipped: Record<string, number>
}

export function emptyDatedGather(): DatedGather {
  return { byPlayer: new Map(), tradesUsed: 0, skipped: {} }
}

/**
 * The weighted median ratio for each quartile of today's value: what a player at THIS value normally fetches. The same
 * correction the current market makes (stars carry a premium, depth is discounted), on the dated ratios.
 */
export function datedTierBaselines(gather: DatedGather): (baseValue: number) => number {
  const rows: Array<{ base: number; ratio: number; weight: number }> = []
  for (const [, e] of gather.byPlayer) for (const o of e.observations) rows.push({ base: e.baseValue, ratio: o.ratio, weight: o.weight })
  if (rows.length === 0) return () => 1
  const sorted = [...rows].sort((a, b) => a.base - b.base)
  const cuts = [0.25, 0.5, 0.75].map((f) => sorted[Math.floor(f * (sorted.length - 1))]!.base)
  const indexOf = (base: number) => (base <= cuts[0]! ? 0 : base <= cuts[1]! ? 1 : base <= cuts[2]! ? 2 : 3)
  const buckets: Array<Array<{ value: number; weight: number }>> = [[], [], [], []]
  for (const r of sorted) buckets[indexOf(r.base)]!.push({ value: r.ratio, weight: r.weight })
  const medians = buckets.map((b) => weightedMedian(b) ?? 1)
  return (baseValue: number) => medians[indexOf(baseValue)] ?? 1
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

/** One trade, one vote, and only trades that carry weight: a player appears in a trade once, but guard a duplicated row. */
function usableObservations(observations: readonly DatedObservation[]): DatedObservation[] {
  const byTrade = new Map<string, DatedObservation>()
  for (const o of observations) if (!byTrade.has(o.transactionId)) byTrade.set(o.transactionId, o)
  return [...byTrade.values()].filter((o) => o.weight > 0 && Number.isFinite(o.ratio))
}

/**
 * What the book's published players fetch, as a group, over their tier baselines: the median of (his ratio / his
 * tier's ratio) across every player with enough trades to publish. Dividing it out leaves the median published move at
 * exactly zero, so a book says which players the market likes more or less than the chart, never that every player is
 * worth more or less. The tier baselines are medians over TRADES; the published players are the heavily traded ones,
 * which is why the two can disagree. 1 when nobody publishes. PURE.
 */
export function datedCentreRatio(gather: DatedGather, baselineFor: (baseValue: number) => number): number {
  const relative: number[] = []
  for (const [, e] of gather.byPlayer) {
    const obs = usableObservations(e.observations)
    if (obs.length < COMPLETED_MIN_SAMPLE || e.baseValue <= 0) continue
    const ratio = weightedMedian(obs.map((o) => ({ value: o.ratio, weight: o.weight })))
    const baseline = baselineFor(e.baseValue)
    if (ratio != null && ratio > 0 && baseline > 0) relative.push(ratio / baseline)
  }
  if (relative.length === 0) return 1
  relative.sort((a, b) => a - b)
  // The same index the writer's gate reads its median at (`Math.floor(n / 2)`), so the two always agree.
  return relative[Math.floor(relative.length / 2)]!
}

/** One player's dated market value, in the same shape the current market publishes. PURE. */
export function computeDatedTradeValue(input: {
  playerId: string
  playerName: string | null
  position: string | null
  /** Today's chart value — the dated ratio is applied to it. */
  baseValue: number
  observations: readonly DatedObservation[]
  tierBaselineRatio: number
  /** `datedCentreRatio` for the book. Omitted (one player on his own, a test) means 1. */
  centreRatio?: number
}): CompletedTradeMarketValue {
  const obs = usableObservations(input.observations)
  const sampleSize = obs.length
  const effective = effectiveSample(obs.map((o) => o.weight))
  const base = { playerId: input.playerId, playerName: input.playerName, position: input.position, baseValue: input.baseValue, sampleSize }
  const unpublished = (reason: string): CompletedTradeMarketValue => ({
    ...base, marketValue: input.baseValue, adjustmentPercent: 0, adjustmentPoints: 0, confidence: 0, direction: 'insufficient', published: false, reasons: [reason],
  })

  if (sampleSize < COMPLETED_MIN_SAMPLE) {
    return unpublished(`Only ${sampleSize} trade${sampleSize === 1 ? '' : 's'} measured on the chart of the day — not enough to move a price`)
  }
  const ratio = weightedMedian(obs.map((o) => ({ value: o.ratio, weight: o.weight })))
  if (ratio == null || input.baseValue <= 0) return unpublished('No usable measured value')

  const baseline = (input.tierBaselineRatio > 0 ? input.tierBaselineRatio : 1) * (input.centreRatio != null && input.centreRatio > 0 ? input.centreRatio : 1)
  const rawPercent = (ratio / baseline - 1) * 100
  // Believed in proportion to the evidence the WEIGHTS leave, not the raw count: 5 recent trades a third, 10 half, 30 three quarters.
  const trust = effective / (effective + DATED_SHRINK_TRADES)
  const believedPercent = rawPercent * trust
  const adjustmentPercent = Math.round(clamp(believedPercent, -DATED_MAX_ADJUSTMENT, DATED_MAX_ADJUSTMENT) * 10) / 10

  const ratios = obs.map((o) => o.ratio)
  const spread = ratios.length > 1 ? Math.max(...ratios) - Math.min(...ratios) : 0
  const confidence = clamp(Math.round(45 + 4 * effective - 12 * spread), 0, 100)
  const marketValue = Math.round(input.baseValue * (1 + adjustmentPercent / 100))
  const direction = adjustmentPercent > 0.5 ? 'rising' : adjustmentPercent < -0.5 ? 'falling' : 'stable'

  const reasons = [
    `${sampleSize} completed trades (worth about ${Math.round(effective)} recent ones — newer trades count more), each measured on the chart of its own day; ` +
      `the market paid a median ${Math.round(ratio * 100)}% of his value (players at this value normally fetch ${Math.round(baseline * 100)}%)`,
  ]
  reasons.push(`That is ${rawPercent > 0 ? '+' : ''}${Math.round(rawPercent)}% against the chart; evidence worth about ${Math.round(effective)} recent trades counts for ${Math.round(trust * 100)}% of it`)
  if (Math.abs(believedPercent) > DATED_MAX_ADJUSTMENT) reasons.push(`Move held at ±${DATED_MAX_ADJUSTMENT}%, the most trades may move a price`)

  return { ...base, marketValue, adjustmentPercent, adjustmentPoints: marketValue - input.baseValue, confidence, direction, published: true, reasons }
}

export type DatedBookComparison = {
  evaluated: number
  published: number
  tradesUsed: number
  medianAdjustment: number | null
  /** Players published by both: the median of |dated − current| adjustment, in points of percent. */
  medianGapPercent: number | null
  bothPublished: number
  onlyCurrent: number
  onlyDated: number
  skipped: Record<string, number>
}

/** The dated market for one book, and how far it sits from the current one. PURE. */
export function computeDatedBook(
  gather: DatedGather,
  current: readonly CompletedTradeMarketValue[],
): { values: CompletedTradeMarketValue[]; comparison: DatedBookComparison } {
  const baselineFor = datedTierBaselines(gather)
  const centreRatio = datedCentreRatio(gather, baselineFor)
  const values = [...gather.byPlayer.entries()].map(([playerId, e]) =>
    computeDatedTradeValue({ playerId, playerName: e.name, position: e.position, baseValue: e.baseValue, observations: e.observations, tierBaselineRatio: baselineFor(e.baseValue), centreRatio }),
  )
  const published = values.filter((v) => v.published)
  const adj = published.map((v) => v.adjustmentPercent).sort((a, b) => a - b)
  const cur = new Map(current.filter((v) => v.published).map((v) => [v.playerId, v]))
  const dat = new Map(published.map((v) => [v.playerId, v]))
  const gaps = [...dat.keys()].filter((id) => cur.has(id)).map((id) => Math.abs(dat.get(id)!.adjustmentPercent - cur.get(id)!.adjustmentPercent)).sort((a, b) => a - b)
  return {
    values,
    comparison: {
      evaluated: values.length,
      published: published.length,
      tradesUsed: gather.tradesUsed,
      medianAdjustment: adj.length ? adj[Math.floor(adj.length / 2)]! : null,
      medianGapPercent: gaps.length ? Math.round(gaps[Math.floor(gaps.length / 2)]! * 10) / 10 : null,
      bothPublished: gaps.length,
      onlyCurrent: [...cur.keys()].filter((id) => !dat.has(id)).length,
      onlyDated: [...dat.keys()].filter((id) => !cur.has(id)).length,
      skipped: gather.skipped,
    },
  }
}
