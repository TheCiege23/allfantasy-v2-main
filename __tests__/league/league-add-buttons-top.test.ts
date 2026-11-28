/**
 * Create / Import a league lead every league list (owner, 2026-11-28: "move create league and import league to the
 * top … ppl may not be able to find it at the bottom"), and the league switcher closes on a click outside it
 * ("if I click outside the league search, nothing happens … what if i changed my mind").
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')

describe('add a league, at the top', () => {
  it('league workspace switcher: actions above the search, no footer', () => {
    const ws = read('components/league/native/NativeLeagueWorkspace.tsx')
    const dialog = ws.slice(ws.indexOf('<dialog ref={switcherRef}'))
    expect(dialog.indexOf('nl-switcher-actions')).toBeGreaterThan(-1)
    expect(dialog.indexOf('nl-switcher-actions')).toBeLessThan(dialog.indexOf('nl-switcher-search'))
    expect(dialog).not.toMatch(/<footer><Link className="nl-button nl-primary" href="\/create-league">/)
  })
  it('league workspace rail: create and import above the leagues', () => {
    const ws = read('components/league/native/NativeLeagueWorkspace.tsx')
    expect(ws.indexOf('data-testid="nl-rail-adds"')).toBeLessThan(ws.indexOf('<div className="nl-rail-leagues"'))
  })
  it('core page: the scope switcher and the rail put create / import above the leagues', () => {
    const scope = read('components/core-app/ScopeSwitcher.tsx')
    expect(scope.indexOf('data-testid="scope-add-league"')).toBeLessThan(scope.indexOf('<ul className="af-scope-list"'))
    const shell = read('components/core-app/AfCoreShell.tsx')
    expect(shell.indexOf('data-testid="af-rail-adds"')).toBeLessThan(shell.indexOf('<div className="af-rail-scroll"'))
  })
})

describe('the switcher closes on an outside click', () => {
  it('a click on the backdrop (outside the box) closes it; inside does not', () => {
    const ws = read('components/league/native/NativeLeagueWorkspace.tsx')
    expect(ws).toMatch(/onClick=\{event => \{ if \(event\.target !== event\.currentTarget\) return;[^}]*getBoundingClientRect\(\);[^}]*setSwitcherOpen\(false\) \}\}/)
  })
})
