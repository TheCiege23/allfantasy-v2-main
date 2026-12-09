import { describe, expect, it, vi } from 'vitest'
import { isPostWinPickupQuestion } from '@/lib/chimmy/postWinPickupIntent'
import { portfolioRequest } from '@/lib/chimmy/portfolio/scope'
import { rankPostWinAdds } from '@/lib/chimmy/postWinPickupAdvice'

vi.mock('server-only', () => ({}))

describe('post-win pickups', () => {
  it('checks the matchup before the roster comparison', () => {
    const question = 'I won my competition this week, looking at my team and who I beat, who should I take for a better chance next week?'
    expect(isPostWinPickupQuestion(question)).toBe(true)
    expect(portfolioRequest(question)).toBeNull()
    expect(isPostWinPickupQuestion('Gané esta semana. ¿A quién debo tomar del equipo rival?')).toBe(true)
    expect(isPostWinPickupQuestion('I won this week. Which player should I grab off waivers?')).toBe(false)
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
