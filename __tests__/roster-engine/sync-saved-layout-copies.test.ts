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

  it('keeps the flex spelling the league’s own flex definitions use (FLEX, not FLX)', () => {
    const zombie = { rosterSettings: { benchSlots: 3, irSlots: 0, starterSlots: { FLEX: 4, SUPERFLEX: 1 }, flexDefinitions: [{ slotName: 'FLEX', allowedPositions: ['RB', 'WR', 'TE'] }, { slotName: 'SUPERFLEX', allowedPositions: ['QB', 'RB', 'WR', 'TE'] }] } }
    const s = syncSavedLayoutCopies('NFL', zombie, { K: 0, BN: 3, QB: 1, RB: 2, TE: 1, WR: 2, DEF: 0, FLEX: 2 })
    expect((s.rosterSettings as Record<string, unknown>).starterSlots).toEqual({ QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 2 })
  })

  it('rewrites a rosterTemplate block whole, in the sport’s own reserve name (NBA IL)', () => {
    // Production's "NBA guilly" template, edited in Settings to 4 UTIL + Super-UTIL, 4 BN, 1 IL.
    const guilly = { rosterTemplate: {
      irSlots: 2, benchSlots: 3, rosterSlots: 10, totalRosterSlots: 15, draftableRosterSlots: 13, reserveSlots: { IL: 2 },
      starterSlots: { C: 2, F: 1, G: 1, PF: 1, PG: 1, SF: 1, SG: 1, UTIL: 2 },
      rosterSlotMap: { C: 2, F: 1, G: 1, BN: 3, IL: 2, PF: 1, PG: 1, SF: 1, SG: 1, UTIL: 2 },
      rosterSlotOrder: ['PG', 'SG', 'G', 'SF', 'PF', 'F', 'C', 'C', 'UTIL', 'UTIL', 'BN', 'BN', 'BN', 'IL', 'IL'],
      starterSlotOrder: ['PG', 'SG', 'G', 'SF', 'PF', 'F', 'C', 'C', 'UTIL', 'UTIL'],
      flexDefinitions: [{ slotName: 'UTIL', allowedPositions: ['PG', 'SG', 'SF', 'PF', 'C'] }],
    } }
    const rt = syncSavedLayoutCopies('NBA', guilly, { C: 0, BN: 4, IL: 1, PG: 0, UTIL: 4, SUPER_UTIL: 1 }).rosterTemplate as Record<string, unknown>
    expect(rt).toMatchObject({
      starterSlots: { UTIL: 4, SUPER_UTIL: 1 }, benchSlots: 4, irSlots: 1, reserveSlots: { IL: 1 },
      rosterSlotMap: { UTIL: 4, SUPER_UTIL: 1, BN: 4, IL: 1 },
      starterSlotOrder: ['UTIL', 'UTIL', 'UTIL', 'UTIL', 'SUPER_UTIL'],
      rosterSlotOrder: ['UTIL', 'UTIL', 'UTIL', 'UTIL', 'SUPER_UTIL', 'BN', 'BN', 'BN', 'BN', 'IL'],
      rosterSlots: 5, draftableRosterSlots: 9, totalRosterSlots: 10,
    })
    expect(rt.flexDefinitions).toEqual(guilly.rosterTemplate.flexDefinitions)
  })

  it('orders a non-football lineup in the sport’s own order, not the saved map’s key order', () => {
    // jsonb hands the editor map back sorted by key length then alphabet: C, 1B, 2B, 3B, OF, RP, SP, SS.
    const slots = { C: 1, '1B': 1, '2B': 1, '3B': 1, BN: 6, IL: 2, OF: 3, RP: 2, SP: 2, SS: 1 }
    const next = syncSavedLayoutCopies('MLB', { starter_slot_order: [] }, slots)
    expect(next.starter_slot_order).toEqual(['C', '1B', '2B', '3B', 'SS', 'OF', 'OF', 'OF', 'SP', 'SP', 'RP', 'RP'])
    const nba = syncSavedLayoutCopies('NBA', { starter_slot_order: [] }, { C: 1, F: 1, G: 1, PF: 1, PG: 1, SF: 1, SG: 1, UTIL: 2 })
    expect(nba.starter_slot_order).toEqual(['PG', 'SG', 'G', 'SF', 'PF', 'F', 'C', 'UTIL', 'UTIL'])
  })

  it('keeps MLB’s IL+ as its own slot, never folded into IL (owner, 2026-11-30)', () => {
    const slots = { C: 1, '1B': 1, BN: 6, IL: 2, IL_PLUS: 2 }
    const block = { irSlots: 3, benchSlots: 6, reserveSlots: { IL: 2, NA: 1 }, rosterSlotMap: { C: 1, '1B': 1, BN: 6, IL: 2, NA: 1 }, rosterSlotOrder: [] }
    const next = syncSavedLayoutCopies('MLB', { ir_slots: 3, roster_slot_order: [], rosterTemplate: block }, slots)
    const t = next.rosterTemplate as Record<string, unknown>
    expect(t.reserveSlots).toEqual({ IL: 2, IL_PLUS: 2 })
    expect(t.rosterSlotMap).toMatchObject({ IL: 2, IL_PLUS: 2 })
    expect(t.rosterSlotMap).not.toHaveProperty('NA')
    expect(next.roster_slot_order).toEqual(['C', '1B', 'BN', 'BN', 'BN', 'BN', 'BN', 'BN', 'IL', 'IL', 'IL_PLUS', 'IL_PLUS'])
    // Reserve room is the total, as every reader of irSlots counts it.
    expect(t.irSlots).toBe(4)
    expect(next.ir_slots).toBe(4)
  })
})
