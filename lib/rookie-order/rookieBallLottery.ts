import type { WeightedLotteryResult } from '@/lib/draft-lottery/types'
import type { RookieLotteryFormat } from './specialRookieOrder'

/**
 * The rookie draft lottery: every team that missed the playoffs owns its own balls in one drum.
 *
 * Two formats:
 *
 *   nba_2027 — the format the NBA approved in May 2026 for the 2027 draft. 16 teams, 37 balls: the
 *              three worst get 2 each, the next seven 3, the next four 2, the last two 1. Every
 *              lottery pick is drawn. The worst teams cannot fall past pick 12 of 16, no team wins
 *              1.01 two years running, and no team gets a top-five pick three years running. Any
 *              other pool size stretches or squeezes the same curve.
 *   weighted — 14 balls for each of the three worst teams, then 13, 11, 9 and down. Every pick is
 *              drawn. The worst team is sure of 1.03 or better: a draw that leaves it lower is thrown
 *              out and the whole order is drawn again.
 *
 * Pure: the caller supplies randomness and the clock.
 */

/** The 2019 to 2026 NBA percentages, rounded up to whole balls. Deeper pools add one-ball teams. */
const WEIGHTED_BALLS = [14, 14, 14, 13, 11, 9, 8, 6, 5, 3, 2, 2, 1, 1]
const WEIGHTED_FLOOR = 3
/** Any real pool is settled in a handful of tries. The last one seats the worst team by rule. */
const MAX_DRAWS = 500
const NBA_2027_FIELD = 16

type Team = { rosterId: string; displayName: string }
type Draw = WeightedLotteryResult['lotteryDraws'][number]

/** Half rounds down, so a small pool keeps its three-ball middle and its one-ball last team. */
const roundHalfDown = (value: number) => Math.ceil(value - 0.5)

export type RookieLotteryPlan = {
  format: RookieLotteryFormat
  /** Balls for each lottery team, worst team first. */
  balls: number[]
  /** Each team's real chance at 1.01, worst team first, redraws included. */
  odds: number[]
  ballCount: number
  /** How many picks the drum decides. */
  drawCount: number
  /** How many of the worst teams carry the fall limit, and the last pick they can get. */
  protectedTeams: number
  protectedFloor: number
  /** 2027 only: the picks a team cannot land in three years running (the NBA's top five of 16). */
  topZone: number
}

function nba2027Balls(teams: number): { balls: number[]; protectedTeams: number } {
  const edge = (nbaRank: number) => roundHalfDown(teams * nbaRank / NBA_2027_FIELD)
  const protectedTeams = edge(3)
  return {
    protectedTeams,
    balls: Array.from({ length: teams }, (_, rank) =>
      rank < protectedTeams ? 2 : rank < edge(10) ? 3 : rank < edge(14) ? 2 : 1),
  }
}

/**
 * Each team's chance at 1.01 once every draw that leaves the worst team below the floor is thrown out.
 * The redraw lifts the worst team well above the teams holding the same number of balls.
 */
function weightedOdds(balls: readonly number[]): number[] {
  const total = balls.reduce((sum, count) => sum + count, 0)
  if (balls.length <= WEIGHTED_FLOOR) return balls.map((count) => 100 * count / total)
  const [worst, ...others] = balls
  // For each other team: it wins 1.01, then the worst team takes 1.02, or 1.03 behind a third team.
  const kept = others.map((first, i) => {
    const left = total - first
    const third = others.reduce((sum, second, j) => j === i ? sum : sum + second / left * worst / (left - second), 0)
    return first / total * (worst / left + third)
  })
  const all = worst / total + kept.reduce((sum, chance) => sum + chance, 0)
  return [worst / total, ...kept].map((chance) => 100 * chance / all)
}

