import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * The floating support button and the floating theme pill share a row in the bottom-right corner.
 *
 * The pill is as wide as its label. On 2026-12-04 the label became "Switch to AF Legacy" and the
 * pill grew from 52px to 137px, over the support button, whose offsets had been chosen to clear a
 * 52px pill. The button is always 48px, so the fix runs the other way: the button publishes its
 * right offset and the pill starts 8px to the left of it.
 *
 * These read the sources, the way tablet-touch-targets.test.ts does for the same corner. Whether
 * the two boxes really stay apart in a browser is e2e/mobile/support-keyboard-layout.spec.ts,
 * "floating support clears the theme control".
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

/** The opening tag of the support opener, attributes and all. */
function openerTag(): string {
  const src = read('components/support/SupportCrestWidget.tsx')
  const at = src.indexOf('data-testid="open-support-widget"')
  expect(at).toBeGreaterThan(-1)
  const start = src.lastIndexOf('<button', at)
  const end = src.indexOf('\n      >', at)
  expect(start).toBeGreaterThan(-1)
  expect(end).toBeGreaterThan(at)
  return src.slice(start, end)
}

describe('the support button publishes where it is', () => {
  it('takes its right offset from the shared token, with the old phone value as the fallback', () => {
    expect(openerTag()).toContain("style={{ right: 'var(--af-support-fab-right, 4.75rem)' }}")
  })

  it('has no right-offset class left to disagree with the token', () => {
    const classes = openerTag().match(/className="([^"]*)"/)
    expect(classes).not.toBeNull()
    const right = classes![1].split(/\s+/).filter((c) => /^(?:[a-z0-9-]+:)*-?right-/.test(c))
    expect(right).toEqual([])
  })

  it('is marked so a stylesheet can tell it is on the page, and is 48px wide', () => {
    const tag = openerTag()
    expect(tag).toContain('data-af-support-opener=""')
    const classes = tag.match(/className="([^"]*)"/)![1].split(/\s+/)
    expect(classes).toContain('w-12')
    expect(classes).toContain('h-12')
  })
})

describe('the theme pill starts beside it', () => {
  it('reads the pill offset, and falls back to the corner inset where there is no support button', () => {
    const src = read('components/theme/GlobalModeToggle.tsx')
    expect(src).toContain("right: 'var(--af-mode-pill-right, var(--af-fab-inset, 18px))'")
    expect(src).not.toContain("{ right: 'var(--af-fab-inset, 18px)', bottom")
  })
})

describe('the tokens in globals.css', () => {
  const css = read('app/globals.css')

  it("carry the button's own offsets: 4.75rem, and 7rem from 1024px up", () => {
    expect(css).toMatch(/:root\s*\{\s*--af-support-fab-right:\s*4\.75rem;\s*\}/)
    expect(css).toMatch(
      /@media \(min-width: 1024px\)\s*\{\s*:root\s*\{\s*--af-support-fab-right:\s*7rem;\s*\}\s*\}/,
    )
  })

  it('put the pill 48px plus an 8px gap further left, only where the button is shown', () => {
    const rule = css.match(
      /html:not\(\[data-af-comms-dock\]\):has\(\[data-af-support-opener\]\)\s*\{([^}]*)\}/,
    )
    expect(rule).not.toBeNull()
    expect(rule![1].replace(/\s+/g, ' ').trim()).toBe(
      '--af-mode-pill-right: calc(var(--af-support-fab-right) + 48px + 8px);',
    )
    // Set nowhere else: an unconditional value would move the pill on pages with no support button.
    expect(css.match(/--af-mode-pill-right\s*:/g)).toHaveLength(1)
  })
})
