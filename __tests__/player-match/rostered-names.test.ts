/** Hiding a rostered player nobody can look up by id from a list of who is free, by his name. */
import { describe, expect, it } from 'vitest'
import { nameAmong, nameKeys, rosterMetadataById } from '@/lib/player-match/rosteredNames'

describe('rosterMetadataById', () => {
  it('reads the names every roster stored, and never takes an id for one', () => {
    const out = rosterMetadataById([
      { player_metadata: { '55': { name: '55', position: 'C', team: 'BOS' }, '466.p.7': { name: ' Pat Point ', position: 'PG', team: 'BOS' } } },
      null, { player_metadata: [] }, { player_metadata: { '466.p.7': { name: 'Second Word' } } },
    ])
    expect(out.get('55')!.name).toBe('')
    expect(out.get('466.p.7')).toEqual({ name: 'Pat Point', position: 'PG', team: 'BOS' })
  })
})

describe('nameAmong', () => {
  const held = nameAmong([{ keys: nameKeys('Mitchell Robinson') }, { keys: nameKeys('Luka Dončić') }])
  it('meets accents, suffixes and nicknames, and no other man', () => {
    expect(['Mitch Robinson', 'Mitchell Robinson Jr.', 'Luka Doncic'].map((n) => held(n))).toEqual([true, true, true])
    expect(['Orlando Robinson', 'Mitchell', '', null].map((n) => held(n))).toEqual([false, false, false, false])
  })
})
