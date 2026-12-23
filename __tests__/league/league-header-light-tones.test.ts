/**
 * The league header's status tones in LIGHT mode.
 *
 * The Commish badge, the season-status chip, the salary-cap pill and the compact "Remove from my leagues"
 * link were coloured with pale tints picked for a dark header (amber-200/90, emerald-100/85, amber-100,
 * red-100, #fda4af). On the light theme's pale header the first two measured 1.09:1 and 1.02:1 in a
 * browser on 2026-12-22. globals.css re-colours `.text-amber-200` for light mode, but the chips use the
 * `/90` and `/85` opacity variants, which are different class names, so they were never matched.
 *
 * They now carry a tone class and, in light mode only, take the light theme's own status tokens. This
 * file pins the three things that keep that true:
 *   1. the chips carry the tone classes;
 *   2. the tone rules exist only under `html[data-mode='light']`, so dark and legacy keep their look;
 *   3. each tone clears 4.5:1 on its own tint over every light surface, computed from the token values
 *      in af-core.css, so retuning a token re-checks this header.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(path.join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n')
const withoutComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '')

const skinCss = withoutComments(read('components/league/league-type-skin.css'))
const coreCss = withoutComments(read('components/core-app/af-core.css'))
const shell = read('app/league/[leagueId]/LeagueShell.tsx')

const TONES = ['good', 'warn', 'bad'] as const
const LIGHT = "html[data-mode='light']"

/** Every flat rule in a style sheet, as [selector, body]. A rule inside @media is returned on its own. */
function rules(css: string): Array<[string, string]> {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim().replace(/\s+/g, ' '), m[2]])
}

function ruleBody(selector: string): string {
  const hit = rules(skinCss).filter(([sel]) => sel === selector)
  expect(hit.length, `one rule for "${selector}"`).toBe(1)
  return hit[0][1]
}

/** The custom properties the light theme sets on `.af-core`. */
function lightTokens(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [sel, body] of rules(coreCss)) {
    if (sel !== `${LIGHT} .af-core`) continue
    for (const m of body.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim()
  }
  return out
}

type Rgb = [number, number, number]
function hex(value: string): Rgb {
  const m = /^#([0-9a-f]{6})$/i.exec(value)
  if (!m) throw new Error(`not a 6-digit hex colour: ${value}`)
  const n = parseInt(m[1], 16)
  return [n >> 16, (n >> 8) & 255, n & 255]
}
function rgba(value: string): { rgb: Rgb; alpha: number } {
  const m = /^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)$/.exec(value)
  if (!m) throw new Error(`not an rgba() colour: ${value}`)
  return { rgb: [Number(m[1]), Number(m[2]), Number(m[3])], alpha: Number(m[4]) }
}
const over = (top: Rgb, alpha: number, under: Rgb): Rgb =>
  [0, 1, 2].map((i) => top[i] * alpha + under[i] * (1 - alpha)) as Rgb
function luminance([r, g, b]: Rgb): number {
  const f = (v: number) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('league header status tones in light mode', () => {
  it('marks the Commish badge, the status chip and the cap pill with a tone', () => {
    expect(shell).toMatch(
      /className="[^"\n]*\baf-lsk-tone-warn\b[^"\n]*"\s*\n\s*data-testid="league-header-commissioner-badge"/,
    )
    expect(shell).toMatch(/className="[^"\n]*\baf-lsk-tone-good\b[^"\n]*"\s+data-testid="league-header-status-chip"/)
    expect(shell).toContain("'af-lsk-tone-good border-cap-green/50 bg-cap-green/15 text-emerald-100'")
    expect(shell).toContain("'af-lsk-tone-warn border-cap-amber/45 bg-cap-amber/15 text-amber-100'")
    expect(shell).toContain("'af-lsk-tone-bad border-cap-red/45 bg-cap-red/15 text-red-100'")
  })

  it('colours each tone from the light theme tokens, with that token value as the fallback', () => {
    const tokens = lightTokens()
    for (const tone of TONES) {
      const body = ruleBody(`${LIGHT} .af-lsk-header .af-lsk-tone-${tone}`)
      expect(body).toContain(`color: var(--${tone}, ${tokens[`--${tone}`]});`)
      expect(body).toContain(`background-color: var(--${tone}-soft, ${tokens[`--${tone}-soft`]});`)
      expect(body).toMatch(/border-color:/)
    }
    expect(ruleBody(`${LIGHT} .af-lsk-sync .af-lsk-sync-remove`)).toContain(`color: var(--bad, ${tokens['--bad']});`)
  })

  it('has no tone rule outside light mode, so dark and legacy keep their look', () => {
    const toneRules = rules(skinCss).filter(([sel]) => sel.includes('.af-lsk-tone-'))
    expect(toneRules.length).toBe(TONES.length)
    for (const [sel] of toneRules) expect(sel.startsWith(LIGHT)).toBe(true)
  })

  it('clears 4.5:1 for every tone on its own tint over every light surface', () => {
    const tokens = lightTokens()
    const surfaces = ['--bg', '--surface', '--surface2'].map((name) => hex(tokens[name]))
    expect(surfaces.length).toBe(3)

    // The measure can tell a pale tint from a readable one: this is the old Commish colour on white.
    expect(contrast(hex('#fde68a'), hex('#ffffff'))).toBeLessThan(1.5)

    for (const tone of TONES) {
      const text = hex(tokens[`--${tone}`])
      const tint = rgba(tokens[`--${tone}-soft`])
      for (const surface of surfaces) {
        expect(contrast(text, over(tint.rgb, tint.alpha, surface)), `--${tone} on its tint`).toBeGreaterThanOrEqual(4.5)
      }
    }
    // The Remove link is text only, straight on the strip's surface.
    for (const surface of surfaces) expect(contrast(hex(tokens['--bad']), surface)).toBeGreaterThanOrEqual(4.5)
  })
})
