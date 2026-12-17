/**
 * The Guilly art set (public/specialty/guilly): one cartoon head per ball and mood, the guillotine in layers so the
 * blade and the head can move, and the scenes behind them. Plain SVG files, text-free, shared by the page, the
 * overlay and the league background.
 */

const ROOT = '/specialty/guilly'

export type GuillyBall = 'football' | 'basketball' | 'baseball' | 'hockey' | 'soccer'
export type GuillyMood = 'calm' | 'nervous' | 'terrified' | 'ko' | 'crown'
export type GuillyScene = 'square-dawn' | 'square-dusk' | 'square-night' | 'graveyard'

/** The ball a league's heads are drawn as. An unknown sport gets the football: never a broken picture. */
export function guillyBall(sport: string | null | undefined): GuillyBall {
  switch (String(sport ?? '').trim().toUpperCase()) {
    case 'NBA':
    case 'WNBA':
    case 'NCAAB':
    case 'NCAABB':
      return 'basketball'
    case 'MLB':
      return 'baseball'
    case 'NHL':
      return 'hockey'
    case 'SOCCER':
    case 'EPL':
    case 'MLS':
      return 'soccer'
    default:
      return 'football'
  }
}

export const guillyHead = (sport: string | null | undefined, mood: GuillyMood): string => `${ROOT}/heads/${guillyBall(sport)}-${mood}.svg`
export const guillyScene = (scene: GuillyScene): string => `${ROOT}/scenes/${scene}.svg`
export const guillyRig = (layer: 'rig-back' | 'rig-blade' | 'rig-front' | 'basket' | 'stars' | 'stone' | 'torch' | 'flame'): string => `${ROOT}/stage/${layer}.svg`

/** How a team in this zone feels about it. */
export function guillyMood(tier: 'safe' | 'danger' | 'chop_zone' | null | undefined): GuillyMood {
  return tier === 'chop_zone' ? 'terrified' : tier === 'danger' ? 'nervous' : 'calm'
}

/** The league's sky, by the mood of its week (lib/guillotine/guillotineAtmosphere.ts). */
export function guillySceneForMood(mood: string | null | undefined): GuillyScene {
  return mood === 'eliminated' ? 'graveyard' : mood === 'chop_week' || mood === 'final' ? 'square-night' : 'square-dusk'
}
