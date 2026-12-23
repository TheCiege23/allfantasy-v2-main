import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * The Music tab, walked at 390x844 in both themes (2026-12-23). The chat's accent turns from bright
 * cyan to a dark teal on the light theme, but the text on it was a fixed near-black: "YouTube" and
 * "Search" measured 2.8:1 there. With the accent's own ink they measure 5.9:1 (12.4:1 dark). Stop,
 * the source switch and Clear were 36px, 36px and 27px tall. jsdom computes no styles, so this pins
 * the rules those measurements came from.
 */
const css = readFileSync(join(process.cwd(), 'components/app-music/af-app-music.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }))
const bodyOf = (selector: string) => rules.find((r) => r.selector === selector)?.body ?? ''

describe('the Music tab can be read and tapped', () => {
  it('text on the accent uses the accent\'s own ink, in every theme', () => {
    const onAccent = rules.filter((r) => /(?:^|[;\s])background: var\(--accent,/.test(r.body))
    expect(onAccent.map((r) => r.selector)).toEqual(
      expect.arrayContaining(['.af-amp-icon--main', ".af-amp-switchbtn[aria-selected='true']", '.af-amp-btn']),
    )
    for (const rule of onAccent) expect(rule.body, rule.selector).toContain('color: var(--accent-ink,')
  })

  it.each(['.af-amp-switchbtn', '.af-amp-chip', '.af-amp-btn', '.af-amp-input', '.af-amp-linkbtn'])(
    '%s is at least 44px tall',
    (selector) => {
      expect(Number(/min-height: (\d+)px/.exec(bodyOf(selector))?.[1] ?? 0)).toBeGreaterThanOrEqual(44)
    },
  )
})
