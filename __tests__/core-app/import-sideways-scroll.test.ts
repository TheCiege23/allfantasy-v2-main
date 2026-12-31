import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss, { type AtRule, type Container, type Rule } from 'postcss'

/**
 * Two places on the import page slid the whole page sideways (measured in a browser, 2026-12-30, every
 * import step at 19 widths):
 *
 *  - the Fantrax CSV picker. A file input has a fixed natural width, 312px here, and its label could not
 *    shrink below it: 25px too wide on a 320px phone, 2px on a 344px foldable cover;
 *  - the results buttons. They turned full width at 600px but only stacked at 520px, so from 521 to 600px
 *    three full-width buttons shared one row and "View my leagues" sat off the screen.
 *
 * These read the EFFECTIVE value, the last declaration that applies at a width, so a later rule putting
 * the old value back fails here too.
 */
const CSS = readFileSync(resolve(__dirname, '../../components/core-app/af-import.css'), 'utf8')

/** Plain max/min-width bands only. Anything else (print, reduced motion, containers) does not count. */
function applies(node: Container | undefined, width: number): boolean {
  for (let at = node; at && at.type !== 'root'; at = at.parent as Container | undefined) {
    const rule = at as unknown as AtRule
    if (rule.type !== 'atrule' || rule.name !== 'media') return false
    for (const part of rule.params.split(/\s+and\s+/i)) {
      const band = part.trim().match(/^\((max|min)-width:\s*(\d+)px\)$/)
      if (!band) return false
      if (band[1] === 'max' ? width > Number(band[2]) : width < Number(band[2])) return false
    }
  }
  return true
}

/** Selectors are listed weakest first; a stronger one wins whatever the order in the file. */
function effective(css: string, selectors: string[], prop: string, width: number): string | undefined {
  const found: Array<string | undefined> = selectors.map(() => undefined)
  postcss.parse(css).walkRules((rule: Rule) => {
    if (!applies(rule.parent as Container | undefined, width)) return
    selectors.forEach((selector, i) => {
      if (rule.selectors.includes(selector)) rule.walkDecls(prop, (decl) => { found[i] = decl.value })
    })
  })
  return found.reverse().find((value) => value !== undefined)
}

const PICKER = ['.af-im-fx-files']
const ROW = ['.af-receipt-actions', '.af-im-workspace .af-receipt-actions']
const BUTTONS = ['.af-receipt-actions > *', '.af-im-workspace .af-receipt-actions > *']

describe('the import page never slides sideways', () => {
  it('lets the Fantrax file picker shrink below its natural width', () => {
    expect(effective(CSS, PICKER, 'min-width', 320)).toBe('0')
  })

  it.each([320, 390, 520, 521, 540, 600, 601, 768, 1280])('stacks the results buttons whenever they are full width: %ipx', (width) => {
    const fullWidth = effective(CSS, BUTTONS, 'width', width) === '100%'
    const stacked = effective(CSS, ROW, 'flex-direction', width) === 'column'
    expect(stacked).toBe(fullWidth)
    expect(fullWidth).toBe(width <= 600)
  })

  it('goes red when either rule is missing or put back', () => {
    const without = (rule: string) => CSS.split(rule).join('')
    expect(CSS).toContain('.af-im-fx-files { min-width: 0; }')
    expect(effective(without('.af-im-fx-files { min-width: 0; }'), PICKER, 'min-width', 320)).toBeUndefined()
    expect(effective(`${CSS}\n.af-im-fx-files { min-width: auto; }`, PICKER, 'min-width', 320)).toBe('auto')
    const stack = '.af-im-workspace .af-receipt-actions { flex-direction: column; gap: 8px; }'
    expect(CSS).toContain(stack)
    expect(effective(without(stack), ROW, 'flex-direction', 540)).toBeUndefined()
  })
})
