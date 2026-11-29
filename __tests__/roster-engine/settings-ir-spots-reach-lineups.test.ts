/**
 * 2026-11-29, area 5: the Settings hub's "Injury Reserve Spots" saved only `League.irSlots`, while lineups count IR
 * seats from the saved slot map — so raising IR from 1 to 3 still refused a second player on IR. The save now writes
 * the count into the layout through the roster editor's writer.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  slots: { PG: 1, SG: 1, SF: 1, PF: 1, C: 1, UTIL: 2, BN: 3, IL: 1 } as Record<string, number>,
  written: [] as Array<{ slots: Record<string, number>; templateKey: string }>,
  refuse: null as string | null,
}))

vi.mock('@/lib/prisma', () => ({ prisma: { league: { findUnique: vi.fn(async () => ({ sport: 'NBA', leagueType: 'redraft' })), update: vi.fn() } } }))
vi.mock('@/lib/roster-engine/RosterEngineRegistry', () => ({
  getRosterEngineRegistry: () => ({ getService: () => ({
    getConfig: async () => ({ slots: h.slots }),
    resolveDefaultTemplate: () => ({ slots: { PG: 1, BN: 3, IL: 2 } }),
  }) }),
}))
vi.mock('@/lib/roster-engine/UnifiedRosterConfigService', () => ({
  writeLeagueRosterConfig: vi.fn(async (_id: string, config: { slots: Record<string, number>; templateKey: string }) => {
    if (h.refuse) throw new Error(h.refuse)
    h.written.push(config)
  }),
}))

import { applyIrSlotsToRosterLayout, injuredReserveSlotCount, slotsWithIrCount } from '@/lib/roster-engine/irSlotsColumn'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'

beforeEach(() => { h.written.length = 0; h.refuse = null })

describe('Settings IR spots reach the layout lineups are checked against', () => {
  it('sets the IR seats, keeping the sport’s own name for them (NBA: IL) and every other slot', () => {
    const next = slotsWithIrCount(h.slots, 3)!
    expect(next).toEqual({ PG: 1, SG: 1, SF: 1, PF: 1, C: 1, UTIL: 2, BN: 3, IL: 3 })
    expect(injuredReserveSlotCount(next)).toBe(3)
  })

  it('the lineup rules then allow three on IR', () => {
    const next = slotsWithIrCount(h.slots, 3)!
    const settings = { roster: { config: { sections: [{ key: 'primary', slots: next }] } } }
    expect(resolveRedraftRosterConfig('NBA', settings).irSlots).toBe(3)
  })

  it('a layout with no IR takes the sport template’s name; zero removes the seats', () => {
    expect(slotsWithIrCount({ QB: 1, BN: 6 }, 2, 'IR')).toEqual({ QB: 1, BN: 6, IR: 2 })
    expect(injuredReserveSlotCount(slotsWithIrCount(h.slots, 0)!)).toBe(0)
    expect(slotsWithIrCount(h.slots, 1)).toBeNull()
  })

  it('writes through the roster editor’s writer, and only when the count changes', async () => {
    expect(await applyIrSlotsToRosterLayout('l1', 3, 'u1')).toBeNull()
    expect(h.written).toEqual([{ templateKey: 'custom', slots: { PG: 1, SG: 1, SF: 1, PF: 1, C: 1, UTIL: 2, BN: 3, IL: 3 } }])
    await applyIrSlotsToRosterLayout('l1', 1, 'u1')
    expect(h.written).toHaveLength(1)
  })

  it('a count the layout refuses comes back as the reason, so the save can fail visibly', async () => {
    h.refuse = 'IL: max 5'
    expect(await applyIrSlotsToRosterLayout('l1', 9, 'u1')).toBe('IL: max 5')
  })
})
