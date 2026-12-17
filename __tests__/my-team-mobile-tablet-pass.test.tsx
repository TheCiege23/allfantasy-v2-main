/**
 * My Team mobile & tablet pass, 2026-10-03 — measured on the live pages before and after (the CSS
 * injected into production, KBFL roster and the 65-league board):
 *
 *   league view  375px  starter row 109px → 85px; starters 2,162 → 1,855px; bench 1,477 → 1,268px
 *                768px  row 94px → 72px; starters 1,849 → 1,493px; name column 174 → 190px
 *                1440px every row byte-identical
 *   (the cross-league board's half went with that board on 2026-11-12)
 *
 * A rule in the wrong query reads the same to a text search, which is why the CSS checks walk the
 * parse tree and name the query each declaration must sit in.
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss, { type AtRule, type Rule } from 'postcss'
import { describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/core/my-team',
  useSearchParams: () => new URLSearchParams(),
}))

import { MyTeam } from '@/components/core-app/screens/MyTeam'
import type { LineupPlayer, MyTeamData } from '@/lib/core-app/myTeam'

const read = (f: string) => readFileSync(resolve(__dirname, '../components/core-app', f), 'utf8')
const MT_CSS = read('af-my-team.css')

/** Declarations for `selector` in exactly the at-rule chain `at`, later rules winning. */
function inQuery(css: string, selector: string, at: string): Record<string, string> {
  const out: Record<string, string> = {}
  postcss.parse(css).walkRules((rule: Rule) => {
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
const NARROW_PAGE = '@container af-mt (max-width: 500px)'
/* The row's own layout is pinned in __tests__/core-app/my-team-roster-cards.test.tsx since 2026-12-16. */

describe('league view: type on a narrow page', () => {
  it('reads at 12px — except the position badge and the app-wide eyebrow, on purpose', () => {
    for (const c of ['af-mt-status', 'af-mt-temp', 'af-mt-taxi-years', 'af-mt-section-note', 'af-mt-mu-sub', 'af-mt-bench-check-text']) {
      expect(inQuery(MT_CSS, `.af-core .${c}`, NARROW_PAGE)['font-size']).toBe('12px')
    }
    expect(inQuery(MT_CSS, '.af-core .af-mt-slot', NARROW_PAGE)['font-size']).toBeUndefined()
    expect(inQuery(MT_CSS, '.af-core .af-label', NARROW_PAGE)['font-size']).toBeUndefined()
  })
})

const player = (over: Partial<LineupPlayer> = {}): LineupPlayer => ({
  sleeperId: 'p1', name: 'Bo Nix', position: 'QB', team: 'DEN', sport: 'NFL', imageUrl: null,
  gameContext: 'DEN vs MIA · Sun 10/4 1:00p ET', kickoff: new Date('2099-10-04T17:00:00Z'),
  preseason: false, venue: null, injuryStatus: null, ruledOut: false, projectedPoints: 19.8,
  afProjectedPoints: 22.4, afEngineProjectedPoints: 21.1, indoors: false, weather: null,
  market: null, onBye: false, ...over,
})
const page = () => ({
  league: { id: 'l1', name: 'KBFL', platform: 'sleeper', format: 'dynasty' },
  team: { available: false, reason: 'n/a' },
  starters: { available: true, data: [{ slotLabel: 'QB', player: player(), empty: false, unresolvedId: null }] },
  bench: { available: true, data: [player({ sleeperId: 'b1' })] },
  ir: { available: false, reason: 'none' },
  taxi: { available: false, reason: 'none' },
  lock: { available: false, reason: 'n/a' },
  projections: { available: true, data: { total: 19.8, projected: 1, unprojected: 0, season: '2026', week: 4, afTotal: 22.4, afEngineTotal: 21.1, afProjected: 1, standardComparable: true } },
  projectionBasis: { notes: [], scoringKnown: true },
  nextMatchup: { available: false, reason: 'no schedule on file' },
  upcomingByes: [],
  rosterGrade: { available: false, reason: 'n/a' },
  liveScore: { available: false, reason: 'n/a' },
}) as unknown as MyTeamData

describe('the abbreviation key — a touch screen never shows a title', () => {
  it('is collapsed, under the Starters heading, once', () => {
    const { container } = render(<MyTeam data={page()} />)
    const keys = container.querySelectorAll('details.af-mt-key')
    expect(keys).toHaveLength(1)
    expect(keys[0].hasAttribute('open')).toBe(false)
    expect(keys[0].closest('section')?.querySelector('h2')?.textContent).toBe('Starters')
  })

  it('spells out every mark the roster draws, in visible text', () => {
    const { container } = render(<MyTeam data={page()} />)
    const terms = [...container.querySelectorAll('.af-mt-key dt')].map((d) => d.textContent)
    /* A healthy player carries no tag, so the key explains the absence instead of an H nobody sees (2026-12-16). */
    expect(terms).toEqual(['Q', 'D', 'O', 'IR', 'DNP', 'No tag', '—', '⌂', '☀ ☁', 'Sleeper · AF', 'OWN · START'])
    const text = container.querySelector('.af-mt-key')!.textContent!
    expect(text).toContain('not the same as confirmed healthy')
    /* The same explainer the column heading's tooltip carries — the key cannot drift from it. */
    expect(text).toContain('re-scored under YOUR league’s settings')
  })
})

describe('phone: the countdown above the Sleeper check strip', () => {
  it('keeps team context first, with the Sleeper check as one line inside it (2026-11-14)', () => {
    const { container } = render(<MyTeam data={page()} />)
    const kids = [...container.querySelector('.af-mt')!.children].map((c) => c.classList)
    // Whose team this is, then what to do: the same order on every width (2026-12-15).
    expect(kids[0].contains('af-mt-who')).toBe(true)
    expect(kids[1].contains('af-mtg-head')).toBe(true)
    // The Sleeper card is no longer a page-level block.
    expect(kids.some((k) => k.contains('af-lv'))).toBe(false)
    expect(container.querySelector('.af-mt-who .af-lv-line')).not.toBeNull()
  })
})
