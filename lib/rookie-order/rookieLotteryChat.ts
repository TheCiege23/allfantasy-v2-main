import 'server-only'

import { createLeagueChatMessage } from '@/lib/league-chat/LeagueChatMessageService'
import type { WeightedLotteryResult } from '@/lib/draft-lottery/types'
import { rookieLotteryRevealEnd } from './rookieBallLottery'
import { lotteryResultsPost } from './rookieLotteryPosts'

export function rookieLotteryChatId(leagueId: string, season: number): string {
  return `rookie-lottery-results:${leagueId}:${season}`
}

export async function postRookieLotteryResults(input: {
  leagueId: string
  userId: string
  season: number
  viewerUrl: string
  result: WeightedLotteryResult
}): Promise<void> {
  const { leagueId, userId, season, result, viewerUrl } = input
  if (Date.now() < rookieLotteryRevealEnd(result)) return
  // A large league's full list stays in the lottery room.
  const picks = result.lotteryDraws.slice(0, 16).map((draw) => ({
    slot: `1.${String(draw.pickSlot).padStart(2, '0')}`, team: draw.displayName,
    balls: draw.balls ? draw.balls.join(', ') : `ball ${draw.ball}`,
  }))
  await createLeagueChatMessage(
    leagueId, userId,
    lotteryResultsPost(season, picks, viewerUrl),
    { idempotencyKey: rookieLotteryChatId(leagueId, season), type: 'system', metadata: { actionHref: viewerUrl, rookieLotterySeason: season } },
  )
}
