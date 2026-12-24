/**
 * Pale Tailwind tints in LIGHT mode (`text-amber-200/90`, `text-cyan-100`, `bg-rose-950/40`…).
 *
 * They are drawn for dark panels. globals.css used to re-colour 23 of them for light mode by exact class
 * name, which missed 341 classes: `.text-amber-200` does not match an element whose class is
 * `text-amber-200/90`. On 2026-12-23 that left text as low as 1.03:1 on 93 of 260 preview screens.
 *
 * One table replaced the list. This file pins what makes it work:
 *   1. every hue and shade is covered, with and without an opacity suffix;
 *   2. it applies in light mode only, and never inside `af-draft-dark` (screens that stay dark);
 *   3. each replacement colour reads at 4.5:1 on the light page, on cards, and on its own hue's wash.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(path.join(process.cwd(), 'app/globals.css'), 'utf8')
  .replace(/\r\n/g, '\n')
  .replace(/\/\*[\s\S]*?\*\//g, '')

const HUES = [
  'amber', 'yellow', 'orange', 'red', 'rose', 'pink', 'fuchsia', 'purple', 'violet',
  'indigo', 'blue', 'sky', 'cyan', 'teal', 'emerald', 'green', 'lime',
]
const SHADES = [50, 100, 200, 300, 400, 500]
const LIGHT_ONLY = 'html:not([data-mode="dark"]):not([data-mode="legacy"])'
const NOT_ALWAYS_DARK = ':where(:not(.af-draft-dark, .af-draft-dark *))'

const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2].trim() }))
/** The one table rule whose list holds this class, spelled the three ways an element can carry it. */
const tableRule = (cls: string) =>
  rules.filter(
    ({ selector }) =>
      selector.startsWith(LIGHT_ONLY) &&
      selector.includes(`.${cls},`) &&
      selector.includes(`[class^="${cls}/"]`) &&
      selector.includes(`[class*=" ${cls}/"]`),
  )

type Rgb = [number, number, number]
const hex = (v: string): Rgb => {
  const m = /#([0-9a-f]{6})\b/i.exec(v)
  if (!m) throw new Error(`no hex colour in: ${v}`)
  const n = parseInt(m[1], 16)
  return [n >> 16, (n >> 8) & 255, n & 255]
}
const over = (top: Rgb, alpha: number, base: Rgb) => top.map((c, i) => c * alpha + base[i] * (1 - alpha)) as Rgb
const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const WHITE: Rgb = [255, 255, 255]
/** af-core.css: the light page ground, the palest-to-darkest range the tints sit on. */
const coreCss = readFileSync(path.join(process.cwd(), 'components/core-app/af-core.css'), 'utf8')
const lightCore = coreCss.slice(coreCss.indexOf("html[data-mode='light'] .af-core {"))
const lightPage = hex(/--bg:\s*(#[0-9a-f]{6})/i.exec(lightCore)?.[1] ?? '')

describe('pale tints in light mode', () => {
  it.each(HUES)('%s: every pale shade is re-coloured, opacity variants included', (hue) => {
    const bodies = SHADES.map((shade) => {
      const hit = tableRule(`text-${hue}-${shade}`)
      expect(hit.length, `rules for text-${hue}-${shade}`).toBe(1)
      expect(hit[0].selector.endsWith(NOT_ALWAYS_DARK)).toBe(true)
      return hit[0].body
    })
    expect(new Set(bodies).size, 'one colour for the whole hue').toBe(1)
  })

  it.each(HUES)('%s: the replacement reads at 4.5:1 on the page, a card and its own wash', (hue) => {
    const ink = hex(tableRule(`text-${hue}-200`)[0]?.body ?? '')
    const wash = tableRule(`bg-${hue}-900`)[0]?.body ?? rules.find((r) => r.selector.includes(`.bg-${hue}-900,`))?.body ?? ''
    const tint = hex(wash)
    const share = Number(/(\d+)%/.exec(wash)?.[1]) / 100
    expect(share).toBeGreaterThan(0)
    expect(luminance(lightPage)).toBeGreaterThan(0.7)
    for (const ground of [WHITE, lightPage, over(tint, share, WHITE), over(tint, share, lightPage)]) {
      expect(contrast(ink, ground)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('leaves dark and legacy alone: no table rule reaches them', () => {
    const table = rules.filter((r) => /\[class\^="(text|bg)-[a-z]+-\d+\/"\]/.test(r.selector))
    expect(table.length).toBeGreaterThanOrEqual(HUES.length * 2)
    for (const { selector } of table) expect(selector.startsWith(LIGHT_ONLY)).toBe(true)
  })

  it('does not colour a hover state as if it were the resting one', () => {
    const table = rules.filter((r) => r.selector.startsWith(LIGHT_ONLY) && r.selector.includes('text-amber-200'))
    for (const { selector } of table) expect(selector).not.toContain('[class*="text-amber-200')
  })
})