export function rookieLotteryPlan(format: RookieLotteryFormat, teams: number): RookieLotteryPlan {
  if (teams <= 0) return { format, balls: [], odds: [], ballCount: 0, drawCount: 0, protectedTeams: 0, protectedFloor: 0, topZone: 0 }
  const sum = (balls: number[]) => balls.reduce((total, count) => total + count, 0)
  if (format === 'weighted') {
    const balls = Array.from({ length: teams }, (_, rank) => WEIGHTED_BALLS[rank] ?? 1)
    const floor = teams > WEIGHTED_FLOOR
    return {
      format, balls, odds: weightedOdds(balls), ballCount: sum(balls), drawCount: teams,
      protectedTeams: floor ? 1 : 0, protectedFloor: floor ? WEIGHTED_FLOOR : 0, topZone: 0,
    }
  }
  const { balls, protectedTeams } = nba2027Balls(teams)
  const ballCount = sum(balls)
  return {
    format, balls, odds: balls.map((count) => 100 * count / ballCount), ballCount, drawCount: teams, protectedTeams,
    protectedFloor: protectedTeams ? Math.max(protectedTeams, Math.ceil(teams * 12 / NBA_2027_FIELD)) : 0,
    topZone: Math.max(1, roundHalfDown(teams * 5 / NBA_2027_FIELD)),
  }
}

export type RookieLotteryLimits = {
  /** Won 1.01 in last year's lottery. */
  noFirst: ReadonlySet<string>
  /** Landed in the top zone in each of the last two lotteries. */
  noTopZone: ReadonlySet<string>
}

const NO_LIMITS: RookieLotteryLimits = { noFirst: new Set(), noTopZone: new Set() }

/** The 2027 streak rules, read from this league's own past draws. Earlier formats count, as in the NBA. */
export function rookieLotteryLimits(
  format: RookieLotteryFormat, season: number, past: Readonly<Record<string, WeightedLotteryResult>> | undefined,
): RookieLotteryLimits {
  if (format !== 'nba_2027') return NO_LIMITS
  const last = past?.[String(season - 1)]
  const zone = (draw: WeightedLotteryResult | undefined) => {
    const size = rookieLotteryPlan('nba_2027', draw?.oddsSnapshot.length ?? 0).topZone
    return new Set((draw?.lotteryDraws ?? []).filter((pick) => pick.pickSlot <= size).map((pick) => pick.rosterId))
  }
  const yearBefore = zone(past?.[String(season - 2)])
  return {
    noFirst: new Set((last?.lotteryDraws ?? []).filter((pick) => pick.pickSlot === 1).map((pick) => pick.rosterId)),
    noTopZone: new Set([...zone(last)].filter((id) => yearBefore.has(id))),
  }
}

/** Every lottery team's ball count and its chance at 1.01, worst team first. */
export function rookieBallOdds(
  eligible: readonly Team[], format: RookieLotteryFormat, limits: RookieLotteryLimits = NO_LIMITS,
): WeightedLotteryResult['oddsSnapshot'] {
  const { balls, odds } = rookieLotteryPlan(format, eligible.length)
  // The streak limits belong to the NBA format, so the weighted odds need no adjusting.
  if (format === 'weighted') return eligible.map((team, rank) => ({ rosterId: team.rosterId, weight: balls[rank], oddsPercent: odds[rank] }))
  const barred = (team: Team) => limits.noFirst.has(team.rosterId) || limits.noTopZone.has(team.rosterId)
  const allBarred = eligible.every(barred)
  const open = (team: Team) => allBarred || !barred(team)
  const total = eligible.reduce((sum, team, rank) => sum + (open(team) ? balls[rank] : 0), 0)
  return eligible.map((team, rank) => ({
    rosterId: team.rosterId, weight: balls[rank],
    oddsPercent: open(team) ? 100 * balls[rank] / total : 0,
  }))
}

/**
 * When each pick is shown, in milliseconds after the draw. The room counts down from the last lottery
 * pick to 1.01, so the final entry is the first pick.
 */
export function rookieLotteryRevealOffsets(picks: number): number[] {
  const step = Math.min(4_500, Math.max(700, Math.round(45_000 / Math.max(1, picks))))
  let at = 0
  return Array.from({ length: picks }, (_, index) => {
    const left = picks - 1 - index
    at += left === 0 ? 6_500 : left < 3 ? 5_000 : step
    return at
  })
}

