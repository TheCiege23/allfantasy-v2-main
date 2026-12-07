import { expect, it } from 'vitest'
import { defaultSeasonRules } from '@/lib/tournament/seasonRules'
import { assessSeasonScoringSourceReadiness } from '@/lib/tournament/seasonScoringSourceReadiness'

it('shows the NBA default foul gap without treating configured box fields as a live feed', () => {
  const report = assessSeasonScoringSourceReadiness(defaultSeasonRules('NBA', 'nba_points'))
  expect(report).toMatchObject({ source: 'Rolling Insights NBA box', boxContractReady: false, launchReady: false, missing: ['technical_foul', 'flagrant_foul'] })
  expect(report.derived).toContain('fifty_plus_points_bonus')
})

it('keeps activation blocked even when a custom NBA ruleset uses only measured box stats', () => {
  const rules = defaultSeasonRules('NBA', 'nba_points')
  rules.weights = rules.weights.filter(w => w.statKey !== 'technical_foul' && w.statKey !== 'flagrant_foul')
  const report = assessSeasonScoringSourceReadiness(rules)
  expect(report).toMatchObject({ boxContractReady: true, launchReady: false, missing: [] })
  expect(report.blockers).toContain('Actual game starts and complete correction-window refreshes still need a trusted worker.')
})

it('does not imply that NFL game-level scoring is certified', () => {
  const report = assessSeasonScoringSourceReadiness(defaultSeasonRules('NFL', 'ppr'))
  expect(report).toMatchObject({ sport: 'NFL', source: 'NFL weekly projections', boxContractReady: false, launchReady: false })
  expect(report.blockers).toEqual([
    expect.stringContaining('game-level stats'),
    expect.stringContaining('Actual kickoff'),
    expect.stringContaining('correction window'),
  ])
})

it('identifies NHL and keeps live publication gated after a synthetic rehearsal', () => {
  const report = assessSeasonScoringSourceReadiness(defaultSeasonRules('NHL', 'standard'))
  expect(report).toMatchObject({ sport: 'NHL', source: 'Rolling Insights NHL game boxes', boxContractReady: false, launchReady: false })
  expect(report.blockers).toContain('Verify tournament lineup edits and locks against actual puck drop.')
})
