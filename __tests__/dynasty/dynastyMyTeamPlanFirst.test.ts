/**
 * My team reads team, plan, starters in every format, dynasty included (owner, 2026-12-15: say what to do next, then
 * show the one roster it applies to).
 *
 * This file used to pin the opposite for dynasty: on a page under 900px the starters were lifted over the Sleeper check,
 * the decision (742px) and the matchup card (2026-11-06). Those cards are gone, and `.af-mt-head` / `.af-mt-lock`, which
 * that rule also ordered, no longer open the page. Left in place it put the whole roster above the team name and the
 * plan: the plan began at y=1375 at 390px, and at y=1231 even at 1440px.
 *
 * The page stacks in source order, so any `order` on one of these sections is a section out of place.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const CORE = join(process.cwd(), 'components/core-app')
const sheets = [CORE, join(CORE, 'myteam')].flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith('.css')).map((f) => join(dir, f)))
const SECTION = /(?:\.af-mt-(?:who|decision|starters|head|lock)|\.af-mtg-head|\.af-plan|#af-mt-starters)$/

/** Selectors that move one of the page's sections. */
function reordered(css: string): string[] {
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]+)\{([^{}]*)\}/g)
  return [...rules].flatMap(([, selectors, body]) =>
    /(?:^|[;\s])order\s*:/.test(body!) ? selectors!.split(',').map((s) => s.trim()).filter((s) => SECTION.test(s)) : [])
}

describe('My team: the plan, then the starters', () => {
  it('sees the rule that used to put dynasty starters first', () => {
    const old = `@container af-mt (max-width: 899px){
      .af-core.af-shell[data-dynasty-background=true] .af-mt > .af-mt-head{order:-3}
      .af-core.af-shell[data-dynasty-background=true] .af-mt #af-mt-starters{order:-1}
    }`
    expect(reordered(old)).toHaveLength(2)
    expect(reordered('.af-mt-decision{border:0}')).toEqual([])
  })

  it('no stylesheet moves a section out of page order', () => {
    expect(sheets.length).toBeGreaterThan(20)
    expect(sheets.flatMap((f) => reordered(readFileSync(f, 'utf8')).map((s) => `${f.slice(CORE.length + 1)}: ${s}`))).toEqual([])
  })

  it('the page itself puts the team, the plan and the roster in that order', () => {
    const page = readFileSync(join(CORE, 'screens/MyTeam.tsx'), 'utf8').replace(/\r\n/g, '\n')
    const at = ['<header className="af-mt-who">', '<MyTeamGuide\n', '<LineupPlanCard\n', ') : roster}'].map((s) => page.indexOf(s))
    expect(at.every((n) => n > 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })
})
