/**
 * 2026-11-29: a Settings roster edit in an NFL redraft league was saved, shown in Settings and enforced by
 * one lineup-save path, while the Team screen kept showing the creation-time layout — `readSavedRosterLayout`
 * reads `starter_slots` / `rosterSettings` before the editor's `roster.config`. The editor's save now
 * rewrites every copy the league carries (`syncSavedLayoutCopies`). The fixture is the layout production's
 * NFL 8-team redraft league actually carries.
 */
import { describe, expect, it } from 'vitest'

import { syncSavedLayoutCopies } from '@/lib/roster-engine/syncSavedLayoutCopies'
import { readSavedRosterLayout } from '@/lib/redraft-core-contract/savedRosterLayout'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'

const NFL_LEAGUE = {
  roster: { config: { sections: [{ key: 'primary', slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DEF: 1, BN: 6, IR: 1 } }] } },
  rosterSettings: {
    irSlots: 1, taxiSlots: 0, benchSlots: 6, rosterMode: 'redraft', rosterSize: 15, rosterSlots: 9,
    starterSlots: { K: 1, QB: 1, RB: 2, TE: 1, WR: 2, DEF: 1, FLX: 1 },
    flexDefinitions: [{ slotName: 'FLX', allowedPositions: ['RB', 'WR', 'TE'] }],
    rosterPositions: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLX', 'K', 'DEF', 'BN', 'IR'],
    rosterSlotOrder: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLX', 'K', 'DEF', 'BN', 'BN', 'BN', 'BN', 'BN', 'BN', 'IR'],
    starterSlotOrder: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLX', 'K', 'DEF'],
    compactRosterSlotOrder: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLX', 'K', 'DEF', 'BN'],
  },
} as Record<string, unknown>

// The commissioner drops the kicker, adds a superflex and a seventh bench spot.
const EDIT = { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, SUPER_FLEX: 1, DEF: 1, BN: 7, IR: 1 }
const editedSettings = (base: Record<string, unknown>) => ({
  ...syncSavedLayoutCopies('NFL', base, EDIT),
  roster: { config: { sections: [{ key: 'primary', slots: EDIT }] } },
})

describe('a Settings roster edit reaches every reader', () => {
  it('control: writing only roster.config (the old save) leaves the Team screen on the old layout', () => {
    const oldSave = { ...NFL_LEAGUE, roster: { config: { sections: [{ key: 'primary', slots: EDIT }] } } }
    expect(readSavedRosterLayout('NFL', oldSave)!.starterOrder).toContain('K')
  })

  it('the Team screen layout, the lineup validator and the stored copies all show the edit', () => {
    const s = editedSettings(NFL_LEAGUE)
    const layout = readSavedRosterLayout('NFL', s)!
    expect(layout.starterOrder).toEqual(['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLX', 'SF', 'DEF'])
    expect(layout.benchSlots).toBe(7)
    expect(Object.fromEntries(resolveRedraftRosterConfig('NFL', s).starterCapacities)).toEqual({ QB: 1, RB: 2, WR: 2, TE: 1, FLX: 1, SF: 1, DEF: 1 })
    const rs = s.rosterSettings as Record<string, unknown>
    expect(rs.starterSlots).toEqual({ QB: 1, RB: 2, WR: 2, TE: 1, FLX: 1, SF: 1, DEF: 1 })
    expect(rs.starterSlotOrder).toEqual(layout.starterOrder)
    expect(rs.rosterPositions).toEqual([...layout.starterOrder, 'BN', 'IR'])
    expect((rs.rosterSlotOrder as string[]).filter((x) => x === 'BN')).toHaveLength(7)
    expect(rs).toMatchObject({ benchSlots: 7, irSlots: 1, rosterSlots: 9, rosterSize: 16 })
  })

  it('keeps flex eligibility and adds no key the league did not carry', () => {
    const s = editedSettings(NFL_LEAGUE)
    expect((s.rosterSettings as Record<string, unknown>).flexDefinitions).toEqual((NFL_LEAGUE.rosterSettings as Record<string, unknown>).flexDefinitions)
    for (const key of ['starter_slots', 'starter_slot_order', 'rosterTemplate', 'roster_positions', 'bench_slots']) expect(key in s).toBe(false)
  })

  it('rewrites the legacy top-level copies a league does carry', () => {
    const legacy = { starter_slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLX: 1, K: 1, DEF: 1 }, starter_slot_order: ['QB', 'K'], bench_slots: 6 }
    const s = syncSavedLayoutCopies('NFL', legacy, EDIT)
    expect(s.starter_slots).toEqual({ QB: 1, RB: 2, WR: 2, TE: 1, FLX: 1, SF: 1, DEF: 1 })
    expect(s.starter_slot_order).toEqual(['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLX', 'SF', 'DEF'])
    expect(s.bench_slots).toBe(7)
  })

  it('basketball keeps its own slot names (SF is a small forward) and moves totals by the change', () => {
    const nba = { rosterSettings: { benchSlots: 3, irSlots: 2, rosterSize: 13, rosterSlots: 10, totalRosterSlots: 15, starterSlots: { PG: 1, SG: 1, G: 1, SF: 1, PF: 1, F: 1, C: 2, UTIL: 2 } } }
    const s = syncSavedLayoutCopies('NBA', nba, { PG: 1, SG: 1, SF: 1, PF: 1, C: 1, UTIL: 4, BN: 4, IL: 1 })
    expect((s.rosterSettings as Record<string, unknown>)).toMatchObject({
      starterSlots: { PG: 1, SG: 1, SF: 1, PF: 1, C: 1, UTIL: 4 },
      benchSlots: 4, irSlots: 1, rosterSlots: 9, rosterSize: 13, totalRosterSlots: 14,
    })
  })
})
