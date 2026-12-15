import { resolveLeagueScoringRules } from '@/lib/redraft/leagueScoringRules'

export function object(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

const fields = {
  ppr: 'rec', interceptionThrown: 'pass_int', passingYards: 'pass_yds',
  rushingYards: 'rush_yds', receivingYards: 'rec_yds', passingTouchdown: 'pass_td',
  rushingTouchdown: 'rush_td', receivingTouchdown: 'rec_td', fumbleLost: 'fum_lost',
} as const

export type ScoringDifference = { field: keyof typeof fields; stored: number; effective: number }

// Only compare two explicit, numeric rules. A missing panel is not evidence
// of a disagreement with the sport's defaults. Never copy values between stores.
export function nflScoringDifferences(settings: unknown, season: number) {
  const data = object(settings)
  const stored = object(object(data.scoringSettings).rules)
  const panel = object(object(data.nfl_scoring_config).rules)
  const overrides = object(object(data.sportConfig).categoryPoints)
  const differences: ScoringDifference[] = []
  if (!Object.keys(stored).length || !(Object.keys(panel).length || Object.keys(overrides).length)) return differences
  const rules = resolveLeagueScoringRules({ sport: 'NFL', settings, season })
  if (!rules) return differences
  for (const field of Object.keys(fields) as (keyof typeof fields)[]) {
    const value = stored[field]
    const effective = rules.overrides[fields[field]]
    if (typeof value === 'number' && Number.isFinite(value) && Number.isFinite(effective) && value !== effective) {
      differences.push({ field, stored: value, effective })
    }
  }
  return differences
}
