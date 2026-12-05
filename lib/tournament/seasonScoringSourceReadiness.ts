import type { SeasonRules } from './seasonRules'
import { assessSeasonRiNbaCoverage } from './seasonStatAdapter'

/** Frozen-rule source coverage only. A configured API key is not proof of live scoring readiness. */
export function assessSeasonScoringSourceReadiness(rules: SeasonRules) {
  if (rules.sport === 'NFL') return {
    sport: 'NFL' as const, source: 'NFL weekly projections', boxContractReady: false, launchReady: false,
    measured: [] as string[], derived: [] as string[], missing: [] as string[],
    blockers: [
      'Official scoring needs complete game-level stats, including confirmed inactive and zero-stat outcomes.',
      'Actual kickoff evidence must place each lineup lock before play starts.',
      'Official scoring needs a verified refresh after the correction window, including rescheduled games.',
    ],
  }
  const coverage = assessSeasonRiNbaCoverage(rules)
  const missing = [...coverage.needsOtherFeed, ...coverage.unsupported]
  const blockers = [
    ...(coverage.needsOtherFeed.length ? ['Player-level evidence for enabled technical/flagrant foul penalties is not yet certified.'] : []),
    ...(coverage.unsupported.length ? ['Custom weighted stats without a measured provider mapping still need an evidence source.'] : []),
    'Actual game starts and complete correction-window refreshes still need a trusted worker.',
  ]
  return {
    sport: 'NBA' as const, source: 'Rolling Insights NBA box', boxContractReady: missing.length === 0, launchReady: false,
    measured: coverage.measured, derived: coverage.derived, missing, blockers,
  }
}
