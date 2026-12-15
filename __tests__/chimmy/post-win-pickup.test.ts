import { describe, expect, it, vi } from 'vitest'
import { isPostWinPickupQuestion, postWinPickupRequest, postWinPickupSourceWeek } from '@/lib/chimmy/postWinPickupIntent'
import { portfolioRequest } from '@/lib/chimmy/portfolio/scope'
import { importedPostWinPair, importedPostWinSourceWeek, pirateAdviceSlots, rankPostWinAdds } from '@/lib/chimmy/postWinPickupAdvice'

vi.mock('server-only', () => ({}))

describe('post-win pickups', () => {
  it('uses the saved NFL Pirate lineup when the legacy starters field is empty', () => {
    const settings = { starter_slots: { QB: 1, WR: 2, FLEX: 1, SF: 1, BN: 3, IR: 1 } }
    expect(pirateAdviceSlots(null, settings)).toEqual(['QB', 'WR', 'WR', 'FLEX', 'SUPERFLEX'])
    expect(pirateAdviceSlots(['RB'], settings)).toEqual(['RB'])
    expect(pirateAdviceSlots([], {})).toBeUndefined()
  })

  it('checks the matchup before the roster comparison', () => {
    const question = 'I won my competition this week, looking at my team and who I beat, who should I take for a better chance next week?'
    expect(isPostWinPickupQuestion(question)).toBe(true)
    expect(portfolioRequest(question)).toBeNull()
    expect(isPostWinPickupQuestion('Gané esta semana. ¿A quién debo tomar del equipo rival?')).toBe(true)
    expect(isPostWinPickupQuestion('I won this week. Which player should I grab off waivers?')).toBe(false)
  })

  it('uses the won week on a correction and never treats an upcoming opponent as the team that lost', () => {
    const original = 'I won my competition this week. Who should I take from the team I beat?'
    const correction = 'I just beat my opponent in week 13, I cant take a player in week 14 because it hasnt been played yet'
    expect(postWinPickupRequest(correction, original)).toEqual({ sourceWeek: 13 })
    expect(postWinPickupSourceWeek('I won in Week 13. Which player should I take for Week 14?')).toBe(13)
    expect(postWinPickupSourceWeek('I won. Who should I take for Week 14?')).toBeNull()
    expect(postWinPickupSourceWeek('Le gané en la semana 13. ¿A quién debo tomar para la semana 14?')).toBe(13)
    expect(importedPostWinSourceWeek(14, { week: 14, finalized: false }, null)).toBe(13)
    expect(importedPostWinSourceWeek(14, { week: 14, finalized: true }, 13)).toBe(13)
    expect(importedPostWinPair([{ rosterId: '1', matchupId: 3, pointsFor: 0 }, { rosterId: '3', matchupId: 3, pointsFor: 0 }], '1')).toBeNull()
    expect(importedPostWinPair([{ rosterId: '1', matchupId: 6, pointsFor: 118 }, { rosterId: '6', matchupId: 6, pointsFor: 100 }], '1'))
      .toEqual({ opponentRosterId: '6', result: { you: 118, them: 100 } })
  })

  it('prioritizes a starting need and excludes unpriced players', () => {
    const own = [{ playerId: 'qb', position: 'QB', projectedPoints: 18 }, { playerId: 'wr', position: 'WR', projectedPoints: 8 }]
    const candidates = [
      { playerId: 'rb', position: 'RB', projectedPoints: 10, name: 'Running back' },
      { playerId: 'wr2', position: 'WR', projectedPoints: 22, name: 'Receiver' },
      { playerId: 'unknown', position: 'RB', projectedPoints: null, name: 'Unpriced' },
    ]
    expect(rankPostWinAdds(own, candidates, ['QB', 'WR', 'RB']).map(r => [r.player.playerId, r.slot, r.gain]))
      .toEqual([['rb', 'RB', 10], ['wr2', 'WR', 14]])
  })
})
