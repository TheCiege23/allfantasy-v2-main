/**
 * The ONE conversion from waiver dollars to the app's 0–10000 trade-value scale.
 *
 * 🛑 THIS FILE EXISTS BECAUSE THERE WERE THREE OF THEM, AND THEY DISAGREED BY 28×.
 * Measured 2026-09-11, $10 of FAAB out of a $100 budget priced as:
 *
 *   /api/trade-evaluator             10   raw dollars added straight to a composite
 *                                         total whose players sit in the thousands —
 *                                         so FAAB was, in effect, worth nothing there
 *   lib/trade-value-console          280   round(amount / budget × 2800)
 *   lib/trade-value (canonical)      180   amount × 18, budget-blind
 *
 * All three feed the same 0–10000 FantasyCalc-convention scale, so the scale was never
 * the disagreement — the conversion was. Every caller now routes through this module.
 *
 * ── The formula ───────────────────────────────────────────────────────────────
 *   value = min(amount / budget, 1) × FAAB_FULL_BUDGET_VALUE
 *
 * It is BUDGET-RELATIVE on purpose: $10 is a tenth of a standard $100 budget and a
 * hundredth of a $1000 one, and pricing both at 180 says the two are the same asset.
 *
 * `FAAB_FULL_BUDGET_VALUE` is set so that this is byte-identical to the canonical
 * engine's previous `amount × 18` at the $100 budget — the Sleeper default, the
 * `League.waiverBudget` default, and the overwhelming majority of leagues here. The
 * calibration that was already in production is preserved; what changes is that a
 * league which is NOT on $100 stops being priced as though it were.
 *
 * ⚠ THIS IS STILL LINEAR, AND FAAB IS NOT A LINEAR ASSET. The last $10 of a budget in
 * week 12 is worth more than the first $10 in week 1, and $10 is worth more when every
 * rival is also broke. Modelling that needs the remaining-budget distribution, the
 * waiver pool, the week and the format — it is a marginal-option problem, not a
 * multiplier. Deliberately NOT attempted here: the defect being fixed is that three
 * call paths disagreed about units, and a better curve installed in one of them would
 * have recreated exactly that. Replace the body, keep the single definition site.
 */

/**
 * What an ENTIRE waiver budget is worth on the 0–10000 trade scale.
 *
 * 1800 ≈ a low-end startable flex piece. A whole budget is a real asset and not a
 * cornerstone one, which is the intent the previous constants encoded and which this
 * preserves at the default budget.
 */
export const FAAB_FULL_BUDGET_VALUE = 1800

/**
 * The budget assumed when a caller cannot tell us the real one.
 *
 * ⚠ A DEFAULT, NOT A MEASUREMENT — and it agrees with `League.waiverBudget`'s own
 * `@default(100)`, so a row that was never explicitly set prices the same either way.
 * A caller that KNOWS the budget must pass it; the point of this parameter is that the
 * fallback is visible in one place instead of being baked into three formulas.
 */
const FAAB_DEFAULT_BUDGET = 100

/**
 * Value per dollar AT THE DEFAULT BUDGET ONLY — 18, the canonical engine's historical
 * constant, kept so the relationship to the old behaviour stays legible and testable.
 *
 * ⚠ DO NOT MULTIPLY BY THIS. It is only the per-dollar rate for a $100 league; use
 * `normalizedFaabValue`, which knows the league's actual budget.
 */
export const FAAB_VALUE_PER_DOLLAR = FAAB_FULL_BUDGET_VALUE / FAAB_DEFAULT_BUDGET

/**
 * Waiver dollars → the 0–10000 trade-value scale.
 *
 * @param amount  FAAB dollars changing hands. Non-finite or negative ⇒ 0.
 * @param budget  The league's FULL season waiver budget, not the remaining balance.
 *                Non-finite or non-positive ⇒ `FAAB_DEFAULT_BUDGET`.
 *
 * Capped at one full budget: a manager cannot trade away more FAAB than a budget, so a
 * larger `amount` is a bad input rather than a bigger asset. (The previous canonical
 * form clamped at 10000 instead, which let a nonsense $600 register as a cornerstone
 * player.)
 */
export function normalizedFaabValue(
  amount: number | null | undefined,
  budget?: number | null,
): number {
  return situationalFaabValue({ amount, originalBudget: budget }).value
}

