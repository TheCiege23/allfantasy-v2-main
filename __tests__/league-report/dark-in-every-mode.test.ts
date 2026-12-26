import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/*
 * The homepage and /league-health are navy and purple in every mode. Found 2026-12-25: for anyone who had
 * chosen light mode, `html[data-mode='light'] .af-core` outranked both pages' own colours, so the homepage
 * headline was near-black on navy. A selector is easy to "simplify" back, and no other test would notice.
 */
const css = (path: string) => readFileSync(join(process.cwd(), path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** The custom properties one rule sets. */
function sets(source: string, selector: string): Set<string> {
  const at = source.indexOf(`${selector} {`)
  if (at < 0) return new Set()
  return new Set([...source.slice(at, source.indexOf('}', at)).matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]))
}
const uses = (source: string) => new Set([...source.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]))

const light = sets(css('components/core-app/af-core.css'), "html[data-mode='light'] .af-core")
/** Badge and scoreboard colours: each comes as its own background and text pair, readable anywhere. */
const PAIRS = /^--(p|mu|chart|tier)-/

describe('dark in every mode', () => {
  it('control: light mode does change the colours these pages use', () => {
    expect([...light]).toEqual(expect.arrayContaining(['--bg', '--text', '--surface', '--accent']))
  })

  it('the homepage sets back everything light mode changes', () => {
    const page = sets(css('components/core-app/screens/landing-simplify.css'), "html[data-mode='light'] .af-core.af-lp.af-field")
    expect([...light].filter((name) => !PAIRS.test(name) && !page.has(name))).toEqual([])
    expect(page.has('--muted2'), 'the hint text in the username box').toBe(true)
  })

  it('/league-health sets every colour it uses, in a selector light mode cannot outrank', () => {
    const source = css('components/league-report/af-league-report.css')
    const page = sets(source, 'html[data-mode] .af-core.af-lr')
    expect(page.has('--muted2'), 'the hint text in the username box').toBe(true)
    expect([...uses(source)].filter((name) => light.has(name) && !page.has(name))).toEqual([])
  })
})
