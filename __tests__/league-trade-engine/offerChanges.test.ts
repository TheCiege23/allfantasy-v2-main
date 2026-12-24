/** Turning an offer in the league trade engine into the counter planner's question, and its ideas back into whole offers. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { changes } = vi.hoisted(() => ({ changes: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/decision-os/trade/loadTradeAdvice', () => ({ loadTradeChanges: changes }))

import { itemsForIdea, planOfferChanges } from '@/lib/league-trade-engine/offerChanges'
import type { TradeAssetInput } from '@/lib/league-trade-engine/types'

const row = (itemType: TradeAssetInput['itemType'], itemReference: string | null, from = 'me', over: Partial<TradeAssetInput> = {}): TradeAssetInput =>
  ({ itemType, itemReference, fromRosterId: from, toRosterId: from === 'me' ? 'them' : 'me', faabAmount: null, metadata: {}, ...over })
const player = (id: string) => ({ kind: 'player' as const, id, name: `N ${id}` })
const pick = (round: number, original: string, id: string | null = `fdp:2027:${round}:${original}`, season = 2027) =>
  ({ kind: 'pick' as const, id, name: `${season} round ${round} pick`, season, round, originalRosterId: original })
const faab = (amount: number) => ({ kind: 'faab' as const, name: `$${amount} FAAB`, amount })
const build = (items: TradeAssetInput[], give: Parameters<typeof itemsForIdea>[0]['idea']['give'], get: Parameters<typeof itemsForIdea>[0]['idea']['get']) =>
  itemsForIdea({ items, idea: { give, get }, rosterId: 'me', otherRosterId: 'them', season: 2026 })

const mine = row('player', 'a1')
const theirs = row('player', 'b1', 'them')

describe('the whole changed offer', () => {
  it('keeps every item that stays exactly as it was, and adds the one that is new', () => {
    const first = row('future_pick', 'fdp:2027:1:me', 'me', { metadata: { label: 'My first' } })
    const out = build([mine, first, theirs], [player('a1'), pick(1, 'me')], [player('b1'), player('b2')])!
    expect(out[0]).toBe(mine)
    expect(out[1]).toBe(first)
    expect(out[2]).toBe(theirs)
    expect(out[3]).toEqual({ itemType: 'player', itemReference: 'b2', fromRosterId: 'them', toRosterId: 'me', faabAmount: null, metadata: { playerName: 'N b2' } })
  })

  it('swaps a player, holds one back, and finds a player saved under a Sleeper prefix', () => {
    expect(build([mine, theirs], [player('a2')], [player('b1')])!.map((item) => item.itemReference)).toEqual(['a2', 'b1'])
    expect(build([mine, row('player', 'a2'), theirs], [player('a1')], [player('b1')])!.map((item) => item.itemReference)).toEqual(['a1', 'b1'])
    expect(build([row('player', 'sleeper:a1'), theirs], [player('a1')], [player('b1'), player('b2')])![0]!.itemReference).toBe('sleeper:a1')
  })

  it('sends a later season\'s pick as a future pick and this season\'s as a draft pick', () => {
    expect(build([mine, theirs], [player('a1')], [player('b1'), pick(2, 'them')])![2]).toMatchObject({ itemType: 'future_pick', itemReference: 'fdp:2027:2:them', fromRosterId: 'them', toRosterId: 'me' })
    expect(build([mine, theirs], [player('a1'), pick(2, 'me', 'rdp:s1:2:me', 2026)], [player('b1')])![1]).toMatchObject({ itemType: 'rookie_pick', itemReference: 'rdp:s1:2:me' })
  })

  it('knows a pick already in the offer by its season, round and first owner when the idea carries no id', () => {
    const sent = row('future_pick', 'fdp:2027:1:kings')
    expect(build([mine, sent, theirs], [pick(1, 'kings', null)], [player('b1')])).toEqual([sent, theirs])
    // Another team's first is not the same pick.
    expect(build([mine, sent, theirs], [pick(1, 'me', null)], [player('b1')])).toBeNull()
  })

  it('raises the FAAB line instead of adding a second one', () => {
    const money = row('faab', null, 'them', { faabAmount: 10, metadata: { amount: 10 } })
    const out = build([mine, theirs, money], [player('a1')], [player('b1'), faab(25)])!
    expect(out.filter((item) => item.itemType === 'faab')).toEqual([expect.objectContaining({ faabAmount: 25, metadata: { amount: 25 }, fromRosterId: 'them' })])
  })

  it('refuses anything but one thing in, one thing out, or both', () => {
    expect(build([mine, theirs], [player('a1')], [player('b1')])).toBeNull()
    expect(build([mine, theirs], [player('a1'), player('a2')], [player('b1'), player('b2')])).toBeNull()
    expect(build([mine, theirs], [], [player('b1')])).toBeNull()
    expect(build([mine, theirs], [player('a1')], [player('b1'), pick(2, 'them', null)])).toBeNull()
    expect(build([mine, theirs], [player('a1')], [player('b1'), faab(2.5)])).toBeNull()
  })
})

describe('asking the planner', () => {
  const names = (id: string) => `N ${id}`
  const ask = (items: TradeAssetInput[], over = {}) => planOfferChanges({ leagueId: 'L', userId: 'u', rosterId: 'me', otherRosterId: 'them', season: 2026, items, names, mode: 'answer', ...over })
  const plan = (...counters: object[]) => changes.mockResolvedValue({ partner: 'Them', partnerRosterId: 'them', note: null, counters })
  beforeEach(() => vi.clearAllMocks())

  it('asks about the same deal by roster id, and hands back exact ids for a screen to apply', async () => {
    plan({ move: 'keep', added: null, removed: 'N a1', give: [pick(1, 'kings', null)], get: [player('b1')] })
    const found = (await ask([mine, row('future_pick', 'fdp:2027:1:kings'), theirs], { chimmy: { margin: 0.1 } }))!
    expect(changes).toHaveBeenCalledWith(expect.objectContaining({ leagueId: 'L', userId: 'u', actingRosterId: 'me', opponentRosterId: 'them', counters: 'answer', chimmy: { margin: 0.1 },
      give: [expect.objectContaining({ kind: 'player', name: 'N a1', rosterPlayerId: 'a1' }), expect.objectContaining({ kind: 'pick', year: 2027, round: 1, originalRosterId: 'kings' })] }))
    expect(found.changes[0]!.idea.give).toEqual([pick(1, 'kings')])
    expect(found.changes[0]!.items).toHaveLength(2)
  })

  it('leaves out an idea that does not line up with the offer', async () => {
    plan({ give: [player('a2'), player('a3')], get: [player('b1')] }, { give: [player('a2')], get: [player('b1')] })
    expect((await ask([mine, theirs]))!.changes.map((change) => change.items[0]!.itemReference)).toEqual(['a2'])
  })

  it('does not ask about an offer it cannot read whole, or a pick with conditions', async () => {
    expect(await ask([mine, row('specialty_asset' as never, 'idol', 'them')].map((item, i) => i ? { ...item, itemType: 'future_pick', itemReference: 'x' } : item))).toBeNull()
    expect(await ask([mine])).toBeNull()
    expect(await ask([mine, row('future_pick', 'fdp:2027:1:them', 'them', { metadata: { pickTerms: { kind: 'protected', top: 3, ifProtected: 'stays' } } })])).toBeNull()
    expect(changes).not.toHaveBeenCalled()
    changes.mockResolvedValue(null)
    expect(await ask([mine, theirs])).toBeNull()
  })
})
