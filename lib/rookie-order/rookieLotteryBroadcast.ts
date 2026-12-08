import type { WeightedLotteryResult } from '@/lib/draft-lottery/types'
import { revealedRookieLotteryPicks, rookieLotteryRevealEnd } from './rookieBallLottery'

export type RookieLotteryBroadcast = {
  serverNow: number
  startedAt: string | null
  endsAt: number | null
  drawCount: number
  revealed: WeightedLotteryResult['lotteryDraws']
  result: WeightedLotteryResult | null
}

export function rookieLotteryBroadcast(result: WeightedLotteryResult | null, now = Date.now()): RookieLotteryBroadcast {
  const endsAt = result ? rookieLotteryRevealEnd(result) : null
  return {
    serverNow: now,
    startedAt: result?.runAt ?? null,
    endsAt,
    drawCount: result?.lotteryDraws.length ?? 0,
    revealed: result ? revealedRookieLotteryPicks(result, now) : [],
    result: endsAt !== null && now >= endsAt ? result : null,
  }
}
