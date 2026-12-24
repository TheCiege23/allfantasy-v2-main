import { expect, it } from 'vitest'
import { draftAfterChange, type DraftChange } from '@/lib/league-trade-engine/draftCounterEdit'

const player = (id: string) => ({ kind: 'player' as const, id, name: id })
const pick = (id: string) => ({ kind: 'pick' as const, id, name: id, season: 2027, round: 2, originalRosterId: 'r1' })
const faab = (amount: number) => ({ kind: 'faab' as const, name: `$${amount} FAAB`, amount })
const mine = { now: { players: ['a'], picks: ['k1'], faab: 5 }, roster: { players: [{ id: 'a' }, { id: 'b' }], picks: [{ pickId: 'k1' }, { pickId: 'k2' }, { pickId: 'k3', proposable: false }], faabRemaining: 40 } }
const theirs = { now: { players: ['z'], picks: [], faab: 0 }, roster: { players: [{ id: 'z' }, { id: 'y' }], picks: [], faabRemaining: 0 } }
const give = [player('a'), pick('k1'), faab(5)]
const get = [player('z')]
const after = (change: Partial<DraftChange>, one = mine, two = theirs) => draftAfterChange({ give, get, ...change }, one, two)

it('adds, swaps and removes a player, a pick or FAAB by id, on the one side that changes', () => {
  expect(after({ give: [player('b'), pick('k1'), faab(5)] })).toEqual({ side: 'give', next: { players: ['b'], picks: ['k1'], faab: 5 } })
  expect(after({ give: [...give, pick('k2')] })).toEqual({ side: 'give', next: { players: ['a'], picks: ['k1', 'k2'], faab: 5 } })
  expect(after({ give: [player('a'), pick('k1'), faab(12)] })?.next.faab).toBe(12)
  expect(after({ give: [player('a'), pick('k1')] })?.next.faab).toBe(0)
  expect(after({ get: [player('z'), player('y')] })).toEqual({ side: 'get', next: { players: ['z', 'y'], picks: [], faab: 0 } })
  expect(mine.now).toEqual({ players: ['a'], picks: ['k1'], faab: 5 })
})

it('refuses a change that is not one edit to the deal on screen', () => {
  expect(after({})).toBeNull()
  expect(after({ give: [player('b'), pick('k2'), faab(5)] })).toBeNull()
  expect(after({ give: [...give, player('b')], get: [player('y')] })).toBeNull()
  expect(after({ get: [] })).toBeNull()
  // The draft moved on after the suggestion was made.
  expect(after({ give: [player('b'), pick('k1'), faab(5)] }, { ...mine, now: { ...mine.now, players: ['a', 'b'], picks: ['k1', 'k2'] } })).toBeNull()
})

it('refuses an asset the roster does not hold exactly once, and money it does not have', () => {
  const adding = (asset: DraftChange['give'][number], one = mine, two = theirs) => after({ give: [...give, asset] }, one, two)
  expect(adding(player('gone'))).toBeNull()
  expect(adding(pick('k9'))).toBeNull()
  expect(adding(pick('k3'))).toBeNull()
  expect(adding({ ...pick('k2'), id: null })).toBeNull()
  expect(adding(player('a'))).toBeNull()
  expect(adding(player('b'), { ...mine, roster: { ...mine.roster, players: [{ id: 'a' }, { id: 'b' }, { id: 'b' }] } })).toBeNull()
  expect(adding(player('b'), mine, { ...theirs, roster: { ...theirs.roster, players: [{ id: 'z' }, { id: 'b' }] } })).toBeNull()
  expect(after({ give: [player('a'), pick('k1'), faab(41)] })).toBeNull()
  expect(after({ give: [player('a'), pick('k1'), faab(1.5)] })).toBeNull()
})
