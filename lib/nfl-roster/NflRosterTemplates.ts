/**
 * [NEW] lib/nfl-roster/NflRosterTemplates.ts
 * NFL roster templates per league type. Each template defines starter slots,
 * bench, IR, taxi, devy, and optional IDP/superflex/C2C sections.
 */

import { newIdpLeagueSlots } from '@/lib/idp/idpLineup'

export interface RosterSlotDef {
  key: string
  label: string
  shortLabel: string
  color: string
  category: 'offense' | 'flex' | 'kicker' | 'dst' | 'idp' | 'bench' | 'reserve' | 'college'
  eligiblePositions: string[]
  defaultCount: number
  minCount: number
  maxCount: number
}

export interface NflRosterTemplate {
  key: string
  label: string
  leagueTypes: string[]
  slots: Record<string, number>
  description: string
}

export const FOOTBALL_FIXED_IDP_SLOTS: RosterSlotDef[] = [
  { key: 'OLB', label: 'Outside Linebacker', shortLabel: 'OLB', color: '#34d399', category: 'idp', eligiblePositions: ['OLB'], defaultCount: 0, minCount: 0, maxCount: 4 },
  { key: 'DE', label: 'Defensive End', shortLabel: 'DE', color: '#22d3ee', category: 'idp', eligiblePositions: ['DE'], defaultCount: 0, minCount: 0, maxCount: 4 },
  { key: 'DT', label: 'Defensive Tackle', shortLabel: 'DT', color: '#22d3ee', category: 'idp', eligiblePositions: ['DT'], defaultCount: 0, minCount: 0, maxCount: 4 },
  { key: 'CB', label: 'Cornerback', shortLabel: 'CB', color: '#818cf8', category: 'idp', eligiblePositions: ['CB'], defaultCount: 0, minCount: 0, maxCount: 4 },
  { key: 'S', label: 'Safety', shortLabel: 'S', color: '#818cf8', category: 'idp', eligiblePositions: ['S', 'SS', 'FS'], defaultCount: 0, minCount: 0, maxCount: 4 },
]

/**
 * All available NFL roster slot definitions.
 *
 * 🛑 `maxCount` ALSO DECIDES WHO CAN SWITCH HERE. A league moving from Sleeper keeps its lineup, and one spot over a
 * limit refuses the whole switch (lib/league/nativeScaffolding.ts). FLEX stopped at 4 and SUPERFLEX at 2, while the most
 * common Sleeper Guilly lineup has 5 FLEX: 58 Sleeper leagues on production were over a limit, 17 of them Guilly (2026-12-24).
 * The limits below fit every lineup those leagues play, except one with 17 FLEX and 15 IDP_FLEX.
 */
