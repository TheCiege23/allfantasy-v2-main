// @vitest-environment node
/**
 * The landing page on a wide PC. Measured 2026-12-04: at 1440px and wider the page sat in a 1280px
 * box with bare side bands (body black beside the frame's --bg), so the accent commissioner band
 * stopped 80px short of each edge at 1440 and 320px at 1920. From 1281px the frame now runs edge
 * to edge, the nav, hero and accent band reach the window edges, and every other section keeps the
 * same 1280px column it had (content at 120..1320 at 1440, before and after).
 *
 * A stylesheet cannot be laid out in a unit test, so this pins the rules by where they sit in the
 * parsed CSS: a rule outside its `(min-width: 1281px)` block would widen the page on every size.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss, { type AtRule, type Rule } from 'postcss'
import { describe, expect, it } from 'vitest'

const CSS = readFileSync(resolve(__dirname, '../components/core-app/af-landing.css'), 'utf8')
const WIDE = '(min-width: 1281px)'

function wideRule(selector: string): Record<string, string> | null {
  let found: Record<string, string> | null = null
  postcss.parse(CSS).walkRules((rule: Rule) => {
    const sels = rule.selectors.map((s) => s.trim())
    if (!sels.includes(selector)) return
    const parent = rule.parent as AtRule | undefined
    if (!parent || parent.type !== 'atrule' || parent.params !== WIDE) return
    const decls: Record<string, string> = {}
    rule.walkDecls((d) => {
      decls[d.prop] = d.value
    })
    found = decls
  })
  return found
}

describe('landing page on a wide PC', () => {
  it('drops the 1280px frame and its rounded corners only from 1281px', () => {
    const lp = wideRule('.af-lp')
    expect(lp).not.toBeNull()
    expect(lp!['max-width']).toBe('none')
    expect(lp!['border-radius']).toBe('0')
    expect(lp!['--af-lp-gutter']).toBe('max(0px, calc((100% - 1280px) / 2))')
  })

  it('keeps every section in the old 1280px column by default', () => {
    expect(wideRule('.af-lp > *')?.['margin-inline']).toBe('var(--af-lp-gutter)')
    expect(wideRule('.af-lp > .af-launch-banner')?.['margin-inline']).toBe(
      'calc(40px + var(--af-lp-gutter))',
    )
  })

  it('runs the nav, hero glow and accent band to the window edges', () => {
    for (const sel of ['.af-lp > .af-lp-nav', '.af-lp > .af-lp-hero', '.af-lp > .af-lp-commish']) {
      const r = wideRule(sel)
      expect(r, sel).not.toBeNull()
      expect(r!['margin-inline'], sel).toBe('0')
      expect(r!['padding-inline'], sel).toBe('calc(40px + var(--af-lp-gutter))')
    }
  })
})
