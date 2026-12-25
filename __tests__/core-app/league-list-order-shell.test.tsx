/**
 * The playoff order as the /core list draws it (owner, 2026-12-24): the leagues you can still win come first, the
 * reason is on the row, a keeper league opens on the players to keep, and "My order" is one menu away.
 * The order itself is pinned in league-list-order.test.ts.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// One router object, as in the app: a new one per render would re-run every effect that depends on it, without end.
const nav = vi.hoisted(() => ({ router: { push: () => {}, replace: () => {}, prefetch: () => {}, refresh: () => {} } }))
vi.mock('next/navigation', () => ({
  useRouter: () => nav.router,
  usePathname: () => '/core/my-team',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/components/core-app/comms/CommsDock', () => ({ default: () => null }))
vi.mock('@/components/core-app/SyncNowButton', () => ({ default: () => null }))
vi.mock('@/components/core-app/GeoRestrictionNotice', () => ({ GeoRestrictionNotice: () => null }))
vi.mock('@/components/core-app/AfCrest', () => ({ AfCrest: () => null }))
vi.mock('@/components/MiniPlayerImg', () => ({ default: () => null }))
vi.mock('@/components/core-app/ScopeSwitcher', () => ({ ScopeSwitcher: () => null, default: () => null }))

import AfCoreShell from '@/components/core-app/AfCoreShell'
import type { LeagueListRanks } from '@/lib/core-app/leagueListRank'

const LEAGUES = ['redraft', 'keeper', 'long-shot', 'favorite'].map((id) => ({ id, name: `League ${id}`, platform: 'espn', mark: 'L', sport: 'NFL' }))
const RANKS: LeagueListRanks = {
  started: ['NFL'],
  byLeague: {
    redraft: { group: 'redraft', score: 0, fact: { kind: 'missed' } },
    keeper: { group: 'keeper', score: 0, fact: { kind: 'keeper' } },
    'long-shot': { group: 'hunt', score: 12, fact: { kind: 'title', pct: 12 } },
    favorite: { group: 'hunt', score: 48, fact: { kind: 'title', pct: 48 } },
  },
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, odds: {} }), { status: 200 })))
  window.localStorage.clear()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.body.innerHTML = '' })

const el = (extra: Record<string, unknown> = {}) => (
  <AfCoreShell active="home" leagues={LEAGUES as never} syncAge={{ label: 'just now', stale: false }} syncEligibleCount={0} leagueRanks={RANKS} {...extra}>
    <div>screen</div>
  </AfCoreShell>
)
function shell(extra: Record<string, unknown> = {}) {
  const c = render(el(extra)).container
  if (c.querySelector('.af-shell')?.getAttribute('data-rail-open') !== 'true') fireEvent.click(c.querySelector('.af-rail-toggle')!)
  return c
}
const tiles = (c: HTMLElement) => [...c.querySelectorAll<HTMLAnchorElement>('#af-rail-scroll a.af-rail-tile[href*="league="]')]
const ids = (c: HTMLElement) => tiles(c).map((t) => t.getAttribute('href')!.replace(/^.*league=/, ''))
const headings = (c: HTMLElement) => [...c.querySelectorAll('#af-rail-scroll .af-rail-sport[data-section]')].map((h) => h.getAttribute('data-section'))

describe('the /core list in playoff order', () => {
  it('puts the best chance first and says why on the row', () => {
    const c = shell()
    expect(ids(c)).toEqual(['favorite', 'long-shot', 'keeper', 'redraft'])
    expect(headings(c)).toEqual(['hunt', 'keepers', 'redraft'])
    expect(tiles(c).map((t) => t.querySelector('[data-fact]')?.textContent)).toEqual(['48% to win the title', '12% to win the title', 'See who to keep', 'Missed the playoffs'])
  })

  it('opens a keeper league on the players to keep', () => {
    expect(tiles(shell())[2]!.getAttribute('href')).toBe('/core/keepers?league=keeper')
  })

  it('has one menu for the order, and "My order" puts the list back in your own', () => {
    const c = shell()
    const menu = screen.getAllByRole('combobox', { name: 'League order' })
    expect(menu).toHaveLength(1)
    fireEvent.change(menu[0]!, { target: { value: 'mine' } })
    expect(ids(c)).toEqual(['redraft', 'keeper', 'long-shot', 'favorite'])
    fireEvent.change(screen.getByRole('combobox', { name: 'League order' }), { target: { value: 'playoffs' } })
    expect(ids(c)[0]).toBe('favorite')
  })

  it('offers no order menu before any playoffs start', () => {
    shell({ leagueRanks: { started: [], byLeague: {} } })
    expect(screen.queryByRole('combobox', { name: 'League order' })).toBeNull()
  })

  it('shows no "Checking…" heading above the hunt while the lineup check is on its way', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener: () => {}, removeEventListener: () => {} }))
    const c = render(el()).container
    fireEvent.click(c.querySelector('[aria-controls="af-mobile-more"]')!)
    fireEvent.click(screen.getByTestId('af-more-leagues'))
    expect(ids(c)[0]).toBe('favorite')
    expect(c.querySelector('[data-testid="rail-needs-pending"]')).toBeNull()
  })
})

it('a row keeps its height before scripts start, when the list has no open or closed mark yet', () => {
  const css = readFileSync(path.join(process.cwd(), 'components/core-app/af-core-shell.css'), 'utf8').replace(/\r\n/g, '\n')
  // Without it the rows shrink to fit the screen and each one's lines land on the next league.
  expect(css).toMatch(/\.af-shell:not\(\[data-rail-open='false'\]\) \.af-rail-scroll \.af-rail-tile \{\n\s*flex: none;/)
})
