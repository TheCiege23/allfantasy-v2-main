// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { harrisonIdCollision, checkPoolPin, duplicateSleeperTargets, projectionGaps, uniqueSleeperLinks } from '@/lib/draft-room/draftPoolIntegrity'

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

describe('Harrison draft pool identities', () => {
  const jr = { name: 'Marvin Harrison Jr.', playerId: 'jr' }
  const father = { name: 'Marvin Harrison', playerId: 'father' }

  it('allows either generation to be absent', () => {
    expect(harrisonIdCollision([])).toBe(false)
    expect(harrisonIdCollision([jr])).toBe(false)
    expect(harrisonIdCollision([father])).toBe(false)
  })

  it('accepts distinct IDs and ignores blank IDs', () => {
    expect(harrisonIdCollision([jr, father])).toBe(false)
    expect(harrisonIdCollision([{ ...jr, playerId: null }, { ...father, playerId: null }])).toBe(false)
    expect(harrisonIdCollision([{ ...jr, playerId: ' ' }, { ...father, playerId: ' ' }])).toBe(false)
  })

  it('detects a shared ID even on a later row or an explicit Sr. name', () => {
    expect(harrisonIdCollision([jr, father, { ...father, playerId: 'jr' }])).toBe(true)
    expect(harrisonIdCollision([{ name: 'Marvin Harrison Sr.', playerId: 'jr' }, jr])).toBe(true)
  })
})
