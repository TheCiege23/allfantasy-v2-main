const HISTORY = 'commissionerScoringHistory'
const SCORING_KEYS = ['sportConfig', 'category_ids', 'nfl_scoring_config', 'positionPremium'] as const

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function keepPriorCommissionerScoring(settings: unknown, next: Record<string, unknown>, fromSeason: number) {
  const base = record(settings)
  const history = Array.isArray(base[HISTORY]) ? base[HISTORY] as unknown[] : []
  if (history.some((row) => record(row).fromSeason === fromSeason)) {
    return { ...next, [HISTORY]: history.map((row) => {
      const entry = record(row)
      if (entry.fromSeason !== fromSeason) return row
      const prior = record(entry.prior)
      return Object.hasOwn(prior, 'positionPremium') ? row
        : { ...entry, prior: { ...prior, positionPremium: base.positionPremium ?? null } }
    }) }
  }
  const prior = Object.fromEntries(SCORING_KEYS.map((key) => [key, base[key] ?? null]))
  return { ...next, [HISTORY]: [...history, { fromSeason, prior }] }
}

/** Rerunning a sealed result keeps the rules of its own season. */
export function commissionerScoringForSeason<T>(settings: T, season?: number | null): T {
  if (season == null) return settings
  const base = record(settings)
  const raw = base[HISTORY]
  if (!Array.isArray(raw)) return settings
  const following = raw.map(record)
    .filter((row): row is { fromSeason: number; prior: unknown } => typeof row.fromSeason === 'number' && row.fromSeason > season)
    .sort((a, b) => a.fromSeason - b.fromSeason)[0]
  if (!following) return settings
  const prior = record(following.prior)
  return { ...base, ...Object.fromEntries(SCORING_KEYS.filter((key) => key !== 'positionPremium' || Object.hasOwn(prior, key)).map((key) => [key, prior[key] ?? null])) } as T
}
