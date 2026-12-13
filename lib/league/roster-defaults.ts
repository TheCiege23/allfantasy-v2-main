import type { LeagueSport } from '@prisma/client'
import { NCAAB_SLOT_MAP, NCAAB_ZOMBIE_BENCH, NCAAB_ZOMBIE_STARTERS } from '@/lib/ncaab-roster/NcaabRosterTemplates'
import { NBA_SLOT_MAP, resolveNbaRosterTemplate } from '@/lib/nba-roster/NbaRosterTemplates'
import { MLB_SLOT_MAP, resolveMlbRosterTemplate } from '@/lib/mlb-roster/MlbRosterTemplates'
import { NHL_SLOT_MAP, resolveNhlRosterTemplate } from '@/lib/nhl-roster/NhlRosterTemplates'
import type { RosterSlotDef } from '@/lib/nfl-roster/NflRosterTemplates'
import { getRosterDefaults } from '@/lib/sport-defaults/SportDefaultsRegistry'
import { normalizeToSupportedSport, supportsIdpLeagueSport } from '@/lib/sport-scope'

export type FormatRosterModifierId =
  | 'superflex'
  | 'idp'
  | 'te_premium'
  | 'taxi'
  | 'devy'
  | 'c2c'
  | 'salary_cap'
  | 'best_ball'

type FormatRosterDefaults = {
  sport: LeagueSport
  starterSlots: Record<string, number>
  benchSlots: number
  irSlots: number
  taxiSlots: number
  devySlots: number
  flexDefinitions: Array<{ slotName: string; allowedPositions: string[] }>
  rosterSize: number
  modifiers: FormatRosterModifierId[]
}

function toRosterSize(slots: FormatRosterDefaults): number {
  return (
    Object.values(slots.starterSlots).reduce((sum, count) => sum + count, 0) +
    slots.benchSlots +
    slots.irSlots +
    slots.taxiSlots +
    slots.devySlots
  )
}

function normalizeVariantForRoster(
  sport: LeagueSport,
  formatId?: string | null,
  modifiers: FormatRosterModifierId[] = []
): string | undefined {
  if (modifiers.includes('idp') && supportsIdpLeagueSport(sport)) return 'IDP'
  if (formatId === 'devy') return 'devy_dynasty'
  if (formatId === 'c2c') return 'merged_devy_c2c'
  if (modifiers.includes('superflex') && sport === 'NFL') return 'SUPERFLEX'
  return undefined
}

/**
 * NBA, MLB and NHL Zombie use their roster engine's `zombie` template, the layout a new league SAVES and the
 * lineup and draft read (owner's decision, 2026-12-12). Until then this file listed 8 / 8 / 9 seats against
 * templates of 14 / 22 / 17, and NHL named an `F` slot its lineup engine does not have.
 */
function zombieDefaultsFromTemplate(
  sport: LeagueSport,
  slots: Record<string, number>,
  slotMap: ReadonlyMap<string, RosterSlotDef>,
  modifiers: FormatRosterModifierId[],
): FormatRosterDefaults {
  const starterSlots = Object.fromEntries(Object.entries(slots).filter(([key, count]) => key !== 'BN' && count > 0 && slotMap.get(key)?.category !== 'reserve'))
  const resolved: FormatRosterDefaults = {
    sport,
    starterSlots,
    benchSlots: slots.BN ?? 0,
    irSlots: 0,
    taxiSlots: 0,
    devySlots: 0,
    flexDefinitions: Object.keys(starterSlots)
      .filter(key => slotMap.get(key)?.category === 'flex')
      .map(slotName => ({ slotName, allowedPositions: [...slotMap.get(slotName)!.eligiblePositions] })),
    rosterSize: 0,
    modifiers,
  }
  resolved.rosterSize = toRosterSize(resolved)
  return resolved
}

