/**
 * A called-up prospect is valued as the pro he now is (owner, 2026-11-30). The pure rule of
 * `lib/decision-os/trade/calledUpProspectIndex.ts`: only a TRANSLATED prospect id is added to the roster index.
 */
import { describe, expect, it } from 'vitest'
import { prospectIdsOnRosters, withCalledUpProspects } from '@/lib/decision-os/trade/calledUpProspectIndex'
import type { BoardPlayer } from '@/lib/decision-os/trade/sportPointsValue'

const player = (id: string): BoardPlayer => ({ id, name: id, position: 'C', aliases: [], perGame: 10, sampleGames: 20 } as unknown as BoardPlayer)
const bridgeOf = (pairs: Array<[string, string]>) => ({ gameLogIds: pairs.map(([g]) => g), rosterIdFor: (g: string) => new Map(pairs).get(g) })

describe('withCalledUpProspects', () => {
  const board = [player('id-a'), player('id-b')]
  const index = new Map([['id-a', board[0]!], ['ri-b', board[1]!]])

  it('adds a linked fantrax: or apifootball: id under the board player the bridge names', () => {
    const { index: out, added } = withCalledUpProspects(index, board, bridgeOf([['id-a', 'fantrax:fx1'], ['id-b', 'apifootball:11']]))
    expect(out.get('fantrax:fx1')?.id).toBe('id-a')
    expect(out.get('apifootball:11')?.id).toBe('id-b')
    expect(added).toBe(2)
    expect(index.has('fantrax:fx1')).toBe(false) // the input map is not mutated
  })

  it('🛑 ignores the bridge mapping an id to ITSELF — that is not a link', () => {
    expect(withCalledUpProspects(index, board, bridgeOf([['fantrax:zz', 'fantrax:zz']])).added).toBe(0)
  })

  it('leaves an id the index already answers, a man not on the board, and a non-prospect id alone', () => {
    const taken = new Map([...index, ['fantrax:fx1', board[1]!]])
    expect(withCalledUpProspects(taken, board, bridgeOf([['id-a', 'fantrax:fx1']])).index.get('fantrax:fx1')?.id).toBe('id-b')
    expect(withCalledUpProspects(index, board, bridgeOf([['id-zzz', 'fantrax:fx2']])).added).toBe(0)
    expect(withCalledUpProspects(index, board, bridgeOf([['id-a', 'tsdb_123']])).added).toBe(0)
  })
})

it('prospectIdsOnRosters keeps only prospect ids, once each', () => {
  expect(prospectIdsOnRosters(['ri-1', 'fantrax:a', 'apifootball:9', 'fantrax:a', 'fantrax:', 'sleeper:4'])).toEqual(['fantrax:a', 'apifootball:9'])
})
