import { expect, it } from 'vitest'
import { editDraftPlayers } from '@/lib/league-trade-engine/draftCounterEdit'

const players = [{ id: 'a', name: 'Lee' }, { id: 'b', name: 'Lee' }]
const selected = ['a']
const swap = { from: 0 as const, removeId: 'a', addId: 'b' }

it('adds, swaps and removes by roster ID without mutating the original draft', () => {
  expect(editDraftPlayers(swap, selected, players, [])).toEqual({ ids: ['b'], added: players[1] })
  expect(editDraftPlayers({ ...swap, removeId: null }, selected, players, [])?.ids).toEqual(['a', 'b'])
  expect(editDraftPlayers({ ...swap, addId: null }, ['a', 'b'], players, [])?.ids).toEqual(['b'])
  expect(selected).toEqual(['a'])
})

it('refuses duplicate, ambiguous, repeated or stale edits', () => {
  expect(editDraftPlayers(swap, ['b'], players, [])).toBeNull()
  expect(editDraftPlayers(swap, ['a', 'a'], players, [])).toBeNull()
  expect(editDraftPlayers(swap, selected, players, [{ id: 'b' }])).toBeNull()
  expect(editDraftPlayers(swap, selected, players.slice(0, 1), [])).toBeNull()
  expect(editDraftPlayers(swap, selected, [...players, players[1]!], [])).toBeNull()
  expect(editDraftPlayers({ ...swap, addId: 'a' }, selected, players, [])).toBeNull()
})
