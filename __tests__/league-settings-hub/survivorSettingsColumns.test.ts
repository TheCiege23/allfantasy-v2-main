import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Survivor settings open as a panel inside League Settings, at most 1040px wide however wide the window is. The page's
 * own 240px and 400px side columns left the settings between them 78px in a 1280px window (2026-12-27).
 */
const css = readFileSync(join(process.cwd(), 'components/survivor/survivor-core.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const PANEL = 1040
/** The px a rule's fixed columns, gaps and side padding take, so what is left is the settings' own column. */
const taken = (columns: string) => [...columns.matchAll(/(\d+)px/g)].reduce((sum, m) => sum + Number(m[1]), 0) + (columns.trim().split(/\s+/).length - 1) * 24 + 56

describe('Survivor settings inside League Settings', () => {
  const wide = /@media \(min-width:1181px\)\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''

  it('leaves the settings most of the panel on a desktop', () => {
    const own = /\.svt-layout\{display:grid;grid-template-columns:([^;]+);/.exec(css)![1]!
    expect(PANEL - taken(own)).toBeLessThan(400) // the page's own three columns do not fit here
    const inPanel = /\.af-lsh \.svt-layout\{grid-template-columns:([^;}]+)/.exec(wide)?.[1]
    expect(inPanel).toBeDefined()
    expect(PANEL - taken(inPanel!)).toBeGreaterThan(700)
  })

  it('puts the season preview under them, never under the pinned section list, which would cover it', () => {
    const tablet = /@media \(max-width:1180px\)\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''
    for (const rules of [wide, tablet]) expect(/\.svt-side\{([^}]*)\}/.exec(rules)?.[1]).toBe('grid-column:2;position:static')
    // A phone has one column, so column 2 would squeeze in a second.
    const phone = /@media \(max-width:760px\)\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''
    expect(phone).toContain('.svt-side{grid-column:auto}')
  })

  it('keeps each section name inside its own button on a phone', () => {
    const phone = /@media \(max-width:760px\)\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''
    // The strip scrolls sideways. Left to shrink, all ten buttons were 6 to 10px narrower than their names (2026-12-27).
    expect(phone).toMatch(/\.svt-nav\{[^}]*overflow-x:auto/)
    expect(/\.svt-nav a\{([^}]*)\}/.exec(phone)?.[1]?.split(';')).toEqual(expect.arrayContaining(['white-space:nowrap', 'flex:none']))
  })
})
