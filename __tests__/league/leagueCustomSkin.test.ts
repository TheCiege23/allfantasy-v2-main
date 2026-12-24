import { readdirSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  LEAGUE_CUSTOM_SKIN_COPY,
  LEAGUE_CUSTOM_SKIN_SETTINGS_KEY,
  LEAGUE_CUSTOM_SKINS,
  leagueConceptArtUrl,
  readLeagueCustomSkin,
} from '@/lib/league/leagueCustomSkin'

describe('skin names in both languages', () => {
  it('has English and Spanish picker text for every skin', () => {
    const read = (file: string) => readFileSync(resolve(__dirname, `../../lib/i18n/${file}`), 'utf8')
    const en = read('translations-en.ts')
    const es = read('translations-es-parity.ts') + read('translations.ts')
    for (const skin of LEAGUE_CUSTOM_SKINS) {
      for (const key of ['lsHub.skin.tagline', 'settings.personalSkin.skin', 'createLeague.g30.leagueSkin.tagline']) {
        expect(en, `en ${key}.${skin}`).toContain(`"${key}.${skin}":`)
        expect(es, `es ${key}.${skin}`).toContain(`"${key}.${skin}":`)
      }
    }
  })
})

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
      // The pickers set the swatch as a background-image, which drops a layer that carries a position or size.
      expect(LEAGUE_CUSTOM_SKIN_COPY[skin].swatch.replace(/url\("[^"]*"\)/g, 'url()'), skin).not.toMatch(/\)\s+[^,)]*\//)
    }
  })
})

describe('leagueConceptArtUrl', () => {
  it("hands the skin the concept's own artwork", () => {
    expect(leagueConceptArtUrl({ leagueType: 'pirate' })).toBe('/league-art/hero/pirate-hero.webp')
    expect(leagueConceptArtUrl({ leagueType: 'zombie' })).toBe('/league-art/hero/league-type-zombie.webp')
    expect(leagueConceptArtUrl({ leagueVariant: 'tournament_mode' })).toBe('/league-art/hero/league-type-tournament.webp')
    expect(leagueConceptArtUrl({ leagueType: 'survivor' })).toBe('/league-art/hero/league-type-survivor.webp')
    expect(leagueConceptArtUrl({ leagueType: 'big_brother' })).toBe('/league-art/hero/league-type-big-brother.webp')
    expect(leagueConceptArtUrl({ leagueType: 'guillotine' })).toBe('/league-art/hero/league-type-guillotine.webp')
    expect(leagueConceptArtUrl({ isDynasty: true })).toBe('/league-art/hero/league-type-dynasty.webp')
  })

  it('has a mid-size copy on disk for every league type, sharp enough for a header and light enough to load', () => {
    const icons = readdirSync(resolve(process.cwd(), 'public/league-art')).filter((name) => name.endsWith('.webp'))
    expect(icons.length).toBeGreaterThan(10)
    for (const name of icons) {
      const size = statSync(resolve(process.cwd(), 'public/league-art/hero', name)).size
      expect(size, name).toBeGreaterThan(30_000)
      expect(size, name).toBeLessThan(140_000)
    }
  })

  it('falls back to the redraft art', () => {
    expect(leagueConceptArtUrl(null)).toBe('/league-art/hero/af-robot-king.webp')
  })
})

describe('league-custom-skin.css', () => {
  const css = readFileSync(resolve(process.cwd(), 'components/league/league-custom-skin.css'), 'utf8').replace(/\r\n/g, '\n')
  // Declarations only: the file's comments describe the rules below and must not trip them.
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '')

  it('has a rule block for every skin', () => {
    for (const skin of LEAGUE_CUSTOM_SKINS) expect(rules).toContain(`[data-league-custom-skin='${skin}']`)
  })

  it('gives every skin a chat shape, which the cards inside the league tabs reuse', () => {
    for (const skin of LEAGUE_CUSTOM_SKINS) {
      const blocks = rules.split(`[data-league-custom-skin='${skin}'] {`).slice(1).map((b) => b.slice(0, b.indexOf('}')))
      for (const token of ['--lcs-font', '--lcs-chat-radius', '--lcs-chat-edge', '--lcs-chat-shadow', '--lcs-scrim']) {
        expect(blocks.some((b) => b.includes(`${token}:`)), `${skin} ${token}`).toBe(true)
      }
    }
    expect(rules).toMatch(/:is\(\.nl-league-heading, \.nl-card, \.nls-card, \.rdh-card\)[^{]*\{\s*border-radius: var\(--lcs-chat-radius\)/)
  })

  it('never lets the browser fake a bold: the one-weight fonts smear at small sizes', () => {
    const uses = [...rules.matchAll(/font-family: var\(--lcs-font\);\s*([a-z-]+)/g)]
    expect(uses.length).toBeGreaterThan(4)
    for (const use of uses) expect(use[1]).toBe('font-synthesis')
  })

  it("keeps the league type's accent colour: a picked skin never sets it", () => {
    expect(rules).not.toMatch(/--lsk-(accent|accent-strong|accent-ink|rgb)\s*:/)
  })

  it("never hides a concept's art", () => {
    const artRule = /(nl-zombie-art|nl-guillotine-art|nl-zombie-scene|pr-home-art|ps-horizon|pr-banner|af-atmo-layer)[^{}]*\{[^}]*(display\s*:\s*none|visibility\s*:\s*hidden|background(-image)?\s*:\s*none)/
    expect(rules).not.toMatch(artRule)
  })

  it('carries every skin into the zombie frame: cards, the banner art and the two league buttons', () => {
    // Real-league check, 2026-12-24: only Cyberpunk tinted the banner, and the cards and buttons kept AF's own look.
    const body = (selector: string) => {
      const at = rules.indexOf(`${selector} {`)
      expect(at, selector).toBeGreaterThan(-1)
      return rules.slice(at, rules.indexOf('}', at))
    }
    const kit = "[data-league-custom-skin]:not([data-league-custom-skin='cyberpunk']) .nl-zombie-scene"
    expect(body("[data-league-custom-skin] .nl-workspace[data-format='zombie'] .nl-tab-content.nl-tab-content")).toContain('--surface: var(--lcs-surface);')
    expect(body(`${kit}::before`)).toMatch(/background: var\(--lcs-tint\);\s*mix-blend-mode: var\(--lcs-tint-blend\)/)
    expect(rules).toMatch(/\.nl-zombie-scene::after \{\s*background: var\(--lcs-over\);\s*box-shadow: var\(--lcs-frame\)/)
    // The copy stays above both layers.
    expect(rules).toMatch(/\.nl-zombie-scene > \* \{ position: relative; z-index: 1; \}/)
    expect(body("[data-league-custom-skin] .league-home-actions.league-home-actions > button[aria-haspopup='dialog']")).toContain('font-family: var(--lcs-font);')
  })

  it('never redefines a type-skin token from itself (a cyclic custom property is invalid)', () => {
    for (const [, name, value] of rules.matchAll(/(--lsk-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      expect(value, name).not.toContain(`var(${name}`)
    }
  })
})
