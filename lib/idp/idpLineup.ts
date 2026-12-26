/**
 * An IDP league's lineup: which spots are for individual defenders, and what a new league starts with.
 *
 * 🛑 A NEW IDP LEAGUE HAD NO DEFENSIVE SPOTS AT ALL (2026-12-25). An IDP league is stored as a Redraft league with an
 * `idp` variant, and its roster was picked by type alone, so it got the plain Redraft lineup: managers could not start a
 * defender, and the draft did not list one. The IDP settings page showed defensive spots all the same, because it read a
 * preset that nothing copied to the lineup. The preset is now what a new league saves, and the page edits that lineup.
 *
 * Pure: safe on the server and in the browser.
 */
import { isIdpLeagueVariant } from '@/lib/core-app/idpLeagueVariant'
import { buildIdpStarterSlots, getRosterDefaultsForIdpPreset } from './IDPRosterPresets'
import type { IdpPositionMode, IdpRosterPreset, IdpSlotOverrides } from './types'

/** Every spot the roster editor offers for an individual defender. A team defense (`DEF`) is not one. */
export const IDP_STARTER_SLOTS = ['DL', 'DE', 'DT', 'LB', 'OLB', 'DB', 'CB', 'S', 'IDP_FLEX'] as const

const IDP_STARTER_SLOT_SET = new Set<string>(IDP_STARTER_SLOTS)

type Slots = Record<string, number>

/** The individual-defender spots in a roster, zeros left out. */
export function idpStarterSlotsOf(slots: Readonly<Record<string, unknown>> | null | undefined): Slots {
  const out: Slots = {}
  for (const [slot, count] of Object.entries(slots ?? {})) {
    if (IDP_STARTER_SLOT_SET.has(slot) && Number(count) > 0) out[slot] = Number(count)
  }
  return out
}

/** The roster template a league starts from. An IDP league is stored as Redraft, so its type alone is not enough. */
export function rosterTemplateTypeOf(league: { leagueType?: string | null; leagueVariant?: string | null }): string {
  const type = league.leagueType ?? 'redraft'
  return type === 'redraft' && isIdpLeagueVariant(league.leagueVariant) ? 'idp' : type
}

/** What a new IDP league saves: the settings page's Standard preset, with the bench and IR the sport's Redraft roster has. */
export function newIdpLeagueSlots(sport: 'NFL' | 'NCAAF', reserve: { bench: number; ir: number }): Slots {
  const { starter_slots } = getRosterDefaultsForIdpPreset('standard', null, 'standard', reserve.bench, reserve.ir, sport)
  return { ...starter_slots, BN: reserve.bench, IR: reserve.ir }
}

/** `slots` with its defender spots replaced by the preset's. Offense, bench, IR and a team defense are the league's own. */
export function withIdpPreset(
  slots: Readonly<Slots>,
  choice: { preset: IdpRosterPreset; positionMode: IdpPositionMode; overrides: IdpSlotOverrides | null },
): Slots {
  const next: Slots = {}
  // A spot that goes away stays as an explicit 0, so the league's "roster changed" notice lists it.
  for (const [slot, count] of Object.entries(slots)) next[slot] = IDP_STARTER_SLOT_SET.has(slot) ? 0 : count
  return { ...next, ...buildIdpStarterSlots(choice.preset, choice.overrides, choice.positionMode) }
}

const NOT_A_STARTER = new Set(['BN', 'BENCH', 'IR', 'TAXI', 'DEVY'])

/**
 * The lineup a league actually plays, from the roster AllFantasy saved for it. Null when it has none (an imported league, whose
 * lineup is its host's).
 */
export function savedIdpLineup(sport: string, settings: unknown): { starters: Slots; bench: number; ir: number; slots: Slots } | null {
  const config = (settings as Record<string, unknown> | null | undefined)?.[`${sport.toLowerCase()}_roster_config`]
  const saved = (config as { slots?: unknown } | null | undefined)?.slots
  if (!saved || typeof saved !== 'object') return null
  const slots = Object.fromEntries(Object.entries(saved).map(([slot, count]) => [slot, Number(count) || 0]))
  const starters = Object.fromEntries(Object.entries(slots).filter(([slot, count]) => count > 0 && !NOT_A_STARTER.has(slot)))
  return Object.keys(starters).length ? { starters, bench: slots.BN ?? 0, ir: slots.IR ?? 0, slots } : null
}

/** Whether a roster's defender spots are exactly the preset's. */
export function matchesIdpPreset(
  slots: Readonly<Slots> | null | undefined,
  choice: { preset: IdpRosterPreset; positionMode: IdpPositionMode; overrides: IdpSlotOverrides | null },
): boolean {
  const have = idpStarterSlotsOf(slots)
  const want = idpStarterSlotsOf(buildIdpStarterSlots(choice.preset, choice.overrides, choice.positionMode))
  return Object.keys(have).length === Object.keys(want).length && Object.entries(want).every(([slot, count]) => have[slot] === count)
}
