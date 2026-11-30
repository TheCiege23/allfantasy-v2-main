import { resolveNflRosterTemplate } from '@/lib/nfl-roster/NflRosterTemplates'
import { resolveNbaRosterTemplate } from '@/lib/nba-roster/NbaRosterTemplates'
import { resolveMlbRosterTemplate } from '@/lib/mlb-roster/MlbRosterTemplates'
import { resolveNhlRosterTemplate } from '@/lib/nhl-roster/NhlRosterTemplates'
import { resolveNcaafRosterTemplate } from '@/lib/ncaaf-roster/NcaafRosterTemplates'
import { resolveNcaabRosterTemplate } from '@/lib/ncaab-roster/NcaabRosterTemplates'
import { resolveSoccerRosterTemplate } from '@/lib/soccer-roster/SoccerRosterTemplates'
import type { LeagueSport } from '@prisma/client'
import { stripProspectStashSlots } from '@/lib/league-creation/prospectStashPolicy'
import { TAXI_DEFAULT_CORE_DYNASTY as DYNASTY_DEFAULT_TAXI_SLOTS } from '@/lib/taxi/constants'

/**
 * Slots that hold players but never start. Bench / IR / TAXI were the only three excluded before, so an
 * MLB dynasty league wrote `NA: 5` and `PROSPECT: 10` — and an NHL one `PROSPECT: 8` — into
 * `starter_slots`, inflating `rosterSlots` by up to 15 fake starters. The keys are every `reserve` /
 * `bench` category slot across the sport slot catalogs (`lib/*-roster/*RosterTemplates.ts`).
 */
const NON_STARTER_SLOT_KEYS = new Set([
  'BN', 'BENCH', 'IR', 'IR_PLUS', 'IL', 'IL_PLUS', 'NA', 'TAXI', 'PROSPECT', 'RIGHTS', 'MINORS',
  'DEVY', 'DEVELOPMENT', 'RESERVE', 'YOUTH', 'ACADEMY', 'CAMPUS',
])

/** True when the league's scoring preset is a Superflex one (`fb_superflex`). */
export function isSuperflexScoringPreset(preset: unknown): boolean {
  return /superflex/i.test(String(preset ?? ''))
}

/**
 * The commissioner's creation choices applied to a dynasty template, in place: bench, IR and taxi
 * counts from the wizard, and (NFL / NCAAF) a Superflex slot ONLY when Superflex scoring was picked.
 * Owner's decision 2026-11-30: a dynasty league keeps the deep dynasty build, but no Superflex by
 * default; 4 taxi spots in every sport, NHL and MLB included. Shared by the creation transaction and
 * the post-create roster config (`UnifiedRosterConfigService.createDefaultLeagueRosterConfig`), so the
 * two writers cannot disagree. Returns true when anything changed.
 */
export function applyDynastyCreationChoices(
  sport: string,
  slots: Record<string, number>,
  setup: Record<string, unknown>,
  scoringPreset?: unknown,
): boolean {
  let changed = false
  const benchKey = 'BN' in slots ? 'BN' : 'BENCH'
  const irKey = 'IL' in slots ? 'IL' : 'IR'
  for (const [choice, key] of [['benchCount', benchKey], ['irCount', irKey], ['taxiSlots', 'TAXI']] as const) {
    const value = setup[choice]
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && slots[key] !== value) {
      slots[key] = value
      changed = true
    }
  }
  if ((sport === 'NFL' || sport === 'NCAAF') && 'SUPERFLEX' in slots) {
    const wanted = setup.superflex === true || isSuperflexScoringPreset(scoringPreset) ? 1 : 0
    if (slots.SUPERFLEX !== wanted) {
      if (wanted) slots.SUPERFLEX = wanted
      else delete slots.SUPERFLEX
      changed = true
    }
  }
  return changed
}

/** Use the same templates the sport roster bootstrap installs, so draft capacity agrees. */
export function resolveDynastyCreationRoster(sport: LeagueSport, setup: Record<string, unknown>, scoringPreset?: unknown) {
  const resolvers = { NFL: resolveNflRosterTemplate, NBA: resolveNbaRosterTemplate, MLB: resolveMlbRosterTemplate,
    NHL: resolveNhlRosterTemplate, NCAAF: resolveNcaafRosterTemplate, NCAAB: resolveNcaabRosterTemplate, SOCCER: resolveSoccerRosterTemplate }
  const slots = { ...resolvers[sport]('dynasty').slots }
  const benchKey = 'BN' in slots ? 'BN' : 'BENCH'
  const irKey = 'IL' in slots ? 'IL' : 'IR'
  // A new league starts with 4 taxi spots in every sport unless the commissioner chose a count.
  if (!('TAXI' in slots)) slots.TAXI = DYNASTY_DEFAULT_TAXI_SLOTS
  applyDynastyCreationChoices(sport, slots, { taxiSlots: DYNASTY_DEFAULT_TAXI_SLOTS, ...setup }, scoringPreset)
  // NHL / MLB have no prospect pool, so a new league gets no PROSPECT / RIGHTS / MINORS slots (taxi is fine).
  // The templates keep them, because existing leagues with no stored roster config still read them.
  const stripped = stripProspectStashSlots(sport, slots)
  for (const key of Object.keys(slots)) if (!(key in stripped)) delete slots[key]
  const starters = Object.fromEntries(Object.entries(slots).filter(([key]) => !NON_STARTER_SLOT_KEYS.has(key)))
  return { slots, starters, benchSlots: slots[benchKey] ?? 0, irSlots: slots[irKey] ?? 0, taxiSlots: slots.TAXI ?? 0,
    totalRosterSlots: Object.values(slots).reduce((sum, count) => sum + count, 0) }
}
