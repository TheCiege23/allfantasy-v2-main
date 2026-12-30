/**
 * A chance said the way people say it. "32.2%" claims a precision a simulation does not have; "about 1 in 3" is the
 * same number. `n of d`, with `over` / `under` for the two ends where a round fraction would overstate it.
 */
export type OddsWords = { n: number; d: number; end?: 'over' | 'under' }

export function oddsWords(pct: number): OddsWords {
  if (pct < 1) return { n: 1, d: 100, end: 'under' }
  if (pct > 95) return { n: 9, d: 10, end: 'over' }
  if (pct < 37.5) return { n: 1, d: Math.round(100 / pct) }
  if (pct >= 45 && pct < 55) return { n: 1, d: 2 }
  return { n: Math.min(9, Math.round(pct / 10)), d: 10 }
}