/** What a league's FAAB is buying into right now: every team's balance, and the season left to spend it in. */
export type LeagueFaabState = {
  /** Each team's remaining FAAB (live teams only — a chopped or dissolved roster spends nothing). */
  balances: readonly number[]
  /** Regular-season weeks FAAB bought now can still be used in. */
  weeksLeft: number
  /** Regular-season weeks in all. */
  seasonWeeks: number
  /** How good this league's free agents are against a standard league's (`waiverWire`). Absent = not known, and unmoved. */
  wire?: WaiverWire | null
}

/** Players a standard 12-team league holds, by sport: what "the usual waiver wire" is measured from. */
const STANDARD_HELD: Record<string, number> = { NFL: 180, NFL_DYNASTY: 300, NBA: 156, NHL: 228, MLB: 300, NCAAB: 156, NCAAF: 216, SOCCER: 180 }
/** A deep league's wire is thin, never worthless; a shallow one's is better, never a second roster. */
const WIRE_FLOOR = 0.25
const WIRE_CEILING = 1.25

export type WaiverWire = { held: number; strength: number }

/**
 * What FAAB can buy depends on who is left to buy (2026-12-22). Measured on our own leagues: an NFL league holds
 * anywhere from about 160 players to 670, and on the dynasty chart the best player nobody holds is worth over 1,000
 * in the first and under 50 in the second. Yet $10 was worth the same in both. The players a league already holds are
 * a fact on file for every sport and platform, so the strength of its wire is the standard league's count over its own.
 *
 * Null when the league holds under half the standard: it has not drafted yet, so its wire says nothing.
 */
export function waiverWire(held: number, sport: string | null | undefined, dynastyBook = false): WaiverWire | null {
  const key = String(sport ?? '').trim().toUpperCase()
  const standard = STANDARD_HELD[key === 'NFL' && dynastyBook ? 'NFL_DYNASTY' : key]
  if (!standard || !Number.isFinite(held) || held < standard / 2) return null
  return { held, strength: Math.max(WIRE_FLOOR, Math.min(WIRE_CEILING, standard / held)) }
}

/** The fact behind the wire's move, or nothing when it moved the price by less than 5%. */
export function waiverWireNote(wire: WaiverWire | null | undefined): string {
  const pct = wire ? Math.round(Math.abs(wire.strength - 1) * 100) : 0
  if (!wire || pct < 5) return ''
  const held = wire.held.toLocaleString('en-US')
  return wire.strength < 1
    ? ` This league already holds ${held} players, so its waiver wire is thin and FAAB counts ${pct}% less.`
    : ` This league holds only ${held} players, so better free agents are left and FAAB counts ${pct}% more.`
}

/** What a grade on the NFL chart says about the FAAB in it. */
export function leagueFaabNote(state: LeagueFaabState): string {
  if (state.weeksLeft <= 0) return 'The regular season is over, so FAAB buys nothing more this year.'
  const share = state.balances.length ? 'its share of the FAAB this league still holds' : 'its share of one season budget'
  return `FAAB is worth ${share}, with ${state.weeksLeft} of ${state.seasonWeeks} weeks left to spend it.${waiverWireNote(state.wire)}`
}

/**
 * FAAB at its PURCHASING POWER in this league, this week (Guap, 2026-10-11 — the rule the guillotine grade
 * already uses, for every other league): its share of the FAAB the league still holds, times what the
 * waiver wire has left to give this season.
 *
 *   value = 1800 × amount ÷ (the league's average remaining FAAB) × (weeks left ÷ season weeks) × the wire
 *
 * ANCHORED TO THE LINEAR FORMULA, so it moves nothing it should not: in week 1, with every team holding the
 * full budget, it IS `normalizedFaabValue` — the whole wire's worth is 1800 per team's budget then, and a
 * dollar's share of it is a dollar's share of the budget. From there two things move it, both measured
 * from the league's own rows rather than tuned:
 *
 *   - THE LEAGUE SPENDS DOWN → each dollar is a bigger share of the buying power left. $10 when the
 *     average team holds $20 is half a team's bids; $10 of a $100 budget nobody has touched is a tenth.
 *   - THE SEASON RUNS OUT → unspent FAAB buys nothing after the last regular-season week, so the wire it
 *     can still buy shrinks with the weeks left.
 *
 * Capped at the whole wire (the amount cannot buy more than every dollar left). Null when the state cannot
 * say anything — no balances, or no season length — and the caller keeps `normalizedFaabValue`.
 */
