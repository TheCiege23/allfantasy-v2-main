/**
 * IDP roster presets: Beginner, Standard, Advanced (and custom via overrides).
 * Returns starter_slots + flex_definitions compatible with RosterDefaults.
 * PROMPT 2/6.
 */

import type { RosterDefaults } from '@/lib/sport-defaults/types'
import type { SportType } from '@/lib/sport-defaults/types'
import type { IdpPositionMode, IdpRosterPreset, IdpSlotOverrides } from './types'

/** Base football offensive slots (no DST for IDP leagues; offense + IDP). */
const FOOTBALL_IDP_OFFENSE_STARTER_SLOTS: Record<'NFL' | 'NCAAF', Record<string, number>> = {
  NFL: {
    QB: 1,
    RB: 2,
    WR: 2,
    TE: 1,
    FLEX: 1,
    K: 1,
  },
  NCAAF: {
    QB: 1,
    RB: 2,
    WR: 2,
    TE: 1,
    FLEX: 1,
    SUPERFLEX: 1,
    K: 1,
  },
}

const FOOTBALL_IDP_OFFENSE_FLEX: Record<'NFL' | 'NCAAF', Array<{ slotName: string; allowedPositions: string[] }>> = {
  NFL: [{ slotName: 'FLEX', allowedPositions: ['RB', 'WR', 'TE'] }],
  NCAAF: [
    { slotName: 'FLEX', allowedPositions: ['RB', 'WR', 'TE'] },
    { slotName: 'SUPERFLEX', allowedPositions: ['QB', 'RB', 'WR', 'TE'] },
  ],
}

function resolveIdpSport(sportType?: SportType | null): 'NFL' | 'NCAAF' {
  return sportType === 'NCAAF' ? 'NCAAF' : 'NFL'
}

/** Base NFL offense preserved for backward compatibility in existing callers. */
const NFL_OFFENSE_STARTER_SLOTS: Record<string, number> = {
  QB: 1,
  RB: 2,
  WR: 2,
  TE: 1,
  FLEX: 1,
  K: 1,
  // DST: 0 for IDP — not included
}

const NFL_OFFENSE_FLEX = [{ slotName: 'FLEX', allowedPositions: ['RB', 'WR', 'TE'] }]

type NamedPreset = Exclude<IdpRosterPreset, 'custom'>

/**
 * Each preset, in grouped spots (DL / LB / DB) and in split ones (DE / DT / LB / CB / S). A preset starts the same number of
 * defenders either way, so the position mode changes which defenders fit and never how many.
 *
 * 🛑 Until 2026-12-25 half the choices did nothing: "Advanced" in grouped spots was the Standard layout, and in split spots
 * all three presets were the Advanced one.
 */
const GROUPED_PRESETS: Record<NamedPreset, Record<string, number>> = {
  beginner: { DL: 1, LB: 2, DB: 2, IDP_FLEX: 1 },
  standard: { DL: 2, LB: 2, DB: 2, IDP_FLEX: 2 },
  advanced: { DL: 3, LB: 3, DB: 4, IDP_FLEX: 1 },
}
const SPLIT_PRESETS: Record<NamedPreset, Record<string, number>> = {
  beginner: { DE: 1, LB: 2, CB: 1, S: 1, IDP_FLEX: 1 },
  standard: { DE: 1, DT: 1, LB: 2, CB: 1, S: 1, IDP_FLEX: 2 },
  advanced: { DE: 2, DT: 1, LB: 3, CB: 2, S: 2, IDP_FLEX: 1 },
}

function idpFlexDefinitions(positionMode: IdpPositionMode, sportType?: SportType | null): Array<{ slotName: string; allowedPositions: string[] }> {
  const resolvedSport = resolveIdpSport(sportType)
  const allIdp = ['DE', 'DT', 'LB', 'CB', 'S']
  const flexDefs: Array<{ slotName: string; allowedPositions: string[] }> = [
    ...(FOOTBALL_IDP_OFFENSE_FLEX[resolvedSport] ?? NFL_OFFENSE_FLEX),
    { slotName: 'DL', allowedPositions: ['DE', 'DT'] },
    { slotName: 'DB', allowedPositions: ['CB', 'S'] },
    { slotName: 'IDP_FLEX', allowedPositions: allIdp },
  ]
  return flexDefs
}

/**
 * Build IDP starter_slots from preset + optional overrides.
 * For custom preset, only overrides are used (no preset shape).
 */
export function buildIdpStarterSlots(
  preset: IdpRosterPreset,
  overrides: IdpSlotOverrides | null,
  positionMode: IdpPositionMode
): Record<string, number> {
  const counts = Object.entries(overrides ?? {}).filter(([slot]) => slot !== 'bench' && slot !== 'ir')
  if (preset === 'custom' && overrides) return Object.fromEntries(counts.filter(([, count]) => count > 0))
  const named = preset === 'custom' ? 'standard' : preset
  // Hybrid is grouped for the two smaller presets and split for the large one.
  const split = positionMode === 'advanced' || (positionMode === 'hybrid' && named === 'advanced')
  const idpSlots = { ...(split ? SPLIT_PRESETS : GROUPED_PRESETS)[named] }
  for (const [slot, count] of counts) if (slot in idpSlots) idpSlots[slot] = count
  return idpSlots
}

/**
 * Get full RosterDefaults for an IDP league from preset and config.
 * Merges NFL offense + IDP slots; bench/IR from config or defaults.
 */
export function getRosterDefaultsForIdpPreset(
  preset: IdpRosterPreset,
  overrides: IdpSlotOverrides | null,
  positionMode: IdpPositionMode,
  benchSlots: number = 7,
  irSlots: number = 2,
  sportType?: SportType | null
): Pick<RosterDefaults, 'starter_slots' | 'bench_slots' | 'IR_slots' | 'flex_definitions'> {
  const resolvedSport = resolveIdpSport(sportType)
  const idpSlots = buildIdpStarterSlots(preset, overrides, positionMode)
  const offenseSlots =
    FOOTBALL_IDP_OFFENSE_STARTER_SLOTS[resolvedSport] ??
    NFL_OFFENSE_STARTER_SLOTS
  const starter_slots = { ...offenseSlots, ...idpSlots }
  const bench_slots = overrides?.bench ?? benchSlots
  const IR_slots = overrides?.ir ?? irSlots
  const flex_definitions = idpFlexDefinitions(positionMode, resolvedSport)
  return {
    starter_slots,
    bench_slots,
    IR_slots,
    flex_definitions,
  }
}

/**
 * Get roster defaults for display/API (full RosterDefaults shape).
 */
export function getFullRosterDefaultsForIdp(
  preset: IdpRosterPreset,
  overrides: IdpSlotOverrides | null,
  positionMode: IdpPositionMode,
  benchSlots: number = 7,
  irSlots: number = 2,
  sportType?: SportType | null
): RosterDefaults {
  const resolvedSport = resolveIdpSport(sportType)
  const partial = getRosterDefaultsForIdpPreset(preset, overrides, positionMode, benchSlots, irSlots, resolvedSport)
  return {
    sport_type: resolvedSport,
    ...partial,
    taxi_slots: 0,
    devy_slots: 0,
  }
}
