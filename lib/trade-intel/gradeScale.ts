/**
 * The trade grade scale, on its own so both the realized grade and any
 * projection score on identical bands.
 *
 * Deliberately dependency-free — no 'server-only', no prisma, no fetch. The
 * grading service is server-only because it talks to providers and the database;
 * the scale itself is arithmetic, and a pure renderer (the email template) must
 * be able to reach it without dragging a server module into its import graph.
 *
 * Note that C spans -40 to 40, so a trade that has produced nothing lands mid-C.
 * That is why "no data" must be detected explicitly rather than read off the
 * letter — see hasNoSignal() in tradeGradeEmail.
 */

export type GradeLetter = 'A' | 'B' | 'C' | 'D' | 'F'

/** Cumulative net within this band of zero reads as a tie rather than a win. */
export const TIE_BAND = 60

export const GRADE_THRESHOLDS: { letter: GradeLetter; minAvgNetPerSeason: number | null }[] = [
  { letter: 'A', minAvgNetPerSeason: 100 },
  { letter: 'B', minAvgNetPerSeason: 40 },
  { letter: 'C', minAvgNetPerSeason: -40 },
  { letter: 'D', minAvgNetPerSeason: -100 },
  { letter: 'F', minAvgNetPerSeason: null },
]

export function letterFor(avgNetPerSeason: number): GradeLetter {
  if (avgNetPerSeason >= 100) return 'A'
  if (avgNetPerSeason >= 40) return 'B'
  if (avgNetPerSeason > -40) return 'C'
  if (avgNetPerSeason > -100) return 'D'
  return 'F'
}

/* ── Showing a realized grade ──────────────────────────────────────────────
 *
 * 🛑 THE BAND PROBLEM AT THE LAST STEP. The header above says why a letter is not safe to read
 * on its own; this is the other half — what a surface should PUT ON SCREEN once `hasNoSignal()`
 * has answered. It lives here, beside the bands that create the trap, so a new surface meets the
 * rule while it is choosing what to render rather than when someone reviews it.
 *
 * ⚠ A MARK, NOT A LETTER, AND NOT AN EMPTY STRING. A blank reads as a loading state or a bug; an
 * em-dash reads as "no verdict", which is what is true. The grade email settled on the same
 * treatment when this was first found.
 */

/** Shown in place of a letter when nothing has been credited to either side. */
export const NO_SIGNAL_MARK = '–'
const NO_SIGNAL_CAPTION = 'too early to grade'

/**
 * The mark and caption for one side of a completed trade.
 *
 * ⚠ `scored` IS NAMED FOR WHAT IS TRUE, NOT FOR THE ABSENCE. It is the caller's
 * `!hasNoSignal(trade)`. A parameter called `noSignal` is one negation away from being passed
 * backwards, and passed backwards this helper hides every real grade and prints a letter for
 * every empty one — failing silently in both directions at once.
 */
export function realizedGradeDisplay(args: {
  scored: boolean
  currentGrade: GradeLetter
  initialGrade: GradeLetter
  trend: 'improving' | 'worsening' | 'steady'
}): { mark: string; caption: string } {
  if (!args.scored) return { mark: NO_SIGNAL_MARK, caption: NO_SIGNAL_CAPTION }
  return {
    mark: args.currentGrade,
    caption: `initial ${args.initialGrade} · now ${args.currentGrade} · ${args.trend}`,
  }
}

/* ── Projected grades ──────────────────────────────────────────────────────
 *
 * ⚠ A PROJECTED GRADE IS NOT A REALIZED ONE AND MUST NOT USE THE BANDS ABOVE.
 * `GRADE_THRESHOLDS` are `avgNetPerSeason` — points a completed trade actually
 * produced. A deal a manager is still building has produced nothing, so running
 * it through `letterFor` would grade a market-value gap on a scale calibrated
 * for realized fantasy points. The two numbers are not in the same units and the
 * result would be arbitrary.
 *
 * So projections get their own function, in this file rather than beside the UI,
 * so nobody meets one without the other.
 */

/**
 * The signed gap, in whole percent of the larger side: + means the `give` side receives more.
 * (Moved here from lib/decision-os/trade/tradeGrade.ts, which re-exports it, on 2026-11-14.)
 *
 * ⚠ ROUNDED SYMMETRICALLY, AND THAT IS WHAT MAKES THE MIRROR EXACT. `Math.round` rounds a half UP,
 * so −9.5 became −9 (a C) while +9.5 became 10 (a B): the two managers in one offer, each graded
 * from their own side, could read "you C, them C" and "you B, them D". Rounding the magnitude and
 * restoring the sign makes grading the swapped deal and mirroring the grade the same operation.
 *
 * `gapScale` is the least the gap may be measured against, for values counted ABOVE a free agent: there the
 * larger side can be nearly nothing, and a share of nearly nothing is not a size (`typicalStarterValue`).
 * The same number for both sides, so the mirror stays exact.
 */
export function signedGapPct(giveValue: number, getValue: number, gapScale = 0): number {
  const raw = ((getValue - giveValue) / Math.max(giveValue, getValue, gapScale, 1)) * 100
  return raw < 0 ? -Math.round(-raw) : Math.round(raw)
}

/** Value gap, as a percentage, inside which a deal reads as even. */
export const PROJECTED_EVEN_BAND = 10
export const PROJECTED_STRONG_BAND = 25

/**
 * A letter for a deal that has not happened yet.
 *
 * `percentDiff` is the console's own figure, signed from the VIEWER's side:
 * positive means they are receiving more value than they send.
 *
 * ⚠ RETURNS NULL WITHOUT SIGNAL, AND THAT IS THE POINT. `gradeScale`'s own
 * header warns that C spans a wide band, so a trade nobody can price lands
 * mid-C and reads identically to a genuinely even one. Rather than trusting a
 * caller to remember that, this refuses to produce a letter at all when the
 * deal could not be priced — a missing badge is unmistakable in a way a C is
 * not.
 */
export function projectedLetterFor(args: {
  percentDiff: number | null
  /** False when the deal is unpriced or the analyzer reported it degraded. */
  hasSignal: boolean
}): GradeLetter | null {
  if (!args.hasSignal) return null
  const d = args.percentDiff
  if (d == null || !Number.isFinite(d)) return null

  if (d >= PROJECTED_STRONG_BAND) return 'A'
  if (d >= PROJECTED_EVEN_BAND) return 'B'
  if (d > -PROJECTED_EVEN_BAND) return 'C'
  if (d > -PROJECTED_STRONG_BAND) return 'D'
  return 'F'
}
