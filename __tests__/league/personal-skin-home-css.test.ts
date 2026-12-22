// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LEAGUE_CUSTOM_SKINS } from '@/lib/league/leagueCustomSkin'

/**
 * The home page look of each personal skin (components/core-app/af-core-personal-skin.css).
 * The contrast numbers are measured from the file's own values, so a re-colour that drops below
 * the floor fails here instead of shipping.
 */
const css = readFileSync(join(process.cwd(), 'components/core-app/af-core-personal-skin.css'), 'utf8')
  // A Windows checkout (core.autocrlf) hands this file back with CRLF; the assertions below are about the rules.
  .replace(/\r\n/g, '\n')
  .replace(/\/\*[\s\S]*?\*\//g, '')

function paletteOf(skin: string): Record<string, string> {
  const head = `[data-personal-skin='${skin}'] .af-core {`
  const start = css.indexOf(head)
  if (start < 0) return {}
  const body = css.slice(start + head.length, css.indexOf('}', start))
  return Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
}

function luminance(hex: string): number {
  const n = hex.replace('#', '')
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('personal skin: home page styles', () => {
  it('has a palette and a look block for every skin', () => {
    for (const skin of LEAGUE_CUSTOM_SKINS) {
      const p = paletteOf(skin)
      for (const token of ['--bg', '--rail', '--surface', '--surface2', '--line', '--line2', '--accent', '--accent-ink']) {
        expect(p[token], `${skin} ${token}`).toMatch(/^#[0-9a-f]{6}$/i)
      }
      expect(css).toContain(`.af-core.af-shell[data-personal-skin='${skin}'] {\n  --pks-font:`)
    }
  })

  it('keeps text, the accent and the accent ink readable on every skin', () => {
    const TEXT = '#f4f9fc' // /core's dark --text, which the skins do not change
    for (const skin of LEAGUE_CUSTOM_SKINS) {
      const p = paletteOf(skin)
      for (const ground of [p['--bg'], p['--surface'], p['--surface2']]) {
        expect(contrast(TEXT, ground), `${skin} text on ${ground}`).toBeGreaterThanOrEqual(7)
        expect(contrast(p['--accent'], ground), `${skin} accent on ${ground}`).toBeGreaterThanOrEqual(4.5)
      }
      expect(contrast(p['--accent-ink'], p['--accent']), `${skin} ink on accent`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('every skin ground is at least as dark as the stock dark ground, so muted text only gains contrast', () => {
    for (const skin of LEAGUE_CUSTOM_SKINS) {
      const p = paletteOf(skin)
      expect(luminance(p['--surface2']), skin).toBeLessThanOrEqual(luminance('#0a1d30'))
    }
  })

  it('only the dark modes re-colour the page; light keeps its own palette', () => {
    for (const skin of LEAGUE_CUSTOM_SKINS) {
      const light = new RegExp(`(^|\\n)(?!html:not\\(\\[data-mode='light'\\]\\))[^\\n{]*\\[data-personal-skin='${skin}'\\][^{]*\\{[^}]*--(bg|surface|accent):`)
      expect(css, skin).not.toMatch(light)
    }
  })
})
