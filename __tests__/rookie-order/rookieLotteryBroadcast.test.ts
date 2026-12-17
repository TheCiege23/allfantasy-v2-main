import { describe, expect, it } from 'vitest'
import type { WeightedLotteryResult } from '@/lib/draft-lottery/types'
import { drawRookieBalls } from '@/lib/rookie-order/rookieBallLottery'
import { rookieLotteryBroadcast } from '@/lib/rookie-order/rookieLotteryBroadcast'

const start = Date.parse('2027-01-01T00:00:00.000Z')
const runAt = new Date(start).toISOString()
const field = Array.from({ length: 6 }, (_, i) => ({ rosterId: 'team-' + i, displayName: 'Franchise ' + i }))
const official = drawRookieBalls({ eligible: field, playoff: [], format: 'nba_2027', randomIndex: () => 0, runAt })

describe('rookie lottery broadcast', () => {
  it('counts down to 1.01 and keeps every later pick and the final order private until it is due', () => {
    const offsets = official.revealOffsetsMs!
    const opening = rookieLotteryBroadcast(official, start + 1)
    expect(opening).toMatchObject({ revealed: [], result: null, drawCount: 6, countdown: true })
    expect(opening.revealTimes).toEqual(offsets.map((offset) => start + offset))
    for (const team of field) expect(JSON.stringify(opening)).not.toContain(team.displayName)

    const mid = rookieLotteryBroadcast(official, start + offsets[1])
    expect(mid.revealed.map((pick) => pick.pickSlot)).toEqual([6, 5])
    expect(mid.result).toBeNull()
    const hidden = official.lotteryDraws.find((pick) => pick.pickSlot === 1)!
    expect(JSON.stringify(mid)).not.toContain(hidden.rosterId)

    const last = rookieLotteryBroadcast(official, start + offsets.at(-1)!)
    expect(last.result).toEqual(official)
    expect(last.revealed.at(-1)?.pickSlot).toBe(1)
  })

  it('still plays a draw saved with the old four-ball combinations', () => {
    const { revealOffsetsMs: _, format: __, ...saved } = official
    const legacy: WeightedLotteryResult = {
      ...saved, revealStepMs: 3000,
      lotteryDraws: official.lotteryDraws.slice(0, 4).map(({ ball: ___, ...pick }) => ({ ...pick, balls: [1, 5, 9, 14] })),
    }
    const mid = rookieLotteryBroadcast(legacy, start + 6001)
    expect(mid).toMatchObject({ countdown: false, result: null })
    expect(mid.revealed.map((pick) => pick.pickSlot)).toEqual([1, 2])
    expect(rookieLotteryBroadcast(legacy, start + 12_000).result).toEqual(legacy)
  })
})
