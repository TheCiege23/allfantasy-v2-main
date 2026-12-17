/**
 * ChampionshipOddsCalculator
 *
 * For each simulated season, takes top playoffSpots teams and runs a single-elimination
 * bracket (by seed), using team strength to determine win probability each round.
 * Aggregates championship win rate per team.
 */

import type { SimulatedStanding } from './types'

function randomNormal(mean: number, stdDev: number): number {
  const u = 1 - Math.random()
  const v = Math.random()
  return mean + stdDev * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

interface ChampionshipOddsInput {
  simulationResults: SimulatedStanding[][]
  playoffSpots: number
  teamProjections: Map<string, { mean: number; stdDev: number }>
  /** The team strengths each simulation was played with, in the same order as `simulationResults`. */
  strengthsBySimulation?: Array<Map<string, { mean: number; stdDev: number }>>
}

/**
 * Seeds in bracket order, with a rest for every place past the field: 6 teams give
 * 1-rest, 4v5, 2-rest, 3v6, so seeds 1 and 2 play one game fewer.
 */
export function bracketSlots(playoffSpots: number): Array<number | null> {
  let slots = [1]
  while (slots.length < playoffSpots) {
    const size = slots.length * 2
    slots = slots.flatMap((seed) => [seed, size + 1 - seed])
  }
  return slots.map((seed) => (seed <= playoffSpots ? seed : null))
}

function playBracket(
  seeds: Array<string | null>,
  teamProjections: Map<string, { mean: number; stdDev: number }>
): string | null {
  const score = (teamId: string) => {
    const p = teamProjections.get(teamId) ?? { mean: 100, stdDev: 15 }
    return randomNormal(p.mean, p.stdDev)
  }
  let round = seeds
  while (round.length > 1) {
    const next: Array<string | null> = []
    for (let i = 0; i < round.length; i += 2) {
      const a = round[i]
      const b = round[i + 1]
      next.push(a && b ? (score(a) >= score(b) ? a : b) : a ?? b)
    }
    round = next
  }
  return round[0] ?? null
}

export function calculateChampionshipOdds(input: ChampionshipOddsInput): Map<string, number> {
  const { simulationResults, playoffSpots, teamProjections, strengthsBySimulation } = input
  const champCount = new Map<string, number>()
  const nSim = simulationResults.length
  if (nSim === 0) return champCount

  const slots = bracketSlots(playoffSpots)
  for (const [i, standing] of simulationResults.entries()) {
    const teamBySeed = new Map(standing.map((r) => [r.seed, r.teamId]))
    const seeds = slots.map((seed) => (seed === null ? null : teamBySeed.get(seed) ?? null))
    const winner = playBracket(seeds, strengthsBySimulation?.[i] ?? teamProjections)
    if (winner) champCount.set(winner, (champCount.get(winner) ?? 0) + 1)
  }

  return champCount
}
