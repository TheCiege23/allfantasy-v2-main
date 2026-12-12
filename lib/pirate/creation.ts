import type { LeagueSport } from '@prisma/client'

const sizes = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i)

/**
 * Every size in each sport's range. The even ones are free; the odd ones are AF Commissioner
 * (lib/league/oddTeamLeagues.ts), as for redraft. An odd league has one team without an opponent each
 * week, and that team neither makes nor loses a claim: `seedPirateClaims` only reads head-to-head rows.
 */
export const PIRATE_TEAM_COUNT_OPTIONS: Record<LeagueSport, number[]> = {
  NFL: sizes(8, 16),
  NBA: sizes(8, 14),
  MLB: sizes(10, 16),
  NHL: sizes(8, 16),
  NCAAF: sizes(10, 16),
  NCAAB: sizes(10, 16),
  SOCCER: sizes(8, 14),
}
export const PIRATE_DEFAULT_TEAM_COUNT: Record<LeagueSport, number> = {
  NFL: 14, NBA: 12, MLB: 14, NHL: 14, NCAAF: 14, NCAAB: 14, SOCCER: 12,
}
export const PIRATE_NATIVE_BASE_FORMATS = [
  { id: 'redraft', label: 'Pirate Redraft' },
  { id: 'best_ball', label: 'Pirate Best Ball' },
  { id: 'keeper', label: 'Pirate Keeper' },
] as const
export type PirateNativeBaseFormat = (typeof PIRATE_NATIVE_BASE_FORMATS)[number]['id']
export function isPirateNativeBaseFormat(input: unknown): input is PirateNativeBaseFormat {
  return PIRATE_NATIVE_BASE_FORMATS.some(({ id }) => id === input)
}
export function pirateBaseFromSetup(setup: unknown): PirateNativeBaseFormat {
  if (setup && typeof setup === 'object' && 'baseFormat' in setup && isPirateNativeBaseFormat(setup.baseFormat)) return setup.baseFormat
  return 'redraft'
}

export function readNativePirateBase(settings: unknown): PirateNativeBaseFormat | null {
  if (!settings || typeof settings !== 'object' || !('conceptSetup' in settings)) return null
  const setup = settings.conceptSetup
  if (!setup || typeof setup !== 'object' || !('pirate' in setup) || !setup.pirate || typeof setup.pirate !== 'object') return null
  return pirateBaseFromSetup(setup.pirate)
}
