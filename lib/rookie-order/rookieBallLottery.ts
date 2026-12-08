import type { WeightedLotteryResult } from '@/lib/draft-lottery/types'

const CLASSIC_WEIGHTS = [14, 14, 14, 12.5, 10.5, 9, 7.5, 6, 4.5, 3, 2, 1.5, 1, 0.5]
export const ROOKIE_LOTTERY_PICKS = 4

type Team = { rosterId: string; displayName: string }

function ballCombinations(): number[][] {
  const combos: number[][] = []
  for (let a = 1; a <= 11; a++) {
    for (let b = a + 1; b <= 12; b++) {
      for (let c = b + 1; c <= 13; c++) {
        for (let d = c + 1; d <= 14; d++) combos.push([a, b, c, d])
      }
    }
  }
  return combos.slice(0, 1000)
}

const combinations = ballCombinations()

/** Allocate 1,000 numbered combinations to the worst 14 eligible teams, in standings order. */
export function rookieBallOdds(eligible: readonly Team[]): WeightedLotteryResult['oddsSnapshot'] {
  const pool = eligible.slice(0, CLASSIC_WEIGHTS.length)
  const weights = CLASSIC_WEIGHTS.slice(0, pool.length)
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  let running = 0
  let assigned = 0
  return pool.map((team, index) => {
    running += weights[index]
    const next = Math.round(1000 * running / total)
    const weight = next - assigned
    assigned = next
    return { rosterId: team.rosterId, weight, oddsPercent: weight / 10 }
  })
}

export function drawRookieBalls(
  eligible: readonly Team[],
  playoff: readonly Team[],
  randomIndex: (maxExclusive: number) => number,
  runAt: string,
): WeightedLotteryResult {
  const oddsSnapshot = rookieBallOdds(eligible)
  const names = new Map(eligible.map((team) => [team.rosterId, team.displayName]))
  let offset = 0
  let tickets = oddsSnapshot.flatMap(({ rosterId, weight }) => {
    const matching = combinations.slice(offset, offset + weight)
    offset += weight
    return matching.map((balls) => ({ rosterId, balls }))
  })

  const count = Math.min(ROOKIE_LOTTERY_PICKS, oddsSnapshot.length)
  const lotteryDraws: WeightedLotteryResult['lotteryDraws'] = []
  for (let pick = 1; pick <= count; pick++) {
    const { rosterId, balls } = tickets[randomIndex(tickets.length)]
    lotteryDraws.push({
      pickSlot: pick, rosterId, balls,
      displayName: names.get(rosterId) ?? '',
      originalOrder: eligible.findIndex((team) => team.rosterId === rosterId) + 1,
    })
    // Sampling among remaining combinations is equivalent to redrawing combinations for previous winners.
    tickets = tickets.filter((ticket) => ticket.rosterId !== rosterId)
  }

  const drawn = new Set(lotteryDraws.map((draw) => draw.rosterId))
  const fallbackOrder = [...eligible.filter((team) => !drawn.has(team.rosterId)), ...playoff]
    .map((team, index) => ({ ...team, slot: count + index + 1 }))
  return {
    lotteryDraws, fallbackOrder, oddsSnapshot, runAt, seed: '',
    slotOrder: [...lotteryDraws.map(({ pickSlot, rosterId, displayName }) => ({ slot: pickSlot, rosterId, displayName })), ...fallbackOrder],
    configSnapshot: { enabled: true, lotteryPickCount: count, lotteryTeamCount: oddsSnapshot.length, eligibilityMode: 'non_playoff' },
  }
}