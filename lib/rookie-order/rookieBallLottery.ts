import type { WeightedLotteryResult } from '@/lib/draft-lottery/types'

const CLASSIC_WEIGHTS = [14, 14, 14, 12.5, 10.5, 9, 7.5, 6, 4.5, 3, 2, 1.5, 1, 0.5]
export const ROOKIE_LOTTERY_PICKS = 4
export const ROOKIE_LOTTERY_REVEAL_STEP_MS = 3_000

type Team = { rosterId: string; displayName: string }

function choose(n: number, k: number): number {
  if (n < k) return 0
  let result = 1
  for (let i = 1; i <= k; i++) result = result * (n - i + 1) / i
  return Math.round(result)
}

export function rookieLotteryBallCount(eligibleCount: number): number {
  let balls = 14
  // Keep enough combinations for a graduated odds table and at least one chance per team.
  while (choose(balls, 4) - 1 < eligibleCount * 32) balls++
  return balls
}

/** The combination at a zero-based position in lexicographic order. The last combination is unused. */
function combinationAt(ballCount: number, index: number): number[] {
  const result: number[] = []
  let ball = 1
  for (let slots = 3; slots >= 0; slots--) {
    let groupSize = choose(ballCount - ball, slots)
    while (groupSize <= index) {
      index -= groupSize
      groupSize = choose(ballCount - ++ball, slots)
    }
    result.push(ball++)
  }
  return result
}

function weightFor(rank: number, size: number): number {
  if (size <= CLASSIC_WEIGHTS.length) return CLASSIC_WEIGHTS[rank]
  const position = rank * (CLASSIC_WEIGHTS.length - 1) / (size - 1)
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  return CLASSIC_WEIGHTS[lower] + (CLASSIC_WEIGHTS[upper] - CLASSIC_WEIGHTS[lower]) * (position - lower)
}

export function rookieBallOdds(eligible: readonly Team[]): WeightedLotteryResult['oddsSnapshot'] {
  const ballCount = rookieLotteryBallCount(eligible.length)
  const ticketCount = choose(ballCount, 4) - 1
  const weights = eligible.map((_, rank) => weightFor(rank, eligible.length))
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  const minimum = eligible.length > CLASSIC_WEIGHTS.length ? 1 : 0
  const available = ticketCount - eligible.length * minimum
  let running = 0
  let assigned = 0
  return eligible.map((team, index) => {
    running += weights[index]
    const next = Math.round(available * running / total) + (index + 1) * minimum
    const weight = next - assigned
    assigned = next
    return { rosterId: team.rosterId, weight, oddsPercent: 100 * weight / ticketCount }
  })
}

export function drawRookieBalls(
  eligible: readonly Team[],
  playoff: readonly Team[],
  randomIndex: (maxExclusive: number) => number,
  runAt: string,
): WeightedLotteryResult {
  const ballCount = rookieLotteryBallCount(eligible.length)
  const oddsSnapshot = rookieBallOdds(eligible)
  let offset = 0
  const pool = oddsSnapshot.map(({ weight }, rank) => {
    const entry = { team: eligible[rank], rank, weight, offset }
    offset += weight
    return entry
  })
  let remainingTickets = offset
  const count = Math.min(ROOKIE_LOTTERY_PICKS, pool.length)
  const lotteryDraws: WeightedLotteryResult['lotteryDraws'] = []
  for (let pick = 1; pick <= count; pick++) {
    let index = randomIndex(remainingTickets)
    const winnerIndex = pool.findIndex(({ weight }) => {
      if (index < weight) return true
      index -= weight
      return false
    })
    const [winner] = pool.splice(winnerIndex, 1)
    lotteryDraws.push({
      pickSlot: pick, ...winner.team,
      balls: combinationAt(ballCount, winner.offset + index),
      originalOrder: winner.rank + 1,
      oddsPercentAtDraw: 100 * winner.weight / remainingTickets,
    })
    remainingTickets -= winner.weight
  }

  const drawn = new Set(lotteryDraws.map((draw) => draw.rosterId))
  const fallbackOrder = [...eligible.filter((team) => !drawn.has(team.rosterId)), ...playoff]
    .map((team, index) => ({ ...team, slot: count + index + 1 }))
  return {
    lotteryDraws, fallbackOrder, oddsSnapshot, runAt, seed: '',
    ballCount, revealStepMs: ROOKIE_LOTTERY_REVEAL_STEP_MS,
    slotOrder: [...lotteryDraws.map(({ pickSlot, rosterId, displayName }) => ({ slot: pickSlot, rosterId, displayName })), ...fallbackOrder],
    configSnapshot: { enabled: true, lotteryPickCount: count, lotteryTeamCount: oddsSnapshot.length, eligibilityMode: 'non_playoff' },
  }
}

export function rookieLotteryRevealEnd(result: WeightedLotteryResult): number {
  return Date.parse(result.runAt) + (result.revealStepMs ?? 0) * result.lotteryDraws.length
}

export function revealedRookieLotteryPicks(result: WeightedLotteryResult, now: number): WeightedLotteryResult['lotteryDraws'] {
  const step = result.revealStepMs
  if (!step) return result.lotteryDraws
  const count = Math.max(0, Math.floor((now - Date.parse(result.runAt)) / step))
  return result.lotteryDraws.slice(0, count)
}
