import { describe, expect, it } from 'vitest'
import { hasPlayerCopy, inventoryLot } from '@/lib/live-draft-engine/draftInventory'

describe('draft inventory boundaries', () => {
  const picks = [{ playerId: 'p', rosterId: 'one' }, { playerId: 'p', rosterId: 'two' }]
  it('defaults to a single copy and rejects a repeated holder or exhausted inventory', () => {
    expect(hasPlayerCopy(picks, 'p', 'three')).toBe(false)
    expect(hasPlayerCopy(picks, 'p', 'three', 2)).toBe(false)
    expect(hasPlayerCopy(picks, 'p', 'two', 3)).toBe(false)
    expect(hasPlayerCopy(picks, 'p', 'three', 3)).toBe(true)
  })
  const lot = { id: 'lot', sourceRosterId: 'one', assetType: 'faab', faabAmount: 10, isAvailable: true }
  const board = { draftModeLabel: 'dispersal', draftType: 'snake', dispersalPoolConfig: { assets: [lot] } }
  const pick = { playerId: 'lot', rosterId: 'two', assetType: 'dispersal_asset', faabAmount: 500 }
  it('accepts only the server amount and rejects an ambiguous or unavailable lot', () => {
    expect(inventoryLot(board, pick)).toEqual(lot)
    expect(inventoryLot({ ...board, draftModeLabel: 'rookie' }, pick)).toBeNull()
    expect(inventoryLot(board, { ...pick, rosterId: 'one' })).toBeNull()
    expect(inventoryLot(board, { ...pick, playerId: 'missing' })).toBeNull()
    for (const assets of [[lot, lot], [{ ...lot, settled: true }], [{ ...lot, faabAmount: -1 }]]) {
      expect(inventoryLot({ ...board, dispersalPoolConfig: { assets } }, pick)).toBeNull()
    }
  })
})
