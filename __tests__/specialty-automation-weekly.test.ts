// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { replayCrown } from '@/lib/specialty-automation/handlers/crownCheckpoint'
import { resolveSpecialtyConceptKey } from '@/lib/specialty-automation/types'

describe('weekly specialty checkpoints', () => {
  it.each(['merged_devy', 'merged-devy-c2c', 'campus to canton', 'c2c'])('routes %s to the college and pro handler', leagueType => {
    expect(resolveSpecialtyConceptKey({
      leagueType, leagueVariant: null, settings: null, guillotineMode: false, survivorMode: false,
    })).toBe('c2c')
  })

  const ids = ['a', 'b', 'c', 'd']
  const game = (week: number, homeRosterId: string, awayRosterId: string, homeScore: number, awayScore: number) =>
    ({ week, homeRosterId, awayRosterId, homeScore, awayScore, status: 'final' })
  const opening = [game(1, 'a', 'b', 90, 80), game(1, 'c', 'd', 85, 70)]
  it('replays a missed defense and transfers to the weekly leader after a loss', () => {
    const games = [...opening, game(2, 'a', 'd', 90, 99), game(2, 'b', 'c', 100, 70),
      game(3, 'a', 'c', 80, 91), game(3, 'b', 'd', 120, 75)]
    expect(replayCrown(ids, games, 3)).toEqual({
      holder: 'b', through: 3, changes: [{ week: 1, from: null, to: 'a' }, { week: 3, from: 'a', to: 'b' }],
    })
    expect(replayCrown(ids, [...games].reverse(), 3)).toEqual(replayCrown(ids, games, 3))
  })

  it('holds when a result is missing, provisional, tied for the crown, or duplicates a roster', () => {
    expect(replayCrown(ids, opening, 2)).toBeNull()
    for (const change of [{ status: 'live' }, { awayScore: 90 }, { homeRosterId: 'a' }]) {
      expect(replayCrown(ids, [opening[0]!, { ...opening[1]!, ...change }], 1)).toBeNull()
    }
  })
})
