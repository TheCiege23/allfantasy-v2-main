/**
 * The value scale was set for football's 17 games. A rest-of-season total for a sport played by date counts the
 * games really left, so it is put on a 17-game season first. Football must come out exactly as it did before.
 */
import { describe, expect, it } from 'vitest'

import { buildTradeValueSnapshot, type EnrichedTradeAsset } from '@/lib/trade-value/snapshot'
import { PROJ_TO_VALUE, explainPlayerValue, normalizedPlayerValue, seasonGamesForValue } from '@/lib/trade-value/valueEngine'

const priced = (sport: string, projection: number, position: string | null = null) =>
  normalizedPlayerValue({ projection, position, projectionSeasonGames: seasonGamesForValue(sport) })

describe('seasonGamesForValue', () => {
  it('knows the sports played by date and leaves every other one alone', () => {
    expect(['NBA', 'nhl', 'MLB', 'NCAAB'].map(seasonGamesForValue)).toEqual([82, 82, 162, 31])
    expect(['NFL', 'NCAAF', 'SOCCER', '', null, undefined].map(seasonGamesForValue)).toEqual([null, null, null, null, null, null])
  })
})

describe('a total counted over a longer season', () => {
  it('still tells a star, a starter and a bench player apart', () => {
    // Denver on 2026-12-30: 51 games left. Unscaled these were 9,962, 9,885 and 9,641.
    const [star, starter, bench] = [50, 20, 10].map((perGame) => priced('NBA', perGame * 51))
    expect(star).toBeGreaterThan(9_000)
    expect(starter).toBeLessThan(6_500)
    expect(bench).toBeLessThan(3_500)
  })

  it('prices a whole season the same in every sport', () => {
    const football = priced('NFL', 15 * 17)
    for (const [sport, games] of [['NBA', 82], ['NHL', 82], ['MLB', 162], ['NCAAB', 31]] as const) {
      expect(priced(sport, 15 * games)).toBe(football)
    }
  })

  it('says what it did, as one step', () => {
    const { steps, value } = explainPlayerValue({ projection: 820, position: null, projectionSeasonGames: 82 })
    expect(steps[1]).toMatchObject({ label: '× 17 ÷ 82 season length', value: 170 })
    expect(value).toBe(170 * PROJ_TO_VALUE)
  })

  it('leaves a market price and a missing projection alone', () => {
    const input = { projection: null, position: 'C', projectionSeasonGames: 82 }
    expect(explainPlayerValue({ ...input, marketValue: 5_400 })).toEqual(explainPlayerValue({ projection: null, position: 'C', marketValue: 5_400 }))
    expect(explainPlayerValue({ ...input, adp: 10 })).toEqual(explainPlayerValue({ projection: null, position: 'C', adp: 10 }))
  })
})

describe('🛑 football is priced exactly as before', () => {
  it('for any total, position and draft price', () => {
    for (const projection of [0, 12.4, 26.25, 180, 330, 420]) {
      for (const position of ['QB', 'RB', 'WR', 'TE', 'K', null]) {
        for (const adp of [null, 3, 90]) {
          const before = explainPlayerValue({ projection, position, adp })
          expect(explainPlayerValue({ projection, position, adp, projectionSeasonGames: seasonGamesForValue('NFL') })).toEqual(before)
        }
      }
    }
  })
})

describe('a trade snapshot', () => {
  const asset = (fromRosterId: string, toRosterId: string, projectionValue: number, ours = true): EnrichedTradeAsset => ({
    kind: 'player', fromRosterId, toRosterId, playerId: `p${projectionValue}`, playerName: 'A Player', position: 'X',
    sources: {
      projectionValue, projectionScoringFormat: ours ? 'ppr' : null, rankingValue: null, adpValue: null, fantasyCalcValue: null, idpValue: null,
    },
  } as unknown as EnrichedTradeAsset)
  const values = (sport: string, ours = true) =>
    buildTradeValueSnapshot({
      proposerRosterId: 'a', receiverRosterId: 'b', currentSeason: 2026,
      assets: [asset('a', 'b', 2550, ours), asset('b', 'a', 510, ours)],
      context: { sport, leagueType: 'redraft', scoring: 'standard', rosterFormat: '', capturedAt: '2026-12-30T17:00:00Z' } as any,
    }).sides.flatMap((side) => side.assets.map((a) => a.internalValue)).sort((x, y) => y - x)

  it('uses the league’s sport', () => {
    expect(values('NBA')).toEqual([priced('NBA', 2550), priced('NBA', 510)])
    expect(values('NFL')).toEqual([priced('NFL', 2550), priced('NFL', 510)])
    expect(values('NBA')[1]).toBeLessThan(values('NFL')[1]!)
  })

  it('does not rescale a number the browser sent, whose season is unknown', () => {
    expect(values('NBA', false)).toEqual(values('NFL', false))
  })
})
