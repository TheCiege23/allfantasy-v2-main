/**
 * My team: one card per player (af-my-team-rows.css, 2026-12-16). The owner's report: the roster was wide empty
 * lines with the numbers far from the names. Starters, Bench, IR, Taxi and a paired league's college side share
 * one row, so one sheet lays it out, in every format. Before this, five sheets each re-declared the row's grid.
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import postcss, { type AtRule, type Rule } from 'postcss'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/core/my-team',
  useSearchParams: () => new URLSearchParams(),
}))

import { MyTeam } from '@/components/core-app/screens/MyTeam'
import { dynastyMyTeamFixture } from '@/app/e2e/dynasty-core/myteam/fixture'
import { statusShorthand } from '@/lib/core-app/myTeamStatusShorthand'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const ROWS = read('components/core-app/af-my-team-rows.css')
const SCREEN = read('components/core-app/screens/MyTeam.tsx')
const LIST = ".af-core .af-mt-list[data-look='h2h']"

/** Declarations for `selector` in exactly the at-rule chain `at` ('' = top level), later rules winning. */
function inQuery(selector: string, at = ''): Record<string, string> {
  const out: Record<string, string> = {}
  postcss.parse(ROWS).walkRules((rule: Rule) => {
    if (!rule.selectors.includes(selector)) return
    const chain: string[] = []
    for (let p = rule.parent; p && p.type !== 'root'; p = p.parent) chain.push(`@${(p as AtRule).name} ${(p as AtRule).params}`)
    if (chain.join(' / ') !== at) return
    rule.walkDecls((d) => {
      out[d.prop] = d.value
    })
  })
  return out
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}', { status: 503 }))))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('every roster list draws player cards', () => {
  it('starters, bench, IR, taxi and open taxi spots all carry the look', () => {
    expect(SCREEN.match(/<ul className="af-mt-list"/g)?.length).toBe(5)
    expect(SCREEN.match(/<ul className="af-mt-list" data-look="h2h">/g)?.length).toBe(5)
  })

  it('is the last My team sheet but the guide’s, so it wins ties with the base and the format sheets', () => {
    const at = SCREEN.indexOf("af-my-team-rows.css'")
    expect(at).toBeGreaterThan(SCREEN.indexOf("af-my-team.css'"))
    expect(at).toBeGreaterThan(SCREEN.indexOf("af-core-redraft-myteam.css'"))
  })

  it('each player is a box with space around it, not a line with a divider', () => {
    expect(inQuery(".af-mt-list[data-look='h2h']").gap).toBe('8px')
    expect(inQuery(`${LIST} > .af-mt-row`)).toMatchObject({ border: '1px solid var(--line)', 'border-radius': '14px' })
  })

  it.each([
    'af-my-team.css',
    'af-my-team-dynasty.css',
    'af-core-redraft-myteam.css',
  ])('%s does not lay the row out: no grid, padding or divider on .af-mt-row', (file) => {
    const found: string[] = []
    postcss.parse(read(`components/core-app/${file}`)).walkRules((rule) => {
      if (!rule.selectors.some((s) => /\.af-mt-row(?![\w-])[^\s>]*$/.test(s))) return
      rule.walkDecls(/^(display|grid-template-columns|padding.*|border-bottom.*|min-height|gap|row-gap|column-gap)$/, (d) => {
        found.push(`${rule.selector} { ${d.prop} }`)
      })
    })
    expect(found).toEqual([])
  })
})

describe('the card', () => {
  it('the position block is the card’s full height, whatever the card holds', () => {
    expect(inQuery(`${LIST} > .af-mt-row > .af-mt-slot`)).toMatchObject({ position: 'absolute', inset: '0 auto 0 0', width: 'var(--row-tab)' })
    expect(inQuery(`${LIST} > .af-mt-row`)).toMatchObject({ position: 'relative', padding: '9px var(--row-pad) 9px calc(var(--row-tab) + 12px)' })
  })

  it('the whole card opens the player card', () => {
    // Static button, so its ::after is sized by the card and not by the name.
    expect(inQuery(`${LIST} .af-mt-player-name > .af-pc-trigger`).position).toBe('static')
    expect(inQuery(`${LIST} .af-mt-player-name > .af-pc-trigger::after`)).toMatchObject({ position: 'absolute', inset: '0', transform: 'none' })
  })

  it('tints under a MOUSE only: a tint that sticks after a tap reads as a selection', () => {
    const hover = `${LIST} > .af-mt-row:not([data-empty='true']):hover`
    expect(inQuery(hover, '@media (hover: hover) and (pointer: fine)').background).toBeTruthy()
    expect(inQuery(hover)).toEqual({})
  })

  it('the injury tag sits beside the name, and only when there is something to say', () => {
    const { container } = render(<MyTeam data={dynastyMyTeamFixture({ markers: true })} />)
    const chips = [...container.querySelectorAll('.af-mt-row .af-mt-status')]
    expect(chips.length).toBeGreaterThan(0)
    expect(chips.every((c) => c.parentElement?.classList.contains('af-mt-player-name'))).toBe(true)
    expect(chips.some((c) => c.textContent === 'Q')).toBe(true)
    expect(inQuery(`${LIST} .af-mt-status:is([data-tone='none'], [data-tone='ok']:not([aria-label*='robable']))`).display).toBe('none')
  })

  it('the tag stays short enough to sit there: every designation is three characters or fewer', () => {
    for (const s of [
      'Questionable', 'Doubtful', 'Out', 'Probable', 'Did not practice', 'DNP', 'Injured Reserve', 'IR', '10-Day IL',
      '60-day IL', 'Suspended', 'PUP', 'Day-to-day', 'Game-time decision', 'Inactive', 'Active', 'Non-Football Injury',
    ]) expect(statusShorthand(s).short.length, s).toBeLessThanOrEqual(3)
  })
})

describe('the list’s own width decides the layout', () => {
  const PHONE = '@container af-mt-list (max-width: 480px)'
  const CELL = `${LIST} > .af-mt-row > .af-mt-player:not(.af-mt-empty-text):not(.af-mt-unresolved)`

  it('wide: the game gets its own column, so the middle of the card is not empty', () => {
    expect(inQuery(`${LIST} .af-mt-player-text:has(> .af-mt-player-meta)`, '@container af-mt-list (min-width: 700px)').display).toBe('grid')
  })

  it('phone: the game line takes the card’s full width under the name', () => {
    expect(inQuery(`${LIST} > .af-mt-row`, PHONE)['grid-template-columns']).toBe('auto minmax(0, 1fr) auto')
    expect(inQuery(`${LIST} .af-mt-player-text > :is(.af-mt-player-meta, .af-mt-factor-wrap)`, PHONE)['grid-column']).toBe('1 / -1')
  })

  it('phone: flattens only a real player; an empty or unresolved slot keeps its span', () => {
    expect(inQuery(CELL, PHONE).display).toBe('contents')
    expect(inQuery(`${CELL} > .af-mt-player-text`, PHONE).display).toBe('contents')
    expect(inQuery(`${LIST} .af-mt-player`, PHONE).display).toBeUndefined()
    expect(inQuery(`${LIST} :is(.af-mt-empty-text, .af-mt-unresolved)`)['grid-column']).toBe('1 / -1')
  })

  it('every at-rule is top level (CLAUDE.md: a nested block silently moves rules)', () => {
    postcss.parse(ROWS).walkAtRules((r) => {
      expect(r.parent?.type, `@${r.name} ${r.params}`).toBe('root')
    })
  })
})
