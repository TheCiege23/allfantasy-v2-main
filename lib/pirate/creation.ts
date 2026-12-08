import type { LeagueSport } from '@prisma/client'

export const PIRATE_TEAM_COUNT_OPTIONS: Record<LeagueSport, number[]> = {
  NFL: [8, 10, 12, 14, 16],
  NBA: [8, 10, 12, 14],
  MLB: [10, 12, 14, 16],
  NHL: [8, 10, 12, 14, 16],
  NCAAF: [10, 12, 14, 16],
  NCAAB: [10, 12, 14, 16],
  SOCCER: [8, 10, 12, 14],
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
