/**
 * A manager's own skin ("My skin"), an AF Pro feature.
 *
 * It is the same skin set a commissioner picks from (leagueCustomSkin.ts), saved on the account in
 * `UserProfile.corePreferences.personalSkin` (the JSONB column for Core preferences, no migration).
 *
 * Which skin a league page shows, in order:
 *   1. "Show league skins" is off on this device: none.
 *   2. The commissioner picked one: that one, for everyone.
 *   3. The viewer has a personal skin and AF Pro: theirs, for them only.
 * The league type's own look (Pirate, Zombie…) is underneath all three and never replaced.
 */
import { isLeagueCustomSkin, type LeagueCustomSkin } from '@/lib/league/leagueCustomSkin'

/** Key inside `corePreferences`. */
export const PERSONAL_SKIN_PREFERENCE_KEY = 'personalSkin'

/** Read the saved personal skin out of a stored `corePreferences` object. Unknown values are none. */
export function readPersonalSkin(core: unknown): LeagueCustomSkin | null {
  if (!core || typeof core !== 'object' || Array.isArray(core)) return null
  const raw = (core as Record<string, unknown>)[PERSONAL_SKIN_PREFERENCE_KEY]
  if (typeof raw !== 'string') return null
  const value = raw.trim().toLowerCase()
  return isLeagueCustomSkin(value) ? value : null
}

/** The /core views that are "home": no league is open on them. The same list AfCoreShell's `data-home-view` uses. */
export const HOME_SKIN_VIEWS = ['home', 'my-leagues', 'portfolio', 'players', 'notifications', 'commissioner'] as const

/**
 * The personal skin a /core page shows: only on a home view, only with no league look in play, and
 * never while "Show league skins" is off on this device.
 */
export function resolveHomeSkin(input: {
  hidden: boolean
  personalSkin: LeagueCustomSkin | null | undefined
  active: string
  hasLeagueLook: boolean
}): LeagueCustomSkin | null {
  if (input.hidden || input.hasLeagueLook || !input.personalSkin) return null
  return (HOME_SKIN_VIEWS as readonly string[]).includes(input.active) ? input.personalSkin : null
}

/** The one skin a league page shows. See the order at the top of this file. */
export function resolveShownSkin(input: {
  hidden: boolean
  leagueSkin: LeagueCustomSkin | null
  personalSkin: LeagueCustomSkin | null | undefined
}): LeagueCustomSkin | null {
  if (input.hidden) return null
  return input.leagueSkin ?? input.personalSkin ?? null
}
