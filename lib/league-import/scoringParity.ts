/**
 * Compares a provider's scoring weights with what AllFantasy stored, separating harmless
 * floating-point representation noise from differences that can change a score.
 *
 * Why a threshold and not equality: Sleeper sends decimal weights as float32-rounded doubles
 * (`rush_yd: 0.10000000149011612` for "0.1 per yard"), and on 2026-12-14 staging stored
 * `0.1000000014901161` for four AFC Dreaming keys, a 1.4e-17 difference. Equality calls that a
 * mismatch; it cannot change any score.
 *
 * The threshold is derived, not guessed: a weight difference is MATERIAL when, over a generous
 * single-player season volume (MAX_STAT_VOLUME units, e.g. 10,000 yards), it moves the score by
 * at least half a display hundredth (0.005), the smallest change that can flip a 2-decimal score.
 * That is 5e-7. Float32 noise (~1.5e-9) and double round-off (~1e-17) both sit far below it.
 */
export const MAX_STAT_VOLUME = 10_000
export const MATERIAL_WEIGHT_DELTA = 0.005 / MAX_STAT_VOLUME

export type ScoringParity = {
  /** Same value within representation noise. */
  matched: string[]
  /** Numerically different but immaterial; listed so it is visible, never silently dropped. */
  representation: { key: string; provider: number; stored: number; delta: number }[]
  /** Can change a score. */
  material: { key: string; provider: number; stored: number; delta: number }[]
  /** Provider has the key, AllFantasy does not. Absence is never treated as zero. */
  missing: string[]
  /** AllFantasy has a key the provider does not. */
  extra: string[]
  /** Present on either side but not a finite number. */
  invalid: string[]
}

const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN)

export function compareScoringWeights(
  provider: Record<string, unknown>,
  stored: Record<string, unknown>,
): ScoringParity {
  const out: ScoringParity = { matched: [], representation: [], material: [], missing: [], extra: [], invalid: [] }
  for (const key of Object.keys(provider).sort()) {
    if (!Object.prototype.hasOwnProperty.call(stored, key)) {
      out.missing.push(key)
      continue
    }
    const p = num(provider[key])
    const s = num(stored[key])
    if (!Number.isFinite(p) || !Number.isFinite(s)) {
      out.invalid.push(key)
      continue
    }
    const delta = Math.abs(p - s)
    if (delta === 0) out.matched.push(key)
    else if (delta < MATERIAL_WEIGHT_DELTA) out.representation.push({ key, provider: p, stored: s, delta })
    else out.material.push({ key, provider: p, stored: s, delta })
  }
  for (const key of Object.keys(stored).sort()) {
    if (!Object.prototype.hasOwnProperty.call(provider, key)) out.extra.push(key)
  }
  return out
}

/** True when every provider weight is present and none differs materially. */
export function hasScoringParity(p: ScoringParity) {
  return !p.material.length && !p.missing.length && !p.invalid.length
}