export const NFL_ROSTER_SLOTS: RosterSlotDef[] = [
  // Offense
  { key: 'QB', label: 'Quarterback', shortLabel: 'QB', color: '#f43f5e', category: 'offense', eligiblePositions: ['QB'], defaultCount: 1, minCount: 0, maxCount: 4 },
  { key: 'RB', label: 'Running Back', shortLabel: 'RB', color: '#14b8a6', category: 'offense', eligiblePositions: ['RB'], defaultCount: 2, minCount: 0, maxCount: 6 },
  { key: 'WR', label: 'Wide Receiver', shortLabel: 'WR', color: '#38bdf8', category: 'offense', eligiblePositions: ['WR'], defaultCount: 2, minCount: 0, maxCount: 6 },
  { key: 'TE', label: 'Tight End', shortLabel: 'TE', color: '#f59e0b', category: 'offense', eligiblePositions: ['TE'], defaultCount: 1, minCount: 0, maxCount: 4 },
  // Flex
  { key: 'FLEX', label: 'Flex (WR/RB/TE)', shortLabel: 'FLEX', color: '#a78bfa', category: 'flex', eligiblePositions: ['WR', 'RB', 'TE'], defaultCount: 1, minCount: 0, maxCount: 12 },
  { key: 'FLEX_WR_RB', label: 'Flex (WR/RB)', shortLabel: 'W/R', color: '#a78bfa', category: 'flex', eligiblePositions: ['WR', 'RB'], defaultCount: 0, minCount: 0, maxCount: 4 },
  { key: 'FLEX_WR_TE', label: 'Flex (WR/TE)', shortLabel: 'W/T', color: '#a78bfa', category: 'flex', eligiblePositions: ['WR', 'TE'], defaultCount: 0, minCount: 0, maxCount: 3 },
  { key: 'SUPERFLEX', label: 'Super Flex (QB/WR/RB/TE)', shortLabel: 'SF', color: '#ec4899', category: 'flex', eligiblePositions: ['QB', 'WR', 'RB', 'TE'], defaultCount: 0, minCount: 0, maxCount: 10 },
  // Kicker / DST
  { key: 'K', label: 'Kicker', shortLabel: 'K', color: '#6b7280', category: 'kicker', eligiblePositions: ['K'], defaultCount: 1, minCount: 0, maxCount: 2 },
  { key: 'DEF', label: 'Defense / Special Teams', shortLabel: 'DEF', color: '#64748b', category: 'dst', eligiblePositions: ['DEF'], defaultCount: 1, minCount: 0, maxCount: 2 },
  // IDP
  ...FOOTBALL_FIXED_IDP_SLOTS,
  { key: 'DL', label: 'Defensive Line', shortLabel: 'DL', color: '#22d3ee', category: 'idp', eligiblePositions: ['DE', 'DT', 'DL'], defaultCount: 0, minCount: 0, maxCount: 4 },
  { key: 'LB', label: 'Linebacker', shortLabel: 'LB', color: '#34d399', category: 'idp', eligiblePositions: ['LB', 'ILB', 'OLB'], defaultCount: 0, minCount: 0, maxCount: 4 },
  { key: 'DB', label: 'Defensive Back', shortLabel: 'DB', color: '#818cf8', category: 'idp', eligiblePositions: ['CB', 'S', 'SS', 'FS', 'DB'], defaultCount: 0, minCount: 0, maxCount: 5 },
  { key: 'IDP_FLEX', label: 'Flex (IDP)', shortLabel: 'IDP', color: '#06b6d4', category: 'idp', eligiblePositions: ['DE', 'DT', 'DL', 'LB', 'CB', 'S', 'DB'], defaultCount: 0, minCount: 0, maxCount: 10 },
  // Bench / Reserve
  { key: 'BN', label: 'Bench', shortLabel: 'BN', color: '#4b5563', category: 'bench', eligiblePositions: [], defaultCount: 6, minCount: 0, maxCount: 30 },
  { key: 'IR', label: 'Injured Reserve', shortLabel: 'IR', color: '#ef4444', category: 'reserve', eligiblePositions: [], defaultCount: 1, minCount: 0, maxCount: 25 },
  { key: 'TAXI', label: 'Taxi Squad', shortLabel: 'TAXI', color: '#8b5cf6', category: 'reserve', eligiblePositions: [], defaultCount: 0, minCount: 0, maxCount: 10 },
  { key: 'DEVY', label: 'Devy Stash', shortLabel: 'DEVY', color: '#7c3aed', category: 'reserve', eligiblePositions: [], defaultCount: 0, minCount: 0, maxCount: 10 },
  // C2C College
  { key: 'C2C_QB', label: 'College QB', shortLabel: 'cQB', color: '#f43f5e', category: 'college', eligiblePositions: ['QB'], defaultCount: 0, minCount: 0, maxCount: 2 },
  { key: 'C2C_RB', label: 'College RB', shortLabel: 'cRB', color: '#14b8a6', category: 'college', eligiblePositions: ['RB'], defaultCount: 0, minCount: 0, maxCount: 4 },
  { key: 'C2C_WR', label: 'College WR', shortLabel: 'cWR', color: '#38bdf8', category: 'college', eligiblePositions: ['WR'], defaultCount: 0, minCount: 0, maxCount: 4 },
  { key: 'C2C_TE', label: 'College TE', shortLabel: 'cTE', color: '#f59e0b', category: 'college', eligiblePositions: ['TE'], defaultCount: 0, minCount: 0, maxCount: 2 },
  { key: 'C2C_FLEX', label: 'College Flex', shortLabel: 'cFLX', color: '#a78bfa', category: 'college', eligiblePositions: ['QB', 'RB', 'WR', 'TE'], defaultCount: 0, minCount: 0, maxCount: 4 },
  { key: 'C2C_BN', label: 'College Bench', shortLabel: 'cBN', color: '#4b5563', category: 'college', eligiblePositions: [], defaultCount: 0, minCount: 0, maxCount: 20 },
]

export const NFL_SLOT_MAP = new Map(NFL_ROSTER_SLOTS.map((s) => [s.key, s]))

