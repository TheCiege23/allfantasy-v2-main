/**
 * The roster a league will have, worked out before it exists: what `createDefaultLeagueRosterConfig` saves right after
 * creation, from the same templates and the same creation choices. For settings checked against the roster while the
 * league is still a form. `create-every-format-db.test.ts` creates every format in every sport and compares.
 */
import type { LeagueSport } from '@prisma/client'
import { newLeagueRosterSlots, settingsWithRosterSlots } from '@/lib/bestball/poolCapacity'
import type { LeagueFormatId } from '@/lib/league/format-engine'
import { rosterTemplateTypeOf } from '@/lib/idp/idpLineup'
import { resolveDynastyCreationRoster } from '@/lib/league-creation/canonical/dynastyCreationRoster'
import { stripProspectStashSlots } from '@/lib/league-creation/prospectStashPolicy'
import { pirateBaseFromSetup } from '@/lib/pirate/creation'

/** The type a new league is stored under, which picks its roster: a Pirate league takes its base's. */
export function newLeagueStoredType(formatId: LeagueFormatId, conceptSetup?: Record<string, unknown> | null): LeagueFormatId {
  if (formatId !== 'pirate') return formatId
  const base = pirateBaseFromSetup(conceptSetup?.pirate)
  return base === 'redraft' ? formatId : base
}

/** League settings holding only that roster. Null for a sport with no roster template. */
export function newLeagueRosterSettings(input: {
  sport: LeagueSport
  formatId: LeagueFormatId
  /** An IDP league: Redraft with spots for individual defenders. */
  idp?: boolean
  conceptSetup?: Record<string, unknown> | null
  scoringPreset?: string | null
}): Record<string, unknown> | null {
  const { sport, conceptSetup, scoringPreset } = input
  const leagueType = newLeagueStoredType(input.formatId, conceptSetup)
  if (leagueType === 'dynasty') return settingsWithRosterSlots(resolveDynastyCreationRoster(sport, conceptSetup ?? {}, scoringPreset).slots)
  const slots = newLeagueRosterSlots(sport, rosterTemplateTypeOf({ leagueType, leagueVariant: input.idp ? 'idp' : null }))
  return slots ? settingsWithRosterSlots(stripProspectStashSlots(sport, slots)) : null
}