function resolveZombieRosterDefaults(
  sport: LeagueSport,
  modifiers: FormatRosterModifierId[],
): FormatRosterDefaults {
  const idpActive = supportsIdpLeagueSport(sport) && modifiers.includes('idp')
  if (idpActive) {
    const idp = getRosterDefaults(sport, 'IDP')
    const starterSlots = { ...idp.starter_slots }
    const flexDefinitions = [...idp.flex_definitions]
    const resolved: FormatRosterDefaults = {
      sport,
      starterSlots,
      benchSlots: idp.bench_slots,
      irSlots: 0,
      taxiSlots: 0,
      devySlots: 0,
      flexDefinitions,
      rosterSize: 0,
      modifiers,
    }
    resolved.rosterSize = toRosterSize(resolved)
    return resolved
  }

  if (sport === 'NFL') {
    const resolved: FormatRosterDefaults = {
      sport: 'NFL',
      starterSlots: { FLEX: 4, SUPERFLEX: 1 },
      benchSlots: 3,
      irSlots: 0,
      taxiSlots: 0,
      devySlots: 0,
      flexDefinitions: [
        { slotName: 'FLEX', allowedPositions: ['RB', 'WR', 'TE'] },
        { slotName: 'SUPERFLEX', allowedPositions: ['QB', 'RB', 'WR', 'TE'] },
      ],
      rosterSize: 0,
      modifiers,
    }
    resolved.rosterSize = toRosterSize(resolved)
    return resolved
  }

  if (sport === 'NCAAB') {
    return {
      sport,
      starterSlots: { ...NCAAB_ZOMBIE_STARTERS },
      benchSlots: NCAAB_ZOMBIE_BENCH,
      irSlots: 0,
      taxiSlots: 0,
      devySlots: 0,
      flexDefinitions: ['G', 'F'].map(slotName => ({
        slotName,
        allowedPositions: [...NCAAB_SLOT_MAP.get(slotName)!.eligiblePositions],
      })),
      rosterSize: Object.values(NCAAB_ZOMBIE_STARTERS).reduce((sum, count) => sum + count, NCAAB_ZOMBIE_BENCH),
      modifiers,
    }
  }

  if (sport === 'NBA') return zombieDefaultsFromTemplate(sport, resolveNbaRosterTemplate('zombie').slots, NBA_SLOT_MAP, modifiers)
  if (sport === 'MLB') return zombieDefaultsFromTemplate(sport, resolveMlbRosterTemplate('zombie').slots, MLB_SLOT_MAP, modifiers)
  if (sport === 'NHL') return zombieDefaultsFromTemplate(sport, resolveNhlRosterTemplate('zombie').slots, NHL_SLOT_MAP, modifiers)

  if (sport === 'NCAAF') {
    const resolved: FormatRosterDefaults = {
      sport: 'NCAAF',
      starterSlots: { FLEX: 4, SUPERFLEX: 1 },
      benchSlots: 3,
      irSlots: 0,
      taxiSlots: 0,
      devySlots: 0,
      flexDefinitions: [
        { slotName: 'FLEX', allowedPositions: ['RB', 'WR', 'TE'] },
        { slotName: 'SUPERFLEX', allowedPositions: ['QB', 'RB', 'WR', 'TE'] },
      ],
      rosterSize: 0,
      modifiers,
    }
    resolved.rosterSize = toRosterSize(resolved)
    return resolved
  }

  const fb = getRosterDefaults(sport, undefined)
  const resolved: FormatRosterDefaults = {
    sport,
    starterSlots: { ...fb.starter_slots },
    benchSlots: 3,
    irSlots: 0,
    taxiSlots: 0,
    devySlots: 0,
    flexDefinitions: [...fb.flex_definitions],
    rosterSize: 0,
    modifiers,
  }
  resolved.rosterSize = toRosterSize(resolved)
  return resolved
}

export function resolveFormatRosterDefaults(options: {
  sport: LeagueSport | string
  formatId?: string | null
  modifiers?: FormatRosterModifierId[]
}): FormatRosterDefaults {
  const sport = normalizeToSupportedSport(options.sport)
  const modifiers = [...new Set(options.modifiers ?? [])]

  if (options.formatId === 'zombie') {
    return resolveZombieRosterDefaults(sport, modifiers)
  }

  const variant = normalizeVariantForRoster(sport, options.formatId, modifiers)
  const base = getRosterDefaults(sport, variant)

  const starterSlots = { ...base.starter_slots }
  const flexDefinitions = [...base.flex_definitions]
  let benchSlots = base.bench_slots
  let irSlots = base.IR_slots
  let taxiSlots = base.taxi_slots
  let devySlots = base.devy_slots

  if (modifiers.includes('superflex') && !('SUPERFLEX' in starterSlots) && sport === 'NFL') {
    starterSlots.SUPERFLEX = 1
    flexDefinitions.push({
      slotName: 'SUPERFLEX',
      allowedPositions: ['QB', 'RB', 'WR', 'TE'],
    })
  }

  if (modifiers.includes('taxi') && taxiSlots === 0) {
    taxiSlots = sport === 'NFL' || sport === 'NCAAF' ? 4 : 2
  }

  if (options.formatId === 'dynasty' && benchSlots < 10) {
    benchSlots = sport === 'SOCCER' ? 6 : 10
  }

  if (options.formatId === 'keeper' && benchSlots < 6) {
    benchSlots = 6
  }

  if (options.formatId === 'best_ball' && benchSlots < 8) {
    benchSlots = 8
  }

  if (options.formatId === 'salary_cap' && irSlots < 2) {
    irSlots = 2
  }

  if (options.formatId === 'devy' && devySlots === 0) {
    devySlots = sport === 'NBA' || sport === 'NCAAB' ? 5 : 6
    taxiSlots = Math.max(taxiSlots, sport === 'NBA' || sport === 'NCAAB' ? 4 : 6)
    irSlots = Math.max(irSlots, 3)
  }

  if (options.formatId === 'c2c') {
    devySlots = Math.max(devySlots, sport === 'NBA' || sport === 'NCAAB' ? 10 : 14)
    taxiSlots = Math.max(taxiSlots, sport === 'NBA' || sport === 'NCAAB' ? 4 : 6)
    irSlots = Math.max(irSlots, 3)
  }

  const resolved: FormatRosterDefaults = {
    sport,
    starterSlots,
    benchSlots,
    irSlots,
    taxiSlots,
    devySlots,
    flexDefinitions,
    rosterSize: 0,
    modifiers,
  }

  resolved.rosterSize = toRosterSize(resolved)
  return resolved
}