/** NFL roster templates by league type. */
export const NFL_ROSTER_TEMPLATES: NflRosterTemplate[] = [
  { key: 'redraft', label: 'Redraft', leagueTypes: ['redraft'], description: 'Standard NFL redraft roster.',
    slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DEF: 1, BN: 6, IR: 1 } },
  { key: 'dynasty', label: 'Dynasty', leagueTypes: ['dynasty'], description: 'Deep dynasty roster with superflex and taxi.',
    slots: { QB: 1, RB: 2, WR: 3, TE: 1, FLEX: 2, SUPERFLEX: 1, K: 0, DEF: 0, BN: 15, IR: 3, TAXI: 6 } },
  { key: 'keeper', label: 'Keeper', leagueTypes: ['keeper'], description: 'Extended keeper roster.',
    slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DEF: 1, BN: 8, IR: 1 } },
  { key: 'best_ball', label: 'Best Ball', leagueTypes: ['best_ball'], description: 'Deep best ball roster, no K/DEF.',
    // 9 starters + 9 bench = 18 seats, the 18 rounds the best ball contract drafts
    // (lib/league-concepts/bestBallDefaults.ts). BN was 12: a 21-seat roster drafted in 18 rounds left
    // three seats nothing could ever fill (best ball has no waivers).
    slots: { QB: 1, RB: 2, WR: 3, TE: 1, FLEX: 2, K: 0, DEF: 0, BN: 9 } },
  { key: 'superflex', label: 'Superflex', leagueTypes: ['redraft', 'dynasty'], description: 'Superflex variant.',
    slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, SUPERFLEX: 1, K: 1, DEF: 1, BN: 8 } },
  // What a new IDP league saves, so the lineup, this template and the IDP settings page agree (lib/idp/idpLineup.ts).
  { key: 'idp', label: 'IDP', leagueTypes: ['idp'], description: 'Individual Defensive Player roster.',
    slots: { ...newIdpLeagueSlots('NFL', { bench: 6, ir: 1 }), DEF: 0 } },
  { key: 'guillotine', label: 'Guilly', leagueTypes: ['guillotine'], description: 'Lean Guilly roster.',
    slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DEF: 1, BN: 4 } },
  { key: 'survivor', label: 'Survivor', leagueTypes: ['survivor'], description: 'Standard survivor roster.',
    slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DEF: 1, BN: 6 } },
  // The 2025 Zombie rules roster: 4 FLEX + 1 Superflex starters, 3 bench, 8 seats for an 8-round draft. It must
  // match resolveFormatRosterDefaults (lib/league/roster-defaults.ts): this template is what a new league SAVES
  // (applyDefaultNflRosterOnCreate), and the saved layout is what the lineup and draft read. It held an 11-seat
  // QB/RB/WR/TE layout until 2026-12-12 (__tests__/zombie/zombie-roster-template-matches-defaults.test.ts).
  { key: 'zombie', label: 'Zombie', leagueTypes: ['zombie'], description: 'Lean zombie roster: four flex, one superflex.',
    slots: { QB: 0, RB: 0, WR: 0, TE: 0, FLEX: 4, SUPERFLEX: 1, K: 0, DEF: 0, BN: 3 } },
  { key: 'tournament', label: 'Tournament', leagueTypes: ['tournament'], description: 'Tournament roster with moderate bench.',
    slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DEF: 1, BN: 5 } },
  { key: 'big_brother', label: 'Big Brother', leagueTypes: ['big_brother'], description: 'Big Brother roster.',
    slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DEF: 1, BN: 6 } },
  { key: 'devy', label: 'Devy Dynasty', leagueTypes: ['devy'], description: 'Devy dynasty with taxi and devy stash.',
    slots: { QB: 1, RB: 2, WR: 3, TE: 1, FLEX: 2, SUPERFLEX: 1, K: 0, DEF: 0, BN: 12, IR: 3, TAXI: 6, DEVY: 6 } },
  { key: 'c2c', label: 'C2C Football', leagueTypes: ['c2c'], description: 'College-to-Canton with NFL + NCAAF sections.',
    slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 2, SUPERFLEX: 1, K: 0, DEF: 0, BN: 12, IR: 3, TAXI: 4,
      C2C_QB: 1, C2C_RB: 2, C2C_WR: 3, C2C_TE: 1, C2C_FLEX: 2, C2C_BN: 10 } },
]

/** Resolve the default roster template for a league type. */
export function resolveNflRosterTemplate(leagueType: string): NflRosterTemplate {
  const match = NFL_ROSTER_TEMPLATES.find((t) => t.leagueTypes.includes(leagueType))
  return match ?? NFL_ROSTER_TEMPLATES[0]!
}

/** Get the slot definitions that are active (count > 0) for a config. */
export function getActiveSlots(config: Record<string, number>): RosterSlotDef[] {
  return NFL_ROSTER_SLOTS.filter((s) => (config[s.key] ?? 0) > 0 || s.category === 'bench')
}

/** Get all available slots for a sport (for the editor to show all options). */
export function getAllNflSlots(): RosterSlotDef[] {
  return NFL_ROSTER_SLOTS
}

/** Calculate total roster size from a config. */
export function calculateRosterSize(config: Record<string, number>): { starters: number; bench: number; total: number } {
  let starters = 0, bench = 0
  for (const [key, count] of Object.entries(config)) {
    const slot = NFL_SLOT_MAP.get(key)
    if (!slot || count <= 0) continue
    if (slot.category === 'bench' || slot.category === 'reserve') bench += count
    else starters += count
  }
  return { starters, bench, total: starters + bench }
}
