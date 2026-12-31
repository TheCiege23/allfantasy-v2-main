import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss, { type AtRule, type Rule } from 'postcss'

/**
 * On a touch screen the import page's buttons are at least 44px tall. Sixteen of them kept a 32 to 42px
 * height because the shared button starts at 36px and nothing on this page raised it (measured on every
 * import step at six widths, 2026-12-30).
 *
 * Two mistakes this guards against: a button dropped from the rule, and the rule reaching the done screen,
 * whose buttons are taller already, where a 44px minimum would shrink them.
 */
const CSS = readFileSync(resolve(__dirname, '../../components/core-app/af-import.css'), 'utf8')
const TOUCH = '(max-width: 720px), (pointer: coarse)'

function touchRules(css: string): Array<{ selector: string; minHeight: string }> {
  const found: Array<{ selector: string; minHeight: string }> = []
  postcss.parse(css).walkAtRules('media', (media: AtRule) => {
    if (media.params !== TOUCH) return
    media.walkRules((rule: Rule) => {
      if (!rule.selector.startsWith('.af-core.af-im-workspace ')) return
      rule.walkDecls('min-height', (decl) => { found.push({ selector: rule.selector, minHeight: decl.value }) })
    })
  })
  return found
}

const named = (css: string, button: string) =>
  touchRules(css).filter((rule) => new RegExp(`\\${button}(?![\\w-])`).test(rule.selector)).map((rule) => rule.minHeight)

describe('import buttons on touch screens', () => {
  it.each([
    '.af-btn--ghost',
    '.af-im-fx-go',
    '.af-im-verify-link',
    '.af-guide-seg-btn',
    '.af-ir-roster-toggle',
    '.af-mi-repair',
    '.af-next-actions a',
    '.af-im-pick-fresh a',
  ])('%s is at least 44px tall', (button) => {
    expect(named(CSS, button)).toEqual(['44px'])
  })

  it('leaves the taller done-screen buttons alone', () => {
    const ghost = touchRules(CSS).find((rule) => rule.selector.includes('.af-btn--ghost'))
    expect(ghost?.selector).toContain('.af-btn--ghost:where(:not(.af-done-alt))')
  })

  it('goes red when a button is dropped from the rule', () => {
    expect(named(CSS.replace('.af-im-fx-go, .af-im-verify-link', '.af-im-verify-link'), '.af-im-fx-go')).toEqual([])
  })
})
