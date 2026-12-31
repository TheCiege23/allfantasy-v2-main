import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  canAccessReservedSurvivorLeague,
  canCreateSurvivorInRelease,
  isReservedSurvivorLeague,
  isSurvivorReleaseConcept,
  SURVIVOR_RESERVED_RELEASE_SETTING,
} from '@/lib/survivor/reservedRelease'

const pilotSettings = { [SURVIVOR_RESERVED_RELEASE_SETTING]: true }

afterEach(() => vi.unstubAllEnvs())

describe('the reserved Survivor release', () => {
  it('recognizes both native formats without blocking redraft or standard guillotine', () => {
    expect(isSurvivorReleaseConcept('SURVIVOR')).toBe(true)
    expect(isSurvivorReleaseConcept('survivor_guillotine')).toBe(true)
    expect(isSurvivorReleaseConcept('redraft')).toBe(false)
    expect(isSurvivorReleaseConcept('guillotine')).toBe(false)
  })

  it('🛑 is open to everyone in production, with or without the setting', () => {
    vi.stubEnv('RAILWAY_ENVIRONMENT_NAME', 'production')
    vi.stubEnv('SURVIVOR_RESERVED_USER_IDS', '')
    for (const setting of ['', 'public']) {
      vi.stubEnv('SURVIVOR_RELEASE_ACCESS', setting)
      expect(canCreateSurvivorInRelease('anyone'), setting).toBe(true)
      expect(canAccessReservedSurvivorLeague(pilotSettings, 'anyone'), setting).toBe(true)
      expect(isReservedSurvivorLeague(pilotSettings), setting).toBe(false)
    }
  })

  it('closes when told to, until an account is explicitly listed', () => {
    vi.stubEnv('SURVIVOR_RELEASE_ACCESS', 'reserved')
    vi.stubEnv('SURVIVOR_RESERVED_USER_IDS', '')
    expect(canCreateSurvivorInRelease('pilot')).toBe(false)
    expect(canCreateSurvivorInRelease(null)).toBe(false)
  })

  it('matches the signed account ID exactly and denies outsiders even with a pilot league link', () => {
    vi.stubEnv('SURVIVOR_RELEASE_ACCESS', 'reserved')
    vi.stubEnv('SURVIVOR_RESERVED_USER_IDS', ' host, manager ')
    expect(canCreateSurvivorInRelease('host')).toBe(true)
    expect(canAccessReservedSurvivorLeague(pilotSettings, 'manager')).toBe(true)
    expect(canAccessReservedSurvivorLeague(pilotSettings, 'another-host')).toBe(false)
    expect(canAccessReservedSurvivorLeague(pilotSettings, null)).toBe(false)
    expect(canAccessReservedSurvivorLeague({ league_privacy_visibility: 'private' }, 'existing')).toBe(true)
  })

  it('allows the later explicit public release without rewriting existing league settings', () => {
    vi.stubEnv('RAILWAY_ENVIRONMENT_NAME', 'production')
    vi.stubEnv('SURVIVOR_RELEASE_ACCESS', 'public')
    expect(canCreateSurvivorInRelease('regular')).toBe(true)
    expect(isReservedSurvivorLeague(pilotSettings)).toBe(false)
  })
})
