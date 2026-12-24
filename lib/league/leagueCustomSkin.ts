/**
 * The look a commissioner PICKS for a league, on top of the look its league type already has.
 *
 * Two layers, and they are not the same thing:
 *   - lib/league/leagueTypeSkin.ts  — decided by the league TYPE (Dynasty gold, Zombie green…).
 *   - this file                     — chosen by the commissioner (Cyberpunk…), stored on
 *                                     `League.settings.af_league_skin`.
 *
 * Owner's rule (2026-12-20): a picked skin must keep the league concept's own visuals and restyle
 * them, never replace them. So a custom skin changes the WORLD (ground, lettering, shapes, how the
 * concept art is treated) and leaves the type's accent colour, badges and art in place.
 * components/league/league-custom-skin.css is where that happens; nothing here is a colour.
 *
 * Pure and dependency-light: safe to import from server and client code.
 */
import { getLeagueTypeMedia, resolveLeagueConceptIntroKey } from '@/lib/league-media/leagueTypeMedia'

export const LEAGUE_CUSTOM_SKIN_SETTINGS_KEY = 'af_league_skin' as const

export const LEAGUE_CUSTOM_SKINS = [
  'cyberpunk',
  'retro-arcade',
  'gridiron-classic',
  'synthwave-sunset',
  'deep-space',
  'comic-book',
  'noir',
  'wild-west',
] as const
export type LeagueCustomSkin = (typeof LEAGUE_CUSTOM_SKINS)[number]

export function isLeagueCustomSkin(value: unknown): value is LeagueCustomSkin {
  return typeof value === 'string' && (LEAGUE_CUSTOM_SKINS as readonly string[]).includes(value)
}

/** The league's picked skin, or null for the standard look. Anything unrecognised reads as null. */
export function readLeagueCustomSkin(settings: unknown): LeagueCustomSkin | null {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return null
  const raw = (settings as Record<string, unknown>)[LEAGUE_CUSTOM_SKIN_SETTINGS_KEY]
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : raw
  return isLeagueCustomSkin(value) ? value : null
}

export type LeagueCustomSkinCopy = {
  /** Name on the picker tile. */
  label: string
  /** One sentence on what the skin changes. */
  tagline: string
  /** Stylesheet for the skin's lettering, loaded only while the skin is on. */
  fontHref: string | null
  /** The picker tile's swatch: CSS background layers laid over the league art. */
  swatch: string
}

export const LEAGUE_CUSTOM_SKIN_COPY: Record<LeagueCustomSkin, LeagueCustomSkinCopy> = {
  cyberpunk: {
    label: 'Cyberpunk',
    tagline: 'Neon grid, angular lettering and a glitch finish on your league art.',
    fontHref: 'https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@600;700&display=swap',
    swatch:
      'repeating-linear-gradient(rgba(0,0,0,.45) 0 2px, transparent 2px 4px), linear-gradient(120deg, rgba(255,43,214,.75), rgba(0,240,255,.7))',
  },
  'retro-arcade': {
    label: 'Retro arcade',
    tagline: 'Pixel lettering, CRT scanlines and a hard drop shadow on your league art.',
    fontHref: 'https://fonts.googleapis.com/css2?family=Silkscreen:wght@400;700&display=swap',
    swatch:
      'repeating-linear-gradient(rgba(0,0,0,.5) 0 3px, transparent 3px 6px), linear-gradient(120deg, rgba(255,214,0,.7), rgba(255,43,120,.6) 55%, rgba(0,190,255,.7))',
  },
  'gridiron-classic': {
    label: 'Gridiron classic',
    tagline: 'Chalkboard ground, yard lines, block lettering and a leather tone on your league art.',
    fontHref: 'https://fonts.googleapis.com/css2?family=Graduate&display=swap',
    swatch:
      'repeating-linear-gradient(90deg, rgba(255,255,255,.35) 0 2px, transparent 2px 14px), linear-gradient(120deg, rgba(20,46,34,.85), rgba(140,84,38,.75))',
  },
  'synthwave-sunset': {
    label: 'Synthwave sunset',
    tagline: 'Purple night, a pink grid and a sunset wash on your league art.',
    fontHref: 'https://fonts.googleapis.com/css2?family=Orbitron:wght@600;800&display=swap',
    swatch:
      'repeating-linear-gradient(transparent 0 6px, rgba(18,4,31,.55) 6px 8px), linear-gradient(180deg, rgba(255,60,172,.8), rgba(255,154,60,.8))',
  },
  'deep-space': {
    label: 'Deep space',
    tagline: 'Star field, cockpit lines and wide lettering, with a cold blue light on your league art.',
    fontHref: 'https://fonts.googleapis.com/css2?family=Exo+2:wght@600;800&display=swap',
    swatch:
      'repeating-linear-gradient(90deg, rgba(160,200,255,.35) 0 1px, transparent 1px 16px), linear-gradient(120deg, rgba(30,70,190,.8), rgba(120,70,220,.65))',
  },
  'comic-book': {
    label: 'Comic book',
    tagline: 'Thick outlines, halftone dots and shout lettering, with bright ink on your league art.',
    fontHref: 'https://fonts.googleapis.com/css2?family=Luckiest+Guy&display=swap',
    swatch:
      `url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%275%27 height=%275%27%3E%3Ccircle cx=%272.5%27 cy=%272.5%27 r=%271.3%27 fill-opacity=%27.5%27/%3E%3C/svg%3E"), linear-gradient(120deg, rgba(255,222,40,.6), rgba(232,48,74,.65))`,
  },
  noir: {
    label: 'Noir',
    tagline: 'Black and white, window-blind shadows and typewriter lettering, with only your league’s colour left in.',
    fontHref: 'https://fonts.googleapis.com/css2?family=Special+Elite&display=swap',
    swatch:
      'repeating-linear-gradient(172deg, rgba(0,0,0,.7) 0 5px, transparent 5px 13px), linear-gradient(120deg, rgba(20,20,22,.7), rgba(225,222,212,.35))',
  },
  'wild-west': {
    label: 'Wild west',
    tagline: 'Saloon boards, wood-type lettering and a dusty wanted-poster finish on your league art.',
    fontHref: 'https://fonts.googleapis.com/css2?family=Rye&display=swap',
    swatch:
      'repeating-linear-gradient(90deg, rgba(60,30,10,.45) 0 1px, transparent 1px 12px), linear-gradient(120deg, rgba(196,136,70,.8), rgba(110,60,24,.8))',
  },
}

/** A skin's preview swatch: its colours laid over the league's own art, or the art alone for the standard look. */
export function leagueSkinSwatchStyle(skin: LeagueCustomSkin | null, art: string): { backgroundImage: string; backgroundBlendMode?: string } {
  return skin
    ? { backgroundImage: `${LEAGUE_CUSTOM_SKIN_COPY[skin].swatch}, url('${art}')`, backgroundBlendMode: 'normal, color, normal' }
    : { backgroundImage: `url('${art}')` }
}

type LeagueArtFields = Parameters<typeof resolveLeagueConceptIntroKey>[0]

/**
 * The league concept's own artwork, for the skin to restyle. Same resolver the My Leagues cards use,
 * so a Pirate league gets the ship and a Zombie league gets the ruins. A header is far wider than the
 * 256px icon, so it takes the 800px copy (scripts/build-league-hero-art.cjs).
 */
export function leagueConceptArtUrl(league: LeagueArtFields | null | undefined): string {
  return getLeagueTypeMedia(league ? resolveLeagueConceptIntroKey(league) : 'redraft').defaultLeagueImageUrl.replace(
    '/league-art/',
    '/league-art/hero/',
  )
}
