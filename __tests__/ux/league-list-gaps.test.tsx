/**
 * The league list's medium and low gaps from the UX audit of #4546 (2026-12-03):
 *  1. The pager drew "‹ League A" while a right swipe opened the list.
 *  2. The swipe walked the raw league list: hidden leagues, and not the order the list shows.
 *  3. A slightly diagonal scroll started dragging the list in.
 *  4. The pager's list button was 32px tall.
 *  5. "Needs you" folded like a sport, and the fold was remembered.
 *  6. The rail's dots and "Needs you" followed different rules from /leagues (leagueDot.ts).
 *  7. Nothing showed while the lineup check was on its way; rows appeared under the finger.
 *  8. A failed lineup check looked like "nothing needs you".
 *  9. On the collapsed rail, colour was the only status signal.
 * 10. An open row said its status three times.
 * 11. No pressed state on rows or pager controls.
 * 12. The pager button didn't say it opens a panel, and its label replaced the position.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const nav = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: () => {}, prefetch: vi.fn(), refresh: vi.fn() },
}))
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

import { resetRailOddsCache } from '@/components/core-app/useRailOdds'
import AfCoreShell from '@/components/core-app/AfCoreShell'
import { LeagueSwipe } from '@/components/core-app/LeagueSwipe'
import { trayDragStarts } from '@/lib/core-app/leagueSwipe'
import { swipeLeagueOrder } from '@/lib/core-app/railArrange'
import { leagueMarksOf } from '@/lib/core-app/urgencyBadges'
import { leagueDot } from '@/lib/core-app/leagueDot'
import { railTileFlag } from '@/lib/core-app/railTileFlag'
import { guideReasonLabel, leagueTier } from '@/lib/core-app/myLeaguesGuide'

const css = (f: string) => readFileSync(path.join(process.cwd(), 'components/core-app', f), 'utf8').replace(/\r\n/g, '\n')

const LEAGUES = [
  { id: 'f1', name: 'Gridiron One', platform: 'espn', mark: 'G', sport: 'NFL' },
  { id: 'f2', name: 'Gridiron Two', platform: 'espn', mark: 'G', sport: 'NFL' },
  { id: 'f3', name: 'Gridiron Three', platform: 'espn', mark: 'G', sport: 'NFL' },
  { id: 'b1', name: 'Hoops One', platform: 'espn', mark: 'H', sport: 'NBA' },
  { id: 'b2', name: 'Hoops Two', platform: 'espn', mark: 'H', sport: 'NBA' },
]

const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, odds: {} }), { status: 200 }))
beforeEach(() => {
  resetRailOddsCache()
  vi.stubGlobal('fetch', fetchMock)
  window.localStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

function shell(extra: Record<string, unknown> = {}) {
  const view = render(
    <AfCoreShell active="home" leagues={LEAGUES as never} syncAge={{ label: 'just now', stale: false }} syncEligibleCount={0} {...extra}>
      <div>screen</div>
    </AfCoreShell>,
  )
  const c = view.container
  if (c.querySelector('.af-shell')?.getAttribute('data-rail-open') !== 'true') fireEvent.click(c.querySelector('.af-rail-toggle')!)
  return { c, view }
}
const scroll = (c: HTMLElement) => c.querySelector('#af-rail-scroll')!
const order = (c: HTMLElement) =>
  Array.from(scroll(c).children)
    .filter((el) => el.matches('.af-rail-sport, a.af-rail-tile[href*="league="]'))
    .map((el) => (el.classList.contains('af-rail-sport') ? `# ${el.getAttribute('data-section')}` : el.getAttribute('href')!.replace(/^.*league=/, '')))
const tile = (c: HTMLElement, id: string) => c.querySelector<HTMLAnchorElement>(`#af-rail-scroll a.af-rail-tile[href*="league=${id}"]`)!

const BADGES = {
  lineupLeagueIds: ['f2'],
  offerLeagueIds: [],
  leagueMarks: {
    f2: { dot: 'red', reason: '1 STARTER OUT' },
    f3: { dot: 'cyan', reason: 'DRAFTING' },
    b2: { dot: 'amber', reason: '1 STARTER FLAGGED' },
  },
}

// ── 6 ───────────────────────────────────────────────────────────────────────────────────────────────
describe('the rail follows /leagues: same dots, same "Needs you"', () => {
  it('a league mark is exactly the dot /leagues draws for it', () => {
    const rows = [
      { id: 'out', priority: 'urgent' as const, chips: [{ label: '1 STARTER OUT', tone: 'bad' }] },
      { id: 'draft', priority: 'draft' as const, chips: [{ label: 'DRAFTING' }] },
      { id: 'q', chips: [{ label: '2 STARTERS FLAGGED', tone: 'warn' }] },
      { id: 'unchecked', chips: [{ label: 'LINEUP NOT VERIFIED', tone: 'warn' }] },
      // Controls: a hurt bench player and a draft that has not started are notes, never dots.
      { id: 'bench', chips: [{ label: '2 FLAGGED', tone: 'warn' }] },
      { id: 'predraft', chips: [{ label: 'PRE DRAFT', tone: 'warn' }] },
    ]
    const marks = leagueMarksOf(rows)
    expect(marks).toEqual({
      out: { dot: 'red', reason: '1 STARTER OUT' },
      draft: { dot: 'cyan', reason: 'DRAFTING' },
      q: { dot: 'amber', reason: '2 STARTERS FLAGGED' },
      unchecked: { dot: 'amber', reason: 'LINEUP NOT VERIFIED' },
    })
    for (const r of rows) {
      const dot = leagueDot({ tier: leagueTier(r), priority: r.priority ?? null, chips: r.chips, reason: guideReasonLabel(r.chips) })
      expect(marks[r.id]?.dot ?? null).toBe(dot)
    }
  })

  it('a draft under way and a questionable starter join "Needs you", in the /leagues colours, with a pill', () => {
    const { c } = shell({ urgencyBadges: BADGES })
    expect(order(c).slice(0, 4)).toEqual(['# needs', 'f2', 'f3', 'b2'])
    expect(tile(c, 'f2').querySelector('.af-rail-dot')!.getAttribute('data-tone')).toBe('bad')
    expect(tile(c, 'f3').querySelector('.af-rail-dot')!.getAttribute('data-tone')).toBe('draft')
    expect(tile(c, 'b2').querySelector('.af-rail-dot')!.getAttribute('data-tone')).toBe('warn')
    expect(tile(c, 'f2').textContent).toContain('Fix lineup')
    expect(tile(c, 'f3').textContent).toContain('Drafting')
    expect(tile(c, 'b2').textContent).toContain('Check lineup')
    expect(tile(c, 'f3').getAttribute('aria-label')).toContain('draft under way')
  })

  it('control: without marks (an older cached read) the lineup and offer lists still decide, as before', () => {
    const { c } = shell({ urgencyBadges: { lineupLeagueIds: ['f2'], offerLeagueIds: ['b1'] } })
    expect(order(c).slice(0, 3)).toEqual(['# needs', 'f2', 'b1'])
    expect(tile(c, 'f2').querySelector('.af-rail-dot')!.getAttribute('data-tone')).toBe('bad')
    expect(tile(c, 'b1').querySelector('.af-rail-dot')!.getAttribute('data-tone')).toBe('warn')
  })
})

// ── 5 ───────────────────────────────────────────────────────────────────────────────────────────────
describe('"Needs you" cannot be folded away', () => {
  it('its heading is not a fold button, and a remembered fold does not hide it', () => {
    window.localStorage.setItem('af-rail-folded-sports', JSON.stringify(['needs', 'NFL']))
    const { c } = shell({ urgencyBadges: BADGES })
    const heading = scroll(c).querySelector('[data-section="needs"]')!
    expect(heading.tagName).not.toBe('BUTTON')
    expect(order(c).slice(0, 4)).toEqual(['# needs', 'f2', 'f3', 'b2'])
    // Control: a sport's fold is still remembered.
    expect(scroll(c).querySelector('button[data-section="NFL"]')!.getAttribute('aria-expanded')).toBe('false')
  })

  it('a sport heading is a 44px target on a touch screen', () => {
    expect(css('af-core-shell.css')).toMatch(/@media \(pointer: coarse\) \{\n\s*\.af-core\.af-shell\[data-rail-open='true'\] button\.af-rail-sport \{\n\s*min-height: 44px;/)
  })
})

// ── 7, 8 ────────────────────────────────────────────────────────────────────────────────────────────
describe('while the lineup check is on its way, and when it fails', () => {
  const phone = () =>
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener: () => {}, removeEventListener: () => {} }))
  /* On a phone the tray opens from More → Leagues, the way a person opens it. */
  const phoneShell = () => {
    const view = render(
      <AfCoreShell active="home" leagues={LEAGUES as never} syncAge={{ label: 'just now', stale: false }} syncEligibleCount={0}>
        <div>screen</div>
      </AfCoreShell>,
    )
    const c = view.container
    fireEvent.click(c.querySelector('[aria-controls="af-mobile-more"]')!)
    fireEvent.click(screen.getByTestId('af-more-leagues'))
    return { c, view }
  }

  it('the tray shows the "Needs you" block as "Checking…" until the badges land', () => {
    phone()
    const { c, view } = phoneShell()
    expect(c.querySelector('[data-testid="rail-needs-pending"]')).toHaveTextContent('Checking what needs you')
    view.rerender(
      <AfCoreShell active="home" leagues={LEAGUES as never} syncAge={{ label: 'just now', stale: false }} syncEligibleCount={0} urgencyBadges={BADGES as never}>
        <div>screen</div>
      </AfCoreShell>,
    )
    expect(c.querySelector('[data-testid="rail-needs-pending"]')).toBeNull()
    expect(order(c)[0]).toBe('# needs')
  })

  it('gives up saying "Checking…" after 20 seconds on a screen that never sends badges', () => {
    vi.useFakeTimers()
    phone()
    const { c } = phoneShell()
    expect(c.querySelector('[data-testid="rail-needs-pending"]')).not.toBeNull()
    act(() => {
      vi.advanceTimersByTime(20_001)
    })
    expect(c.querySelector('[data-testid="rail-needs-pending"]')).toBeNull()
  })

  it('a failed lineup check says so instead of an empty "Needs you"', () => {
    const { c } = shell({ urgencyBadges: { lineupLeagueIds: null, offerLeagueIds: [] } })
    expect(c.querySelector('[data-testid="rail-needs-unknown"]')).toHaveTextContent("Couldn't check lineups")
  })

  it('control: a lineup check that found nothing says nothing', () => {
    const { c } = shell({ urgencyBadges: { lineupLeagueIds: [], offerLeagueIds: [] } })
    expect(c.querySelector('[data-testid="rail-needs-unknown"]')).toBeNull()
    expect(c.querySelector('[data-testid="rail-needs-pending"]')).toBeNull()
  })
})

