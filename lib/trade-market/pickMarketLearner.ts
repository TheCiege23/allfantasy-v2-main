import { REFERENCE_TEAMS } from '@/lib/pick-curve'
import { effectiveSample } from './datedMarketLearner'

/**
 * WHAT MANAGERS PAY FOR DRAFT PICKS, AGAINST THEIR LIST PRICE (owner's call, 2026-11-22 — trade learning, step 3).
 *
 * The grade prices a pick off the chart's own pick rows; the trades say whether managers agree. In a completed trade both
 * sides' players are priced on the chart OF THE TRADE'S DAY (`datedMarketLearner.ts`) and so are its picks
 * (`pickListPrice.ts`), so whatever the players and FAAB do not balance is what the picks really cost:
 *
 *     Σ (list price given − list price received) · m[round]  ≈  players received − players given  (+ FAAB received − given)
 *
 * one equation per trade, solved for one MULTIPLIER per round: 0.9 means managers pay 90% of the list price for it.
 *
 * 🛑 IT USED TO LEARN AGAINST ANOTHER LIST (until 2026-12-24). The multiplier was measured from `lib/pick-curve.ts` (a
 * 1st = 950) and applied to the chart (a 1st = about 2,900), so a published "×2" doubled a price that was already right.
 * It is now measured against the very price it is applied to. `pickListPrice.ts` says what the mismatch cost.
 *
 * ⚠ BY ROUND ONLY, no longer round AND how many drafts away. The chart already prices the wait (a 2028 1st is 18% under
 * a 2027 one), and measured against it the wait added nothing. Twelve thin classes could also put a 2029 pick above the
 * same 2028 one; one multiplier moves every season of a round alike, so it cannot.
 *
 * ⚠ HOW: weighted least squares, each equation divided by the trade's size (so a blockbuster does not drown ten small
 * trades), each trade weighted by age, Huber-reweighted (a lopsided trade cannot drag a round on its own), and pulled
 * toward ×1 by a prior worth {@link PICK_PRIOR_TRADES} trades, so a round with little evidence stays at its list price.
 * ⚠ A ROUND IS PUBLISHED ONLY ON ENOUGH EVIDENCE: an effective sample of at least {@link PICK_MIN_EFFECTIVE_SAMPLE}
 * trades, a multiplier within [½, 2], and rounds that stay in order. Even then a grade uses it only once it has come
 * closer than the list price on LATER trades (`holdoutCheck.ts`, `learnedInGrades.ts`).
 *
 * PURE.
 */

/** A round as the 12-team round it equals (a 4-team league's 3rd is a 12-team 1st, `lib/pick-curve.ts`): 1, 2, 3, 4 and later. */
export const PICK_ROUND_BUCKETS = [1, 2, 3, 4] as const
export type PickRoundBucket = (typeof PICK_ROUND_BUCKETS)[number]

/** The pull toward the list price holds each round with the weight of this many average trades. */
export const PICK_PRIOR_TRADES = 20
/** Below this effective sample a round keeps its list price. */
export const PICK_MIN_EFFECTIVE_SAMPLE = 30
/** Huber threshold on a trade's size-normalized residual. */
const HUBER_DELTA = 0.25
const IRLS_ROUNDS = 8
/** A multiplier outside [1 / this, this] is not published. */
const PICK_PLAUSIBLE_FACTOR = 2
/** The chart's closest neighbours are a 3rd and a 4th two drafts out, 16% apart; a step up past this could cross them. */
const PICK_MAX_STEP_UP = 1.15

/**
 * The rookie draft a trade on this date is waiting for. Rookie drafts are held May–August, so a trade from January to
 * July is waiting for this year's and one from August on for next year's. ⚠ Approximate at the August edge; a pick of
 * an earlier season than this is already drafted and the trade is not used.
 */
export function nextDraftYear(tradeDate: Date): number {
  const y = tradeDate.getUTCFullYear()
  return tradeDate.getUTCMonth() <= 6 ? y : y + 1
}

/** The 12-team round a pick equals, from its own league's size (mid-slot when the slot is unknown). */
export function equivalentRoundBucket(round: number, teams: number | null): PickRoundBucket {
  const t = teams != null && Number.isFinite(teams) && teams >= 2 ? teams : REFERENCE_TEAMS
  const overall = (Math.max(1, Math.round(round)) - 1) * t + (t + 1) / 2
  const rEquiv = (overall - (REFERENCE_TEAMS + 1) / 2) / REFERENCE_TEAMS + 1
  return Math.min(4, Math.max(1, Math.round(rEquiv))) as PickRoundBucket
}

export type ParsedPick = { season: number; round: number }

