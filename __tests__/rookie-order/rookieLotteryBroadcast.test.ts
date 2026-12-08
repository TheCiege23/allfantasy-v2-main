import { expect, it } from 'vitest'
import { drawRookieBalls } from '@/lib/rookie-order/rookieBallLottery'
import { rookieLotteryBroadcast } from '@/lib/rookie-order/rookieLotteryBroadcast'

it('reveals only the official combinations that are due and keeps the final order private until all picks have appeared', () => {
  const start = Date.parse('2027-01-01T00:00:00.000Z')
  const field = Array.from({ length: 12 }, (_, i) => ({ rosterId: String(i), displayName: 'Team ' + i }))
  const official = drawRookieBalls(field, [], () => 0, new Date(start).toISOString())
  const step = official.revealStepMs!
  expect(rookieLotteryBroadcast(official, start + 1)).toMatchObject({ revealed: [], result: null })
  const mid = rookieLotteryBroadcast(official, start + step * 2 + 1)
  expect(mid.revealed).toEqual(official.lotteryDraws.slice(0, 2))
  expect(mid.result).toBeNull()
  expect(rookieLotteryBroadcast(official, start + step * 4)).toMatchObject({ result: official, revealed: official.lotteryDraws })
})