export function leagueFaabValue(
  amount: number | null | undefined,
  state: LeagueFaabState | null | undefined,
): number | null {
  if (!state) return null
  const balances = state.balances.filter((b) => Number.isFinite(b) && b >= 0)
  const weeks = finiteOrNull(state.seasonWeeks)
  const left = finiteOrNull(state.weeksLeft)
  if (balances.length === 0 || weeks == null || weeks <= 0 || left == null) return null
  const total = balances.reduce((s, b) => s + b, 0)
  if (!(total > 0)) return null
  const amt = Math.max(0, finiteOrNull(amount) ?? 0)
  const share = Math.min(amt / total, 1)
  const time = Math.max(0, Math.min(1, left / weeks))
  // The whole wire's worth now: one full budget's value per team, scaled to the season left.
  return Math.round(share * FAAB_FULL_BUDGET_VALUE * balances.length * time * (state.wire?.strength ?? 1))
}

/** The same rule when the league's balances are not on file: a share of ONE budget, for the season left, on its wire. */
export function budgetShareFaabValue(amount: number | null | undefined, budget: number | null | undefined, state: LeagueFaabState | null | undefined): number {
  const whole = normalizedFaabValue(amount, budget)
  if (!state || !(state.seasonWeeks > 0)) return whole
  return Math.round(whole * Math.max(0, Math.min(1, state.weeksLeft / state.seasonWeeks)) * (state.wire?.strength ?? 1))
}

export interface SituationalFaabInput {
  amount: number | null | undefined
  originalBudget?: number | null
  senderRemaining?: number | null
  receiverRemaining?: number | null
  opponentRemaining?: readonly number[] | null
  currentWeek?: number | null
  regularSeasonWeeks?: number | null
  waiverPoolStrength?: number | null
  rollover?: boolean | null
}

interface SituationalFaabResult {
  value: number
  baseValue: number
  multiplier: number
  factors: { scarcity: number; timing: number; waiverPool: number; rollover: number }
  basis: string[]
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * Prices the option value of FAAB when league state is available. With only amount/budget it is
 * exactly backward compatible with the original linear conversion.
 */
export function situationalFaabValue(input: SituationalFaabInput): SituationalFaabResult {
  const amount = finiteOrNull(input.amount)
  const budget = finiteOrNull(input.originalBudget)
  const amt = Number.isFinite(amount as number) ? Math.max(0, amount as number) : 0
  const rawBudget = Number.isFinite(budget as number) ? (budget as number) : Number.NaN
  const effectiveBudget = rawBudget > 0 ? rawBudget : FAAB_DEFAULT_BUDGET
  const share = Math.min(amt / effectiveBudget, 1)
  const baseValue = Math.round(share * FAAB_FULL_BUDGET_VALUE)

  const rivals = (input.opponentRemaining ?? []).filter((v) => Number.isFinite(v) && v >= 0)
  const receiver = finiteOrNull(input.receiverRemaining)
  const medianRival = rivals.length
    ? [...rivals].sort((a, b) => a - b)[Math.floor(rivals.length / 2)]!
    : null
  // Dollars become more strategically useful when the receiver can move above the typical rival.
  const scarcity = receiver != null && medianRival != null
    ? Math.max(0.85, Math.min(1.2, 1 + ((receiver + amt - medianRival) / effectiveBudget) * 0.25))
    : 1

  const week = finiteOrNull(input.currentWeek)
  const weeks = finiteOrNull(input.regularSeasonWeeks)
  // Late-season dollars have fewer opportunities, but slightly more leverage per successful claim.
  const timing = week != null && weeks != null && weeks > 0
    ? Math.max(0.82, Math.min(1.08, 1.08 - (week / weeks) * 0.2))
    : 1
  const pool = finiteOrNull(input.waiverPoolStrength)
  const waiverPool = pool == null ? 1 : Math.max(0.8, Math.min(1.2, 0.8 + pool * 0.4))
  const rollover = input.rollover == null ? 1 : input.rollover ? 1.08 : 1
  const multiplier = scarcity * timing * waiverPool * rollover
  const value = Math.max(0, Math.min(FAAB_FULL_BUDGET_VALUE, Math.round(baseValue * multiplier)))
  const basis = [
    `${amt} of ${effectiveBudget} league FAAB`,
    ...(scarcity !== 1 ? ['remaining-budget leverage'] : []),
    ...(timing !== 1 ? ['season timing'] : []),
    ...(waiverPool !== 1 ? ['waiver-pool quality'] : []),
    ...(rollover !== 1 ? ['budget rollover'] : []),
  ]
  return { value, baseValue, multiplier, factors: { scarcity, timing, waiverPool, rollover }, basis }
}
