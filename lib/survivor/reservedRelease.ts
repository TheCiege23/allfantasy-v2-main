import { normalizeConceptToFormat } from '@/lib/league-creation/canonical/normalizeConcept'

export const SURVIVOR_RESERVED_RELEASE_SETTING = 'survivorReservedRelease'
export const SURVIVOR_RESERVED_RELEASE_MESSAGE = 'Survivor league creation is available by invitation during the preview.'

export function isSurvivorReleaseConcept(concept: string | null | undefined): boolean {
  const normalized = normalizeConceptToFormat(concept)
  return normalized?.formatId === 'survivor' || normalized?.aliasTags.includes('survivor_guillotine') === true
}

export function isSurvivorReleaseRestricted(): boolean {
  return process.env.SURVIVOR_RELEASE_ACCESS === 'reserved'
    || (process.env.RAILWAY_ENVIRONMENT_NAME === 'production' && process.env.SURVIVOR_RELEASE_ACCESS !== 'public')
}

export function canCreateSurvivorInRelease(userId: string | undefined | null): boolean {
  if (!isSurvivorReleaseRestricted()) return true
  return Boolean(userId && process.env.SURVIVOR_RESERVED_USER_IDS?.split(',').map(id => id.trim()).includes(userId))
}

export function isReservedSurvivorLeague(settings: unknown): boolean {
  return isSurvivorReleaseRestricted() && Boolean(settings && typeof settings === 'object'
    && (settings as Record<string, unknown>)[SURVIVOR_RESERVED_RELEASE_SETTING] === true)
}

export function canAccessReservedSurvivorLeague(settings: unknown, userId: string | undefined | null): boolean {
  return !isReservedSurvivorLeague(settings) || canCreateSurvivorInRelease(userId)
}
