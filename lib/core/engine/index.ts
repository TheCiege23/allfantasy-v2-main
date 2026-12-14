import { rescore, teamScoreDistribution, type Projection, type Scoring, type Slots } from './scoring'
import { simulateSeason, type Season, type Team } from './season'
export * from './scoring'
export * from './season'

// Use the same seed and calendar on both sides of a proposed roster move.
export function forecastRosters(input: Omit<Season, 'teams'> & {
  teams: (Omit<Team, 'weekly'> & { rosters: Projection[][] })[]
  slots: Slots
  scoring: Scoring
  stackCorrelation?: number
}, seed: number, iterations = 10_000) {
  const teams = input.teams.map(({ rosters, ...team }) => ({
    ...team,
    weekly: rosters.map(players => teamScoreDistribution(
      rescore(input.scoring, players), input.slots, input.stackCorrelation)),
  }))
  return simulateSeason({ ...input, teams }, seed, iterations)
}