/** `{ season, round }` entries out of a stored pick column; null when any entry cannot be read. */
export function parsePicks(raw: unknown): ParsedPick[] | null {
  if (!Array.isArray(raw)) return []
  const out: ParsedPick[] = []
  for (const e of raw) {
    if (!e || typeof e !== 'object') return null
    const o = e as Record<string, unknown>
    const season = Number(o.season)
    const round = Number(o.round)
    if (!Number.isFinite(season) || season < 2000 || !Number.isFinite(round) || round < 1) return null
    out.push({ season, round })
  }
  return out
}

/** One trade's equation. `net[round]` = list price of that round's picks this side GAVE minus RECEIVED; `y` = what they had to make up. */
export type PickObservation = {
  transactionId: string
  net: Partial<Record<PickRoundBucket, number>>
  y: number
  /** The trade's size in chart units (all players both ways plus every pick's list price), for normalizing. */
  size: number
  weight: number
}

export type PickSkip = 'no_picks' | 'unparseable_pick' | 'pick_already_drafted' | 'pick_not_priced' | 'unpriced_player' | 'picks_cancel'

/**
 * One trade → its pick equation, from the row's own side. PURE.
 * `given`/`received` are the side's players' values on the trade's day; `faab*` its FAAB in the same units; `pickPrice`
 * each pick's list price that day.
 */
export function pickObservationFor(input: {
  transactionId: string
  tradeDate: Date
  teams: number | null
  picksGiven: unknown
  picksReceived: unknown
  pickPrice: (pick: ParsedPick) => number | null
  playersGivenValue: number
  playersReceivedValue: number
  faabGivenValue?: number
  faabReceivedValue?: number
  weight: number
}): PickObservation | PickSkip {
  const g = parsePicks(input.picksGiven)
  const r = parsePicks(input.picksReceived)
  if (g == null || r == null) return 'unparseable_pick'
  if (g.length === 0 && r.length === 0) return 'no_picks'
  const draft = nextDraftYear(input.tradeDate)
  const net: Partial<Record<PickRoundBucket, number>> = {}
  let pickSize = 0
  for (const [list, sign] of [[g, 1], [r, -1]] as const) {
    for (const p of list) {
      if (p.season < draft) return 'pick_already_drafted'
      const price = input.pickPrice(p)
      if (price == null || !(price > 0)) return 'pick_not_priced'
      const round = equivalentRoundBucket(p.round, input.teams)
      net[round] = (net[round] ?? 0) + sign * price
      pickSize += price
    }
  }
  for (const k of PICK_ROUND_BUCKETS) if (net[k] === 0) delete net[k]
  if (Object.keys(net).length === 0) return 'picks_cancel'
  const faabNet = (input.faabReceivedValue ?? 0) - (input.faabGivenValue ?? 0)
  const y = input.playersReceivedValue - input.playersGivenValue + faabNet
  const size = input.playersGivenValue + input.playersReceivedValue + pickSize
  if (!(size > 0)) return 'unpriced_player'
  return { transactionId: input.transactionId, net, y, size, weight: input.weight }
}

/** The equation's terms as [round, list price] pairs. */
const termsOf = (o: PickObservation): Array<[PickRoundBucket, number]> =>
  PICK_ROUND_BUCKETS.flatMap((r) => (o.net[r] ? [[r, o.net[r]!] as [PickRoundBucket, number]] : []))

/** How far a trade's picks, at these multipliers, land from what was paid for them, as a share of the trade's size. PURE. */
export function pickMiss(o: PickObservation, multiplierOf: (round: PickRoundBucket) => number): number {
  return Math.abs(o.y - termsOf(o).reduce((s, [r, list]) => s + list * multiplierOf(r), 0)) / o.size
}

/** Solve A·x = b for a small dense symmetric system (Gaussian elimination, partial pivoting). Null when singular. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length
  const M = A.map((row, i) => [...row, b[i]!])
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r
    if (Math.abs(M[p]![c]!) < 1e-12) return null
    ;[M[c], M[p]] = [M[p]!, M[c]!]
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = M[r]![c]! / M[c]![c]!
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!
    }
  }
  return M.map((row, i) => row[n]! / row[i]!)
}

export type PickRoundMarket = {
  round: PickRoundBucket
  /** What managers paid, as a share of the list price: 0.9 is 90% of it. */
  multiplier: number
  /** Effective number of trades that moved a pick of this round. */
  effectiveSample: number
  trades: number
  published: boolean
  note: string
}

export type PickMarket = {
  generatedAt: string
  tradesUsed: number
  classes: PickRoundMarket[]
}