// ── 9, 10 ───────────────────────────────────────────────────────────────────────────────────────────
describe('status in words, said once', () => {
  it('the hover text carries the status, not only the dot colour', () => {
    const { c } = shell({ urgencyBadges: BADGES })
    expect(tile(c, 'f2').getAttribute('title')).toMatch(/— Fix lineup$/)
    expect(tile(c, 'f3').getAttribute('title')).toMatch(/— Drafting$/)
    // Control: a league that needs nothing says nothing extra.
    expect(tile(c, 'b1').getAttribute('title')).not.toMatch(/—/)
  })

  it('a row with a pill marks its dot, and the open rail hides that dot; the collapsed rail keeps it', () => {
    const { c } = shell({ urgencyBadges: BADGES })
    expect(tile(c, 'f2').querySelector('.af-rail-dot')!.getAttribute('data-flagged')).toBe('true')
    const s = css('af-core-shell.css')
    expect(s).toContain(".af-core.af-shell[data-rail-open='true'] .af-rail-dot[data-flagged='true'] {\n  display: none;")
    expect(s).not.toMatch(/data-rail-open='false'\] \.af-rail-dot\[data-flagged/)
  })
})

// ── backlog #4: the collapsed strip says what a dot means ───────────────────────────────────────────
describe('the collapsed strip carries a word, not only a colour', () => {
  const word = (c: HTMLElement, id: string) => tile(c, id).querySelector('.af-rail-tile-flag')

  it('each flagged crest carries one short word in its dot tone; a league that needs nothing carries none', () => {
    const { c } = shell({ urgencyBadges: { ...BADGES, offerLeagueIds: ['b1'] } })
    expect(word(c, 'f2')?.textContent).toBe('Fix')
    expect(word(c, 'f3')?.textContent).toBe('Draft')
    expect(word(c, 'b2')?.textContent).toBe('Check')
    expect(word(c, 'b1')?.textContent).toBe('Offer')
    expect(word(c, 'f1')).toBeNull()
    expect(tile(c, 'f1').hasAttribute('data-flag')).toBe(false)
    // The word and the dot come from one call, so they cannot disagree.
    for (const id of ['f2', 'f3', 'b2', 'b1']) {
      expect(word(c, id)!.getAttribute('data-tone')).toBe(tile(c, id).querySelector('.af-rail-dot')!.getAttribute('data-tone'))
    }
    // Hidden from the accessibility tree: the link's name already says it.
    expect(word(c, 'f2')!.getAttribute('aria-hidden')).toBe('true')
  })

  it('a lineup to fix outranks every other flag', () => {
    expect(railTileFlag({ attention: ['offer', 'lineup'], mark: 'cyan' })).toEqual({ kind: 'lineup', tone: 'bad' })
    expect(railTileFlag({ attention: ['offer'], mark: 'amber' })).toEqual({ kind: 'check', tone: 'warn' })
    expect(railTileFlag({ attention: ['drafting'], mark: null })).toEqual({ kind: 'drafting', tone: 'draft' })
    expect(railTileFlag({ attention: null, mark: null })).toBeNull()
  })

  it('shows on the collapsed strip only — hidden by default, in the tray, and on an open rail', () => {
    const s = css('af-core-shell.css')
    const block = s.slice(s.indexOf('the collapsed strip says what a dot means'))
    expect(block).toContain('.af-core .af-rail-tile-flag {\n  display: none;')
    expect(block).toMatch(/@media \(min-width: 721px\) \{\n  \.af-core\.af-shell:not\(\[data-rail-open='true'\]\) \.af-rail-tile\[data-flag\]/)
    expect(block).toMatch(/@media \(min-width: 1281px\) \{\n  \.af-core\.af-shell:not\(\[data-rail-open='false'\]\) \.af-rail-tile-flag \{\n    display: none;/)
  })
})

// ── 2 ───────────────────────────────────────────────────────────────────────────────────────────────
describe('the swipe walks the list it opens', () => {
  it('in the list order, hubs kept together, hidden leagues absent', () => {
    const rows = [{ id: 'n1' }, { id: 'h1', hub: { id: 'H' } }, { id: 's1' }]
    const leagues = [{ id: 's1' }, { id: 'h1', hub: { id: 'H' } }, { id: 'n1' }, { id: 'h2', hub: { id: 'H' } }]
    const order = swipeLeagueOrder([{ rows: [rows[0]!] }, { rows: [rows[1]!, rows[2]!] }], leagues)
    expect(order.map((l) => l.id)).toEqual(['n1', 'h1', 'h2', 's1'])
    // A league not in any section (hidden) is never reached.
    expect(swipeLeagueOrder([{ rows: [{ id: 'a' }] }], [{ id: 'a' }, { id: 'hidden' }]).map((l) => l.id)).toEqual(['a'])
  })
})

// ── 1, 3, 4, 11, 12 on the pager ────────────────────────────────────────────────────────────────────
function touch(target: Element, type: string, x: number, y: number) {
  const e = new Event(type, { bubbles: true }) as Event & { touches: unknown[]; changedTouches: unknown[] }
  const t = [{ clientX: x, clientY: y }]
  Object.assign(e, { touches: type === 'touchend' ? [] : t, changedTouches: t })
  act(() => {
    target.dispatchEvent(e)
  })
}
function mountPager(extra: Record<string, unknown> = {}) {
  const main = document.createElement('main')
  main.id = 'af-content'
  const content = document.createElement('div')
  content.textContent = 'screen'
  main.appendChild(content)
  const slot = document.createElement('div')
  main.appendChild(slot)
  document.body.appendChild(main)
  const L = [{ id: 'A', name: 'Alpha League' }, { id: 'B', name: 'Bravo League' }, { id: 'C', name: 'Charlie League' }]
  render(<LeagueSwipe leagues={L} selectedLeagueId="B" {...extra} />, { container: slot })
  return content
}

describe('the pager', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
  })

  it('with the list on offer, there is no "‹ previous league" link — the list button is ‹', () => {
    mountPager({ onOpenList: vi.fn() })
    expect(screen.queryByText('Alpha League')).toBeNull()
    expect(screen.getByText('Charlie League')).toBeTruthy()
  })

  it('control: without the list, the previous league link stays', () => {
    mountPager()
    expect(screen.getByText('Alpha League').closest('a')!.getAttribute('href')).toBe('/core/my-team?league=A')
  })

  it('the list button says it opens the list panel, where you are, and how many need you', () => {
    mountPager({ onOpenList: vi.fn(), needsCount: 2, listOpen: false })
    const all = screen.getByTestId('lswipe-all-leagues')
    expect(all.getAttribute('aria-controls')).toBe('af-rail')
    expect(all.getAttribute('aria-expanded')).toBe('false')
    expect(all.getAttribute('aria-label')).toBe('All leagues — league 2 of 3, 2 need you')
  })

  it('a diagonal drift does not start pulling the list in; a straight swipe does', () => {
    const drag = { start: vi.fn(), move: vi.fn(), end: vi.fn() }
    const el = mountPager({ onOpenList: vi.fn(), listDrag: drag })
    // Both of these already count as sideways for the peek (lockAxis: past 10px at 1.2:1), so they reach
    // the list's own guard: 30px right while drifting 20px down, and a short 15px nudge.
    for (const [dx, dy] of [[30, 20], [15, 2]] as const) {
      touch(el, 'touchstart', 200, 300)
      touch(el, 'touchmove', 200 + dx, 300 + dy)
      touch(el, 'touchend', 200 + dx, 300 + dy)
    }
    expect(drag.start).not.toHaveBeenCalled()
    // 30px right, 4px down: the list follows the finger.
    touch(el, 'touchstart', 200, 300)
    touch(el, 'touchmove', 230, 304)
    expect(drag.start).toHaveBeenCalledTimes(1)
    touch(el, 'touchend', 230, 304)
  })

  it('the drag waits for 24px and a 1.8:1 angle', () => {
    expect(trayDragStarts(20, 0)).toBe(false)
    expect(trayDragStarts(24, 0)).toBe(true)
    expect(trayDragStarts(36, 21)).toBe(false)
    expect(trayDragStarts(36, 19)).toBe(true)
    expect(trayDragStarts(-40, 0)).toBe(false)
  })

  it('the list button is 44px, and rows and pager controls show a press', () => {
    const swipeCss = css('af-league-swipe.css')
    expect(swipeCss).toMatch(/\.af-lswipe-all \{[^}]*min-height: 44px;/)
    expect(swipeCss).toMatch(/\.af-lswipe-btn:active,[^{]*\.af-lswipe-all:active \{/)
    expect(css('af-core-shell.css')).toMatch(/\.af-rail-tile:active \{/)
  })
})

describe('the filter chips stick flush to the top of the open list', () => {
  it('sticks into the list padding, so no scrolled row shows above the chips', () => {
    const shell = css('af-core-shell.css')
    const pad = shell.match(/\.af-core\.af-shell\[data-rail-open='true'\] \.af-rail-scroll \{[^}]*padding: (\d+)px;/)
    expect(pad).not.toBeNull()
    const top = shell.match(/\[data-rail-open='true'\] \.af-rail-scroll > \.af-rail-filters \{\s*top: -(\d+)px;/)
    expect(top?.[1]).toBe(pad![1])
  })
})

describe('nothing in the list reads under 12px, and names keep room on a 280px cover', () => {
  const shell = css('af-core-shell.css')

  /* A `width: 100%` img in a flex row: 261px square on the owner's first draw, over the leagues (2026-12-27). */
  it('keeps the account photo at 24px beside the name while the list is open', () => {
    const wide = shell.slice(shell.lastIndexOf('@media (min-width: 721px)', shell.indexOf(".af-rail-foot .af-rail-profile > .af-rail-tile-img")))
    expect(wide).toMatch(/:not\(\[data-rail-open='false'\]\) \.af-rail-foot \.af-rail-profile > \.af-rail-tile-img,\n[^{]*\{\s*flex: none;\s*width: 24px;\s*height: 24px;/)
  })
  it('the rail labels that were 11px are floored at 12px', () => {
    const floor = shell.match(/\/\* Nothing in the league list reads smaller than 12px[^]*?\*\/\n([^{]+)\{\s*font-size: 12px;/)
    expect(floor).not.toBeNull()
    for (const c of ['af-rail-row-plat', 'af-rail-filter-count', 'af-rail-sport-count', 'af-rail-foot-copy', 'af-rail-hint', 'af-rail-row-av', 'af-rail-row-record', 'af-rail-row-projected', 'af-rail-row-proj-label']) {
      expect(floor![1]).toContain(`.af-rail .${c}`)
    }
    // Never the row's own `.af-platform` class: a floor there shrank the 15px league letters inside it.
    expect(floor![1]).not.toContain('.af-platform')
    expect(shell).toMatch(/\.af-rail \.af-rail-sport-label,\s*\.af-core\.af-shell \.af-rail \.af-rail-toggle-text \{\s*font-size: max\(12px, 1em\);/)
    expect(shell).toMatch(/\.af-core \.af-rail-row-flag \{[^}]*font: 700 12px/)
    expect(shell).toMatch(/\.af-core \.af-rail-row-vs \{[^}]*font: 800 12px/)
    expect(css('af-league-swipe.css')).toMatch(/\.af-lswipe-count \{\s*font-size: 12px;/)
  })
  it('below 300px the letter avatars step aside for the names', () => {
    expect(shell).toMatch(/@media \(max-width: 300px\) \{\s*\.af-core\.af-shell \.af-rail \.af-rail-row-av \{\s*display: none;/)
  })
})
