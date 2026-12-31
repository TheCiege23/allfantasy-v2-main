import { normalizeConceptToFormat } from '@/lib/league-creation/canonical/normalizeConcept'

export const SURVIVOR_RESERVED_RELEASE_SETTING = 'survivorReservedRelease'
export const SURVIVOR_RESERVED_RELEASE_MESSAGE = 'Survivor league creation is available by invitation during the preview.'

export function isSurvivorReleaseConcept(concept: string | null | undefined): boolean {
  const normalized = normalizeConceptToFormat(concept)
  return normalized?.formatId === 'survivor' || normalized?.aliasTags.includes('survivor_guillotine') === true
}

/**
 * Survivor and Survivor Guilly are open to everyone (owner, 2026-12-30). Production used to be closed unless a
 * setting said `public`, so losing that one setting would have hidden both formats and locked managers out of
 * leagues in play. Now only `SURVIVOR_RELEASE_ACCESS=reserved` closes them.
 */
export function isSurvivorReleaseRestricted(): boolean {
  return process.env.SURVIVOR_RELEASE_ACCESS === 'reserved'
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
