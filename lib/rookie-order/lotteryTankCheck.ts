/**
 * Do these lottery odds still reward losing on purpose? (build plan, "Lottery odds that don't reward losing")
 *
 * For each finish in the lottery field: the pick that team gets on average, and how many spots it would
 * gain by finishing one place WORSE. Plain worst-picks-first gives exactly one spot every time, so that is
 * the yardstick: above 1.0 the lottery rewards that one loss MORE than no lottery would.
 *
 * Measured in draft spots on purpose. A dollar or point value per pick would need a rookie class we do
 * not have yet, and inventing one would put a made-up number in front of a commissioner.
 *
 * The averages come from running the league's real draw (`drawRookieBalls`) many times with a fixed
 * seed, so every rule counts (redraws, the fall limit) and the same settings always show the same answer.
 * Pure: no clock, no network, no database.
 */
import { drawRookieBalls, rookieLotteryPlan } from './rookieBallLottery'
import type { RookieLotteryFormat } from './specialRookieOrder'

const DRAWS = 4_000
/** Fewer teams than this is not a race anyone can lose on purpose. */
const MIN_TEAMS = 2

export type LotteryTankCheck = {
  /** Average pick for each finish, worst team first. */
  averagePick: number[]
  /** Spots gained by finishing one place worse: entry i compares finish i with the next better finish. */
  gainFromOneWorse: number[]
  /** The single most tempting place to lose one more game. */
  biggestGain: number
  /** 1-based finish (1 = worst) a team would drop TO for that gain. */
  biggestGainFinish: number
  /** Losing one more game pays better here than with no lottery at all (worst team picks first). */
  worseThanNoLottery: boolean
}

/** mulberry32: small, fast and the same everywhere. Never used for a real draw. */
function seeded(seed: number): (maxExclusive: number) => number {
  let state = seed >>> 0
  return (maxExclusive) => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4_294_967_296) * maxExclusive)
  }
}

const round1 = (value: number) => Math.round(value * 10) / 10

const cache = new Map<string, LotteryTankCheck | null>()

export function lotteryTankCheck(format: RookieLotteryFormat, teams: number): LotteryTankCheck | null {
  const key = `${format}:${teams}`
  const known = cache.get(key)
  if (known !== undefined) return known
  const result = run(format, teams)
  cache.set(key, result)
  return result
}

function run(format: RookieLotteryFormat, teams: number): LotteryTankCheck | null {
  if (!Number.isInteger(teams) || teams < MIN_TEAMS || rookieLotteryPlan(format, teams).drawCount < MIN_TEAMS) return null
  const eligible = Array.from({ length: teams }, (_, rank) => ({ rosterId: String(rank), displayName: '' }))
  const randomIndex = seeded(teams * 7_919 + (format === 'weighted' ? 1 : 2))
  const totals = new Array<number>(teams).fill(0)
  for (let n = 0; n < DRAWS; n++) {
    const { lotteryDraws } = drawRookieBalls({ eligible, playoff: [], format, randomIndex, runAt: '' })
    for (const draw of lotteryDraws) totals[Number(draw.rosterId)] += draw.pickSlot
  }
  const exact = totals.map((total) => total / DRAWS)
  const gains = exact.slice(0, -1).map((pick, i) => exact[i + 1] - pick)
  const biggest = Math.max(...gains)
  // Rounded first, so the words never disagree with the number printed beside them.
  const shown = Math.max(0, round1(biggest))
  return {
    averagePick: exact.map(round1),
    gainFromOneWorse: gains.map(round1),
    biggestGain: shown,
    biggestGainFinish: gains.indexOf(biggest) + 1,
    worseThanNoLottery: shown > 1,
  }
}