export function drawRookieBalls(input: {
  eligible: readonly Team[]
  playoff: readonly Team[]
  format: RookieLotteryFormat
  randomIndex: (maxExclusive: number) => number
  runAt: string
  limits?: RookieLotteryLimits
}): WeightedLotteryResult {
  const { eligible, playoff, format, randomIndex, runAt, limits = NO_LIMITS } = input
  const plan = rookieLotteryPlan(format, eligible.length)
  const oddsSnapshot = rookieBallOdds(eligible, format, limits)

  const drawOrder = (holdFloor: boolean): Draw[] => {
    let firstBall = 1
    const pool = eligible.map((team, rank) => {
      const entry = { team, rank, balls: plan.balls[rank], firstBall }
      firstBall += entry.balls
      return entry
    })
    const draws: Draw[] = []
    for (let pick = 1; pick <= plan.drawCount; pick++) {
      let field = pool
      // The fall limit comes first: once the protected teams have only enough picks left, they take them.
      const protectedLeft = pool.filter(({ rank }) => rank < plan.protectedTeams)
      const floorReached = holdFloor && protectedLeft.length > 0 && protectedLeft.length >= plan.protectedFloor - pick + 1
      if (floorReached) field = protectedLeft
      else {
        const allowed = pool.filter(({ team }) =>
          !(pick === 1 && limits.noFirst.has(team.rosterId)) && !(pick <= plan.topZone && limits.noTopZone.has(team.rosterId)))
        if (allowed.length) field = allowed
      }
      const ballsInPlay = field.reduce((sum, entry) => sum + entry.balls, 0)
      let index = randomIndex(ballsInPlay)
      const winner = field.find((entry) => {
        if (index < entry.balls) return true
        index -= entry.balls
        return false
      })!
      pool.splice(pool.indexOf(winner), 1)
      draws.push({
        pickSlot: pick, rosterId: winner.team.rosterId, displayName: winner.team.displayName,
        ball: winner.firstBall + index,
        originalOrder: winner.rank + 1,
        oddsPercentAtDraw: pick === 1 ? oddsSnapshot[winner.rank].oddsPercent : 100 * winner.balls / ballsInPlay,
        ...(floorReached ? { floorReached: true } : {}),
      })
    }
    return draws
  }
  const floorKept = (draws: readonly Draw[]) =>
    draws.every((pick) => (pick.originalOrder ?? 0) > plan.protectedTeams || pick.pickSlot <= plan.protectedFloor)

  // The NBA format holds its floor inside the draw. The weighted lottery starts over until it is met.
  let lotteryDraws = drawOrder(format === 'nba_2027')
  for (let attempt = 2; format === 'weighted' && plan.protectedTeams > 0 && !floorKept(lotteryDraws); attempt++) {
    lotteryDraws = drawOrder(attempt >= MAX_DRAWS)
  }

  const fallbackOrder = playoff
    .map(({ rosterId, displayName }, index) => ({ rosterId, displayName, slot: lotteryDraws.length + index + 1 }))
  return {
    lotteryDraws, fallbackOrder, oddsSnapshot, runAt, seed: '', format,
    ballCount: plan.ballCount, revealOffsetsMs: rookieLotteryRevealOffsets(lotteryDraws.length),
    slotOrder: [...lotteryDraws.map(({ pickSlot, rosterId, displayName }) => ({ slot: pickSlot, rosterId, displayName })), ...fallbackOrder],
    configSnapshot: { enabled: true, lotteryPickCount: lotteryDraws.length, lotteryTeamCount: eligible.length, eligibilityMode: 'non_playoff' },
  }
}

/** Epoch time each reveal lands, in reveal order. Draws saved before the countdown use a fixed step. */
export function rookieLotteryRevealTimes(result: WeightedLotteryResult): number[] {
  const start = Date.parse(result.runAt)
  return result.revealOffsetsMs?.map((offset) => start + offset) ??
    result.lotteryDraws.map((_, index) => start + (result.revealStepMs ?? 0) * (index + 1))
}

export function rookieLotteryRevealEnd(result: WeightedLotteryResult): number {
  return rookieLotteryRevealTimes(result).at(-1) ?? Date.parse(result.runAt)
}

/** The picks shown so far, in the order the room reveals them. */
export function revealedRookieLotteryPicks(result: WeightedLotteryResult, now: number): Draw[] {
  const order = result.revealOffsetsMs ? [...result.lotteryDraws].reverse() : result.lotteryDraws
  const due = rookieLotteryRevealTimes(result).filter((time) => time <= now).length
  return order.slice(0, due)
}
