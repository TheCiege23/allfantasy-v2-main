import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  LEAGUE_CUSTOM_SKIN_COPY,
  LEAGUE_CUSTOM_SKIN_SETTINGS_KEY,
  LEAGUE_CUSTOM_SKINS,
  leagueConceptArtUrl,
  readLeagueCustomSkin,
} from '@/lib/league/leagueCustomSkin'

describe('readLeagueCustomSkin', () => {
  it('reads the picked skin off League.settings', () => {
    expect(readLeagueCustomSkin({ [LEAGUE_CUSTOM_SKIN_SETTINGS_KEY]: 'cyberpunk' })).toBe('cyberpunk')
    expect(readLeagueCustomSkin({ af_league_skin: ' Cyberpunk ' })).toBe('cyberpunk')
  })

  it('is the standard look for anything it does not recognise', () => {
    for (const settings of [null, undefined, 'cyberpunk', [], {}, { af_league_skin: null }, { af_league_skin: 'vaporwave' }, { af_league_skin: 1 }]) {
      expect(readLeagueCustomSkin(settings), JSON.stringify(settings)).toBeNull()
    }
  })

  it('has picker copy for every skin', () => {
    for (const skin of LEAGUE_CUSTOM_SKINS) {
      expect(LEAGUE_CUSTOM_SKIN_COPY[skin].label.length).toBeGreaterThan(0)
      expect(LEAGUE_CUSTOM_SKIN_COPY[skin].tagline.length).toBeGreaterThan(0)
    }
  })
})

describe('leagueConceptArtUrl', () => {
  it("hands the skin the concept's own artwork", () => {
    expect(leagueConceptArtUrl({ leagueType: 'pirate' })).toBe('/league-art/pirate-hero.webp')
    expect(leagueConceptArtUrl({ leagueType: 'zombie' })).toBe('/league-art/league-type-zombie.webp')
    expect(leagueConceptArtUrl({ leagueVariant: 'tournament_mode' })).toBe('/league-art/league-type-tournament.webp')
    expect(leagueConceptArtUrl({ leagueType: 'survivor' })).toBe('/league-art/league-type-survivor.webp')
    expect(leagueConceptArtUrl({ leagueType: 'big_brother' })).toBe('/league-art/league-type-big-brother.webp')
    expect(leagueConceptArtUrl({ leagueType: 'guillotine' })).toBe('/league-art/league-type-guillotine.webp')
    expect(leagueConceptArtUrl({ isDynasty: true })).toBe('/league-art/league-type-dynasty.webp')
  })

  it('falls back to the redraft art', () => {
    expect(leagueConceptArtUrl(null)).toBe('/league-art/af-robot-king.webp')
  })
})

describe('league-custom-skin.css', () => {
  const css = readFileSync(resolve(process.cwd(), 'components/league/league-custom-skin.css'), 'utf8').replace(/\r\n/g, '\n')
  // Declarations only: the file's comments describe the rules below and must not trip them.
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '')

  it('has a rule block for every skin', () => {
    for (const skin of LEAGUE_CUSTOM_SKINS) expect(rules).toContain(`[data-league-custom-skin='${skin}']`)
  })

  it("keeps the league type's accent colour: a picked skin never sets it", () => {
    expect(rules).not.toMatch(/--lsk-(accent|accent-strong|accent-ink|rgb)\s*:/)
  })

  it("never hides a concept's art", () => {
    const artRule = /(nl-zombie-art|nl-guillotine-art|nl-zombie-scene|pr-home-art|ps-horizon|pr-banner|af-atmo-layer)[^{}]*\{[^}]*(display\s*:\s*none|visibility\s*:\s*hidden|background(-image)?\s*:\s*none)/
    expect(rules).not.toMatch(artRule)
  })

  it('never redefines a type-skin token from itself (a cyclic custom property is invalid)', () => {
    for (const [, name, value] of rules.matchAll(/(--lsk-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      expect(value, name).not.toContain(`var(${name}`)
    }
  })
})
