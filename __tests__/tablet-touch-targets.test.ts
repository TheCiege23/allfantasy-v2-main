// @vitest-environment jsdom
/**
 * Backlog item 10 (docs/simplify/PLAN.md): tablets are tapped with a thumb but are wider than the
 * phone layout, so the phone's 44px floor never reached them. Each rule here is pinned INSIDE a
 * `(pointer: coarse)` query, so mouse and trackpad keep the compact desktop sizes.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import postcss, { type AtRule, type Rule } from 'postcss'
import { afterEach, describe, expect, it } from 'vitest'
import { COMMS_DOCK_ATTR, markCommsDockMounted } from '@/components/core-app/comms/commsEvents'

const root = path.resolve(__dirname, '..')
const read = (p: string) => readFileSync(path.join(root, p), 'utf8')

/** Every declaration of `prop` for a rule whose selector list contains `needle`, inside a coarse-pointer query. */
function coarseValues(file: string, needle: string, prop: string): string[] {
  const out: string[] = []
  postcss.parse(read(file)).walkAtRules('media', (at: AtRule) => {
    if (at.params.replace(/\s+/g, '') !== '(pointer:coarse)') return
    at.walkRules((rule: Rule) => {
      if (!rule.selector.includes(needle)) return
      rule.walkDecls(prop, (d) => { out.push(d.value) })
    })
  })
  return out
}

describe('tablet tap targets reach 44px on a coarse pointer', () => {
  const cases: Array<[string, string, string]> = [
    // League page: side nav, "Viewing" switcher, rules / settings icons, "Edit" (any button).
    ['components/league/native/native-league.css', 'button', 'min-height'],
    ['components/league/native/native-league.css', '.nl-viewing', 'min-height'],
    ['components/league/native/native-league.css', 'a.nl-button', 'min-width'],
    // Core home.
    ['components/core-app/af-core-shell.css', '.af-import-btn', 'min-height'],
    ['components/core-app/af-core-shell.css', '.af-nav-support', 'min-height'],
    ['components/core-app/af-core-shell.css', '.af-core-bracket-promo-button', 'min-height'],
    ['components/core-app/af-core-shell.css', '.af-core-bracket-promo-browse', 'min-height'],
    ['components/core-app/af-core-shell.css', '.af-help-dot::after', 'height'],
    ['components/core-app/home/af-home-guide.css', '.af-hg-more', 'min-height'],
    ['components/core-app/home/af-home-guide.css', '.af-hg-whyfold > summary', 'min-height'],
    // League list.
    ['components/core-app/af-my-leagues-guide.css', '.af-mlg-chip', 'min-height'],
    ['components/core-app/af-my-leagues-guide.css', '.af-ml-select select', 'min-height'],
  ]
  it.each(cases)('%s %s %s', (file, selector, prop) => {
    expect(coarseValues(file, selector, prop)).toContain('44px')
  })
})

describe('one floating button where the chat dock is mounted', () => {
  it('the support crest hides on the dock attribute', () => {
    const src = read('components/support/SupportCrestWidget.tsx')
    expect(src).toContain('[html[data-af-comms-dock]_&]:hidden')
    expect(COMMS_DOCK_ATTR).toBe('data-af-comms-dock')
  })

  it('the shortcut hint shows only with a fine pointer, above the crest', () => {
    const src = read('components/shell/ResponsiveNavSystem.tsx')
    const hint = src.match(/className="([^"]*)"\s*>\s*<p className="font-semibold text-white\/90">Chimmy shortcuts/)
    expect(hint).not.toBeNull()
    const cls = hint![1].split(/\s+/)
    expect(cls).toContain('[@media(hover:hover)_and_(pointer:fine)]:lg:block')
    expect(cls).not.toContain('lg:block')
    expect(cls).toContain('lg:bottom-44')
  })
})

describe('markCommsDockMounted', () => {
  afterEach(() => document.documentElement.removeAttribute(COMMS_DOCK_ATTR))
  const has = () => document.documentElement.hasAttribute(COMMS_DOCK_ATTR)

  it('keeps the attribute while any dock is still mounted', () => {
    const a = markCommsDockMounted()
    const b = markCommsDockMounted()
    a()
    expect(has()).toBe(true)
    b()
    expect(has()).toBe(false)
  })

  it('a second release of the same dock does not release another', () => {
    const a = markCommsDockMounted()
    const b = markCommsDockMounted()
    a()
    a()
    expect(has()).toBe(true)
    b()
    expect(has()).toBe(false)
  })
})
