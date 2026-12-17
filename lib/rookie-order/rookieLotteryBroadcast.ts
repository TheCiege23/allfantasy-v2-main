import type { WeightedLotteryResult } from '@/lib/draft-lottery/types'
import { revealedRookieLotteryPicks, rookieLotteryRevealTimes } from './rookieBallLottery'

export type RookieLotteryBroadcast = {
  serverNow: number
  startedAt: string | null
  endsAt: number | null
  drawCount: number
  /** When each pick is shown, so every viewer's drum runs on the same clock. Holds no results. */
  revealTimes: number[]
  /** The first reveal is the last lottery pick and 1.01 comes last. */
  countdown: boolean
  revealed: WeightedLotteryResult['lotteryDraws']
  result: WeightedLotteryResult | null
}

export function rookieLotteryBroadcast(result: WeightedLotteryResult | null, now = Date.now()): RookieLotteryBroadcast {
  const revealTimes = result ? rookieLotteryRevealTimes(result) : []
  const endsAt = result ? revealTimes.at(-1) ?? Date.parse(result.runAt) : null
  return {
    serverNow: now,
    startedAt: result?.runAt ?? null,
    endsAt,
    drawCount: result?.lotteryDraws.length ?? 0,
    revealTimes,
    countdown: Boolean(result?.revealOffsetsMs),
    revealed: result ? revealedRookieLotteryPicks(result, now) : [],
    result: endsAt !== null && now >= endsAt ? result : null,
  }
}
