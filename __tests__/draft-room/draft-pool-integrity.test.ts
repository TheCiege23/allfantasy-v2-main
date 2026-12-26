// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { checkNamesakePair, checkPoolPin, duplicateSleeperTargets, projectionGaps, uniqueSleeperLinks } from '@/lib/draft-room/draftPoolIntegrity'

describe('draft pool integrity', () => {
  const check = (rows: Array<{ name: string; sleeperId: string | null }>) =>
    checkPoolPin(rows, "De'Von Achane", '9226')
  const known = { name: 'Devon Achane', sleeperId: '9226' }
  it('distinguishes an absent player from a missing or reassigned ID', () => {
    expect(check([])).toBe('absent')
    expect(check([known])).toBe('match')
    expect(check([{ ...known, sleeperId: null }])).toBe('conflict')
    expect(check([{ ...known, sleeperId: '7373' }])).toBe('conflict')
    expect(check([{ ...known, name: 'Someone Else' }])).toBe('conflict')
    expect(check([known, known])).toBe('conflict')
  })
  it('expects the current player of two namesakes, not the retired one', () => {
    const jr = { name: 'Marvin Harrison Jr.', playerId: 'jr' }
    const father = { name: 'Marvin Harrison', playerId: 'father' }
    const pair = (...rows: Array<{ name: string; playerId: string | null }>) =>
      checkNamesakePair(rows, 'Marvin Harrison Jr.', 'Marvin Harrison')
    expect(pair(jr)).toBe('ok')
    expect(pair(jr, father)).toBe('ok')
    expect(pair(jr, { ...father, playerId: 'jr' })).toBe('shared_id')
    expect(pair({ ...jr, playerId: null }, { ...father, playerId: null })).toBe('ok')
    expect(pair(father)).toBe('current_missing')
    expect(pair()).toBe('current_missing')
  })
  it('retains every coverage gap including unknown positions, without treating zero as missing', () => {
    const rows = ['FB', 'db', 'LB', 'WR', '', 'QB'].map(position => ({ position, fantasyPointsPerGame: null }))
    expect(projectionGaps([...rows, { position: 'RB', fantasyPointsPerGame: 0 }]))
      .toEqual({ total: 6, unsupported: 3, unexpected: 3 })
  })
  it('blocks every claimant to a shared ID, including the first', () => {
    const ids = ['123', '456', '123', '123']
    const blocked = duplicateSleeperTargets(ids)
    expect(ids.filter(id => !blocked.has(id))).toEqual(['456'])
  })
  it('quarantines ambiguous keys and IDs in either order, preserving exact duplicates', () => {
    const pairs: Array<[string, string]> = [
      ['a', '123'], ['a', '456'], ['b', '123'], ['c', '789'], ['c', '789'], ['d', '456'],
    ]
    for (const order of [pairs, [...pairs].reverse()]) {
      const { links, conflicts } = uniqueSleeperLinks(order)
      expect([...links]).toEqual([['c', '789']])
      expect(conflicts).toEqual(new Set(['a', 'b', 'd']))
    }
  })
})
