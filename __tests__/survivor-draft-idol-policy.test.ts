import { describe, expect, it } from 'vitest'
import { assignPooledDraftIdolHolders } from '@/lib/survivor/survivorIdolPoolPlacement'
import { resolveSurvivorIdolTypeIds } from '@/lib/survivor/survivorIdolDraw'
import { BUNDLED_SURVIVOR_IDOL_TYPES } from '@/lib/survivor/survivorIdolTypes'
import {
  parseSurvivorDraftIdolPolicy,
  survivorDraftDrawCount,
  survivorDraftHolderTarget,
} from '@/lib/survivor/survivorDraftIdolPolicy'

const drafters = Array.from({ length: 32 }, (_, i) => ({
  playerId: 'player-' + i, ownerUserId: 'manager-' + i,
}))
const sixExtras = Array.from({ length: 6 }, (_, i) => ({
  playerId: 'extra-' + i, ownerUserId: 'manager-0',
}))

describe('Survivor draft idol coverage', () => {
  it.each([6, 8, 12, 15, 18, 20, 24, 30, 32])('rounds within the commissioner range with a cast of %i', size => {
    expect(survivorDraftHolderTarget(size, 25)).toBe(Math.ceil(size * .25))
    expect(survivorDraftHolderTarget(size, 40)).toBe(Math.floor(size * .4))
  })

  it('validates the requested percentage and duplicate setting', () => {
    expect(parseSurvivorDraftIdolPolicy({ holderPercentage: 40, allowMultiple: false }))
      .toEqual({ holderPercentage: 40, allowMultiple: false })
    expect(parseSurvivorDraftIdolPolicy({ holderPercentage: 41, allowMultiple: false })).toBeNull()
    expect(parseSurvivorDraftIdolPolicy({ holderPercentage: 30, allowMultiple: 'false' })).toBeNull()
  })

  it('scales the balanced draw and extends manually selected powers at the largest cast', () => {
    const drawCount = survivorDraftDrawCount(6, 32, { holderPercentage: 40, allowMultiple: false })
    expect(drawCount).toBe(12)
    const random = resolveSurvivorIdolTypeIds(BUNDLED_SURVIVOR_IDOL_TYPES,
      { mode: 'random', count: 6, pickedTypeIds: [], drawCount }, () => 0)
    expect(random.ok && random.typeIds).toHaveLength(12)

    const pickedTypeIds = ['immunity', 'vote-steal']
    const manual = resolveSurvivorIdolTypeIds(BUNDLED_SURVIVOR_IDOL_TYPES,
      { mode: 'pick', count: pickedTypeIds.length, pickedTypeIds, drawCount }, () => 0)
    expect(manual.ok && manual.typeIds).toHaveLength(12)
    expect(manual.ok && new Set(manual.typeIds)).toEqual(new Set(pickedTypeIds))
  })

  it('moves excess bindings off a 12-manager draft, with a fixed four-holder ceiling', () => {
    const drafted = drafters.slice(0, 12)
    const idols = drafted.slice(0, 7).map(pick => ({ id: pick.playerId, playerId: pick.playerId }))
    const assigned = assignPooledDraftIdolHolders({
      idols, drafted, managerCount: 12, policy: { holderPercentage: 40, allowMultiple: false }, seed: 9,
    })
    expect(assigned.size).toBe(4)
    expect(new Set(Array.from(assigned.values(), pick => pick.ownerUserId)).size).toBe(4)
  })

  it('fills the 25 percent minimum from eligible drafted players when every hidden player went undrafted', () => {
    const drafted = drafters.slice(0, 12)
    const idols = drafters.slice(12, 19).map(pick => ({ id: pick.playerId, playerId: pick.playerId }))
    const assigned = assignPooledDraftIdolHolders({
      idols, drafted, managerCount: 12, policy: { holderPercentage: 25, allowMultiple: false }, seed: 9,
    })
    expect(assigned.size).toBe(3)
    expect(new Set(Array.from(assigned.values(), pick => pick.ownerUserId)).size).toBe(3)
  })

  it('prioritizes covering distinct managers before assigning a duplicate', () => {
    const drafted = [...drafters, ...sixExtras]
    const idols = [...drafters.slice(0, 6), ...sixExtras].map(pick => ({ id: pick.playerId, playerId: pick.playerId }))
    const assigned = assignPooledDraftIdolHolders({
      idols, drafted, managerCount: 32, policy: { holderPercentage: 40, allowMultiple: true }, seed: 2,
    })
    expect(assigned.size).toBe(12)
    expect(new Set(Array.from(assigned.values(), pick => pick.ownerUserId)).size).toBe(12)
  })

  it('allows an extra draft idol to stay only when the commissioner turns the setting on', () => {
    const drafted = [...drafters, ...sixExtras]
    const idols = [...drafters.slice(0, 8), ...sixExtras].map(pick => ({ id: pick.playerId, playerId: pick.playerId }))
    const assign = (allowMultiple: boolean) => assignPooledDraftIdolHolders({
      idols, drafted, managerCount: 32, policy: { holderPercentage: 25, allowMultiple }, seed: 2,
    })
    expect(assign(false).size).toBe(8)
    expect(assign(true).size).toBe(14)
  })
})
