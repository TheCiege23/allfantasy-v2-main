import { readConfirmedLeagueConcept } from '@/lib/league/leagueConceptOptions'

const SURVIVOR_GUILLY = 'survivor_guillotine'

const names = (value: unknown) => typeof value === 'string' && value.trim().toLowerCase() === SURVIVOR_GUILLY

/**
 * Whether a league plays Survivor Guilly. Its type column holds a base format ("redraft"), so the type alone never
 * says so. The variant does: `writeSGRulesInTransaction` sets it with the season's rules, and a change of format
 * replaces it (lib/league/nativeFormatPatch.ts). An imported league says so through its commissioner's confirmation.
 *
 * Client-safe: no Prisma.
 */
export function isSurvivorGuillyLeague(league: {
  leagueType?: string | null
  leagueVariant?: string | null
  settings?: unknown
}): boolean {
  return names(league.leagueVariant) || names(league.leagueType) || readConfirmedLeagueConcept(league.settings) === SURVIVOR_GUILLY
}
