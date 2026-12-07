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
  if (rules.sport === 'MLB') return {
    sport: 'MLB' as const, source: 'Rolling Insights MLB game logs', boxContractReady: false, launchReady: false,
    measured: [] as string[], derived: [] as string[], missing: [] as string[],
    blockers: [
      'Verify game identities and pre-pitch lineup locks for doubleheaders and makeups.',
      'Verify when an omitted MLB player line means no contribution.',
      'Verify a vendor correction from original and revised boxes, with a complete refresh after MLB’s scorer window.',
    ],
  }
  if (rules.sport === 'NHL') return {
    sport: 'NHL' as const, source: 'Rolling Insights NHL game boxes', boxContractReady: false, launchReady: false,
    measured: [] as string[], derived: [] as string[], missing: [] as string[],
    blockers: [
      'Verify live NHL game and player identities, including skaters and goaltenders.',
      'Verify tournament lineup edits and locks against actual puck drop.',
      'Verify complete game coverage and corrections from captured provider boxes.',
    ],
  }
  if (rules.sport === 'NCAAB') return {
    sport: 'NCAAB' as const, source: 'Rolling Insights college basketball game boxes', boxContractReady: false, launchReady: false,
    measured: [] as string[], derived: [] as string[], missing: [] as string[],
    blockers: [
      'Verify complete regular-season boxes and school and player identities.',
      'Verify lineup locks and reload final boxes after the correction window.',
    ],
  }
  if (rules.sport === 'NCAAF') return {
    sport: 'NCAAF' as const, source: 'CollegeFootballData game boxes', boxContractReady: false, launchReady: false,
    measured: [] as string[], derived: [] as string[], missing: [] as string[],
    blockers: [
      'Verify the complete regular-season schedule, game coverage, and student-athlete identities.',
      'Verify lineup locks at game time and official corrections on a live slate.',
    ],
  }
  if (rules.sport === 'SOCCER') return {
    sport: 'SOCCER' as const, source: 'Rolling Insights soccer schedule and game boxes', boxContractReady: false, launchReady: false,
    measured: [] as string[], derived: [] as string[], missing: [] as string[],
    blockers: [
      'Verify complete boxes and the correction window for the selected competition.',
      'Verify game-time lineup locks and real fixture moves before publishing live results.',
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