/** The learned multipliers from one book's equations. PURE. */
export function computePickMarket(observations: readonly PickObservation[], now: Date): PickMarket {
  const rounds = PICK_ROUND_BUCKETS
  const n = rounds.length
  const idx = new Map<PickRoundBucket, number>(rounds.map((r, i) => [r, i]))
  const usable = observations.filter((o) => o.weight > 0 && o.size > 0)

  // The prior's strength: PICK_PRIOR_TRADES trades of average weight.
  const meanW = usable.length ? usable.reduce((s, o) => s + o.weight, 0) / usable.length : 1
  const lambda = PICK_PRIOR_TRADES * meanW
  // The squared coefficient of a typical trade that moved this round, so the pull weighs exactly that many of ITS trades.
  const tau = rounds.map((r) => {
    const touching = usable.filter((o) => (o.net[r] ?? 0) !== 0)
    return touching.length ? touching.reduce((s, o) => s + (o.net[r]! / o.size) ** 2, 0) / touching.length : 1
  })

  let x: number[] = rounds.map(() => 1)
  const robust = usable.map(() => 1)
  for (let it = 0; it < IRLS_ROUNDS; it++) {
    const A = Array.from({ length: n }, () => new Array<number>(n).fill(0))
    const b = new Array<number>(n).fill(0)
    usable.forEach((o, j) => {
      const w = o.weight * robust[j]!
      const row = new Array<number>(n).fill(0)
      for (const [r, list] of termsOf(o)) row[idx.get(r)!] = list / o.size
      const yy = o.y / o.size
      for (let a = 0; a < n; a++) {
        if (row[a] === 0) continue
        b[a]! += w * row[a]! * yy
        for (let c = 0; c < n; c++) if (row[c] !== 0) A[a]![c]! += w * row[a]! * row[c]!
      }
    })
    // Ridge toward the list price: + λ·τ·(m − 1)².
    for (let a = 0; a < n; a++) {
      A[a]![a]! += lambda * tau[a]!
      b[a]! += lambda * tau[a]!
    }
    const next = solve(A, b)
    if (!next) break
    x = next
    // Huber reweight on each trade's normalized residual.
    usable.forEach((o, j) => {
      const resid = pickMiss(o, (r) => x[idx.get(r)!]!)
      robust[j] = resid <= HUBER_DELTA ? 1 : HUBER_DELTA / resid
    })
  }

  const classes: PickRoundMarket[] = rounds.map((round, i) => {
    const touching = usable.filter((o) => (o.net[round] ?? 0) !== 0)
    const eff = Math.round(effectiveSample(touching.map((o) => o.weight)) * 10) / 10
    const multiplier = Math.round(x[i]! * 1000) / 1000
    const plausible = multiplier >= 1 / PICK_PLAUSIBLE_FACTOR && multiplier <= PICK_PLAUSIBLE_FACTOR
    const enough = eff >= PICK_MIN_EFFECTIVE_SAMPLE
    return {
      round, multiplier, effectiveSample: eff, trades: touching.length, published: plausible && enough,
      note: !enough
        ? `kept the list price: effective sample ${eff} < ${PICK_MIN_EFFECTIVE_SAMPLE}`
        : !plausible
          ? `kept the list price: measured ×${multiplier} is outside ×${1 / PICK_PLAUSIBLE_FACTOR} to ×${PICK_PLAUSIBLE_FACTOR}`
          : `measured on ${touching.length} trades (effective ${eff})`,
    }
  })
  /*
   * A LATER ROUND NEVER OVERTAKES AN EARLIER ONE. A multiplier that steps up past the round before it by more than the
   * chart leaves between them would grade a 4th above a 3rd. One of the two measurements is then noise and nothing here
   * says which, so the whole book keeps its list prices.
   */
  const used = (c: PickRoundMarket) => (c.published ? c.multiplier : 1)
  const crossed = classes.some((c, i) => i > 0 && used(c) > used(classes[i - 1]!) * PICK_MAX_STEP_UP)
  return {
    generatedAt: now.toISOString(),
    tradesUsed: usable.length,
    classes: crossed
      ? classes.map((c) => (c.published ? { ...c, published: false, note: 'kept the list price: a later round came out above an earlier one' } : c))
      : classes,
  }
}

/** One line per book, for the cron's warnings. */
export function describePickMarket(label: string, m: PickMarket): string {
  const pub = m.classes.filter((c) => c.published)
  const parts = pub.map((c) => `${c.round}${['st', 'nd', 'rd', 'th'][c.round - 1]} ×${c.multiplier}`)
  return `pick market ${label}: ${m.tradesUsed} trades, ${pub.length}/${m.classes.length} rounds measured against the list price${parts.length ? ` — ${parts.join(', ')}` : ''}`
}
