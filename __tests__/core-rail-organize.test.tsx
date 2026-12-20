import { act, cleanup, createEvent, fireEvent, render, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { resetRailOddsCache } from '@/components/core-app/useRailOdds'

/*
 * Organising the /core league list (2026-10-30): favorites pinned on top, filter chips, sport
 * sections that fold, Pin and Move from a press-and-hold or right-click, unread chat on the crest,
 * and your record beside the platform.
 */

const nav = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: () => {}, prefetch: () => {}, refresh: vi.fn() },
}))

vi.mock('next/navigation', () => ({
  useRouter: () => nav.router,
  usePathname: () => '/core',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/components/core-app/comms/CommsDock', () => ({ default: () => null }))
vi.mock('@/components/core-app/SyncNowButton', () => ({ default: () => null }))
vi.mock('@/components/core-app/GeoRestrictionNotice', () => ({ GeoRestrictionNotice: () => null }))
vi.mock('@/components/core-app/AfCrest', () => ({ AfCrest: () => null }))
vi.mock('@/components/MiniPlayerImg', () => ({ default: () => null }))
vi.mock('@/components/core-app/ScopeSwitcher', () => ({ ScopeSwitcher: () => null, default: () => null }))

import AfCoreShell from '@/components/core-app/AfCoreShell'

const LEAGUES = [
  { id: 'f1', name: 'Gridiron One', platform: 'espn', mark: 'G', sport: 'NFL', isCommissioner: true },
  { id: 'f2', name: 'Gridiron Two', platform: 'espn', mark: 'G', sport: 'NFL' },
  { id: 'f3', name: 'Gridiron Three', platform: 'espn', mark: 'G', sport: 'NFL' },
  { id: 'b1', name: 'Hoops One', platform: 'espn', mark: 'H', sport: 'NBA' },
  { id: 'b2', name: 'Hoops Two', platform: 'espn', mark: 'H', sport: 'NBA' },
  { id: 'b3', name: 'Hoops Three', platform: 'espn', mark: 'H', sport: 'NBA' },
]

const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ ok: true, odds: {} }), { status: 200 }))

beforeEach(() => {
  resetRailOddsCache()
  nav.router.push.mockClear()
  nav.router.refresh.mockClear()
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
  window.localStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function open(extra: Record<string, unknown> = {}) {
  const view = render(
    <AfCoreShell
      active="home"
      leagues={LEAGUES as never}
      syncAge={{ label: 'just now', stale: false }}
      syncEligibleCount={0}
      {...extra}
    >
      <div>screen</div>
    </AfCoreShell>,
  )
  const c = view.container
  if (c.querySelector('.af-shell')?.getAttribute('data-rail-open') !== 'true') fireEvent.click(c.querySelector('.af-rail-toggle')!)
  return c
}
const scroll = (c: HTMLElement) => c.querySelector('#af-rail-scroll')!
/** The list in order: a heading as `# KEY`, a league as its id. */
const order = (c: HTMLElement) =>
  Array.from(scroll(c).children)
    .filter((el) => el.matches('.af-rail-sport, a.af-rail-tile[href*="league="]'))
    .map((el) => (el.classList.contains('af-rail-sport') ? `# ${el.getAttribute('data-section')}` : el.getAttribute('href')!.replace(/^.*league=/, '')))
const tile = (c: HTMLElement, id: string) => c.querySelector<HTMLAnchorElement>(`#af-rail-scroll a.af-rail-tile[href*="league=${id}"]`)!
const posts = () =>
  fetchMock.mock.calls
    .filter(([u, init]) => String(u).includes('league-preferences') && init?.method === 'POST')
    .map(([, init]) => JSON.parse(String(init!.body)))

describe('favorites pinned on top', () => {
  it('the account favorites lead the list under ★, out of their sport', () => {
    const c = open({ scope: { value: null, label: 'All leagues', favoriteIds: ['b2'], leagues: [] } })
    expect(order(c)).toEqual(['# favorites', 'b2', '# NFL', 'f1', 'f2', 'f3', '# NBA', 'b1', 'b3'])
  })
})

describe('Pin, Move and Hide', () => {
  it('right-click opens the sheet; Pin moves the league to the top at once and saves the favorites', async () => {
    const c = open()
    fireEvent.contextMenu(tile(c, 'f3'))
    const sheet = c.querySelector<HTMLElement>('.af-rail-menu')!
    expect(sheet.getAttribute('aria-label')).toBe('Options for Gridiron Three')
    await act(async () => {
      fireEvent.click(within(sheet).getByText('Pin to top'))
    })
    expect(order(c).slice(0, 2)).toEqual(['# favorites', 'f3'])
    expect(posts()).toEqual([{ field: 'favorites', leagueIds: ['f3'] }])
    expect(nav.router.refresh).toHaveBeenCalled()
  })

  it('Move up / down trades places within the sport and saves the whole order; the ends are disabled', async () => {
    const c = open()
    fireEvent.contextMenu(tile(c, 'b1'))
    const sheet = () => c.querySelector<HTMLElement>('.af-rail-menu')!
    expect(within(sheet()).getByText('Move up').closest('button')!.disabled).toBe(true)
    await act(async () => {
      fireEvent.click(within(sheet()).getByText('Move down'))
    })
    expect(order(c)).toEqual(['# NFL', 'f1', 'f2', 'f3', '# NBA', 'b2', 'b1', 'b3'])
    expect(posts()).toEqual([{ field: 'order', leagueIds: ['f1', 'f2', 'f3', 'b2', 'b1', 'b3'] }])
  })

  it('Hide takes the league off the list at once and adds it to the saved hidden list, not over it', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      String(url).includes('league-preferences') && !init?.method
        ? new Response(JSON.stringify({ favorites: null, hidden: ['elsewhere'], order: [] }), { status: 200 })
        : new Response(JSON.stringify({ ok: true, odds: {} }), { status: 200 }),
    )
    const c = open()
    fireEvent.contextMenu(tile(c, 'b2'))
    await act(async () => {
      fireEvent.click(within(c.querySelector<HTMLElement>('.af-rail-menu')!).getByText('Hide from this list'))
    })
    expect(order(c)).toEqual(['# NFL', 'f1', 'f2', 'f3', '# NBA', 'b1', 'b3'])
    expect(c.querySelector('.af-rail-menu')).toBeNull()
    expect(c.querySelector('[data-testid="rail-hidden-leagues-link"]')?.textContent).toContain('1')
    expect(posts()).toEqual([{ field: 'hidden', leagueIds: ['elsewhere', 'b2'] }])
    expect(nav.router.refresh).toHaveBeenCalled()
  })

  it('a mouse drags a league within its sport: the order is saved and the drop does not open it', async () => {
    const c = open()
    Array.from(scroll(c).querySelectorAll<HTMLElement>('[data-rail-id]')).forEach((el, i) => {
      el.getBoundingClientRect = () => ({ top: i * 50, height: 40, bottom: i * 50 + 40, left: 0, right: 200, width: 200, x: 0, y: i * 50, toJSON: () => ({}) })
    })
    // NFL rows sit at 0, 50, 100: drag f1 below f3.
    fireEvent.pointerDown(tile(c, 'f1'), { button: 0, pointerType: 'mouse', clientX: 10, clientY: 20 })
    fireEvent.pointerMove(window, { pointerType: 'mouse', clientX: 10, clientY: 140 })
    expect(tile(c, 'f3').getAttribute('data-drop')).toBe('after')
    await act(async () => {
      fireEvent.pointerUp(window, { pointerType: 'mouse', clientX: 10, clientY: 140 })
    })
    expect(order(c)).toEqual(['# NFL', 'f2', 'f3', 'f1', '# NBA', 'b1', 'b2', 'b3'])
    expect(posts()).toEqual([{ field: 'order', leagueIds: ['f2', 'f3', 'f1', 'b1', 'b2', 'b3'] }])
    const click = createEvent.click(tile(c, 'f1'))
    fireEvent(tile(c, 'f1'), click)
    expect(click.defaultPrevented).toBe(true)
    expect(nav.router.push).not.toHaveBeenCalled()
  })

  it('a small wobble is a click, not a drag', () => {
    const c = open()
    fireEvent.pointerDown(tile(c, 'f1'), { button: 0, pointerType: 'mouse', clientX: 10, clientY: 20 })
    fireEvent.pointerMove(window, { pointerType: 'mouse', clientX: 12, clientY: 22 })
    fireEvent.pointerUp(window, { pointerType: 'mouse', clientX: 12, clientY: 22 })
    expect(posts()).toEqual([])
    const click = createEvent.click(tile(c, 'f1'))
    fireEvent(tile(c, 'f1'), click)
    expect(click.defaultPrevented).toBe(false)
    expect(tile(c, 'f1').getAttribute('data-dragging')).toBeNull()
  })

  it('a press and hold opens the sheet and the lift does not open the league', () => {
    vi.useFakeTimers()
    const c = open()
    const row = tile(c, 'f2')
    fireEvent.touchStart(row, { touches: [{ clientX: 10, clientY: 10 }] })
    act(() => {
      vi.advanceTimersByTime(600)
    })
    expect(c.querySelector('.af-rail-menu')).not.toBeNull()
    const click = fireEvent.click(row)
    expect(click).toBe(false) // default prevented
    expect(nav.router.push).not.toHaveBeenCalled()
  })

  it('a touch that moves (a scroll) never opens the sheet', () => {
    vi.useFakeTimers()
    const c = open()
    const row = tile(c, 'f2')
    fireEvent.touchStart(row, { touches: [{ clientX: 10, clientY: 10 }] })
    fireEvent.touchMove(row, { touches: [{ clientX: 10, clientY: 60 }] })
    act(() => {
      vi.advanceTimersByTime(600)
    })
    expect(c.querySelector('.af-rail-menu')).toBeNull()
  })
})

describe('filter chips', () => {
  it('counts group members once under All and shows only leagues I run individually under Commissioner', async () => {
    const members = LEAGUES.slice(0, 2).map(l => ({ ...l, href: '/core?league=' + l.id }))
    const hub = { id: 'connected', name: 'Connected', members }
    const leagues = [
      ...LEAGUES.map((l, i) => i < 2 ? { ...l, hub } : l),
      { ...LEAGUES[0], id: 'other' },
      { ...LEAGUES[0], id: 'hidden' },
    ]
    const c = open({ leagues, hiddenLeagueIds: ['hidden'] })
    await act(async () => {})
    const count = (filter: string) => c.querySelector(`[data-filter="${filter}"] .af-rail-filter-count`)?.textContent
    expect(c.querySelectorAll('.af-connected-rail-group')).toHaveLength(1)
    expect(count('all')).toBe('7')
    expect(count('commissioner')).toBe('2')
    await act(async () => { fireEvent.click(c.querySelector('.af-rail-filter[data-filter="commissioner"]')!) })
    expect(c.querySelector('.af-connected-rail-group')).toBeNull()
    expect(tile(c, 'f1')).toBeTruthy()
    expect(tile(c, 'f2')).toBeNull()
    expect(tile(c, 'other')).toBeTruthy()
    expect(count('all')).toBe('7')
    await act(async () => { fireEvent.click(c.querySelector('.af-rail-filter[data-filter="all"]')!) })
    expect(c.querySelectorAll('.af-connected-rail-group')).toHaveLength(1)
    expect(tile(c, 'f1')).toBeNull()
  })

  it('checks each visible ID independently even when the first member is a manager and the list is short', async () => {
    const rows = ['manager', 'managed', 'hidden', 'archived', 'conflict'].map((id, i) => ({
      ...LEAGUES[0], id, name: id, isCommissioner: i !== 0, href: '/core?league=' + id,
    }))
    const hub = { id: 'mixed', name: 'Mixed roles', members: rows }
    const leagues = [...rows, rows[1], { ...rows[4], isCommissioner: false }].map(l => ({ ...l, hub }))
    const c = open({ leagues, hiddenLeagueIds: ['hidden'], archivedLeagueIds: ['archived'] })
    await act(async () => {})
    const chip = c.querySelector('.af-rail-filter[data-filter="commissioner"]')!
    expect(chip?.querySelector('.af-rail-filter-count')?.textContent).toBe('1')
    await act(async () => { fireEvent.click(chip) })
    expect(order(c)).toEqual(['managed'])
    expect(c.querySelector('.af-connected-rail-group')).toBeNull()
  })

  it('does not offer Commissioner for a connected group with false or missing roles', async () => {
    const members = LEAGUES.map((l, i) => ({ ...l, href: '/core?league=' + l.id, isCommissioner: i ? false : undefined }))
    const hub = { id: 'manager-only', name: 'Manager only', members }
    const c = open({ leagues: [...members.map(l => ({ ...l, hub })), ...members.map(l => ({ ...l, id: l.id + '-solo' }))] })
    await act(async () => {})
    expect(c.querySelector('.af-rail-filter[data-filter="all"]')).toBeTruthy()
    expect(c.querySelector('.af-rail-filter[data-filter="commissioner"]')).toBeNull()
  })

  it.each(['champion', 'eliminated'])('restores Commissioner and filters individual members by favorite, sport and %s', async playoffs => {
    const viewerId = 'rail-' + playoffs
    const current = { rail: 'commissioner', favorites: true, sport: 'NFL', playoffs }
    localStorage.setItem('af-league-view:' + viewerId, JSON.stringify({ current }))
    const members = LEAGUES.map(l => ({ ...l, href: '/core?league=' + l.id, isCommissioner: l.id !== 'b3' }))
    const hub = { id: 'connected', name: 'Connected', members }
    const c = open({
      viewerId, leagues: members.map(l => ({ ...l, hub })),
      scope: { value: null, label: 'All leagues', favoriteIds: ['f1', 'f2', 'b1', 'b2', 'b3'], leagues: members },
      playoffBrackets: { f1: 'champion', f2: 'eliminated', f3: 'champion', b1: 'champion', b2: 'eliminated', b3: 'champion' },
    })
    await act(async () => {})
    expect(c.querySelector('[data-filter="commissioner"]')).toHaveAttribute('aria-pressed', 'true')
    expect(c.querySelector('[data-filter="commissioner"] .af-rail-filter-count')).toHaveTextContent('5')
    expect(order(c)).toEqual(['# favorites', playoffs === 'champion' ? 'f1' : 'f2'])
    expect(c.querySelector('.af-connected-rail-group')).toBeNull()
  })

  it('appear from six leagues, show only filters with something in them, and narrow the list', () => {
    const c = open({ urgencyBadges: { lineupLeagueIds: ['b3'], offerLeagueIds: [] } })
    const chips = Array.from(c.querySelectorAll('.af-rail-filter')).map((b) => b.getAttribute('data-filter'))
    // No "Needs action" chip since 2026-12-03: the "Needs you" block at the top already gathers them.
    expect(chips).toEqual(['all', 'commissioner'])
    expect(order(c).slice(0, 2)).toEqual(['# needs', 'b3'])
    fireEvent.click(c.querySelector('.af-rail-filter[data-filter="commissioner"]')!)
    expect(order(c)).toEqual(['# NFL', 'f1'])
  })

  it('no chips under six leagues', () => {
    const view = render(
      <AfCoreShell active="home" leagues={LEAGUES.slice(0, 5) as never} syncAge={{ label: 'just now', stale: false }} syncEligibleCount={0}>
        <div>screen</div>
      </AfCoreShell>,
    )
    const c = view.container
    if (c.querySelector('.af-shell')?.getAttribute('data-rail-open') !== 'true') fireEvent.click(c.querySelector('.af-rail-toggle')!)
    expect(c.querySelector('.af-rail-filters')).toBeNull()
  })
})

describe('folding a sport', () => {
  it('tapping its heading hides its leagues, remembers it on this device, and tapping again brings them back', () => {
    const c = open()
    const nba = () => c.querySelector<HTMLButtonElement>('.af-rail-sport[data-section="NBA"]')!
    fireEvent.click(nba())
    expect(order(c)).toEqual(['# NFL', 'f1', 'f2', 'f3', '# NBA'])
    expect(nba().getAttribute('aria-expanded')).toBe('false')
    expect(JSON.parse(window.localStorage.getItem('af-rail-folded-sports')!)).toEqual(['NBA'])
    fireEvent.click(nba())
    expect(order(c)).toContain('b1')
  })
})

describe('unread chat and your record', () => {
  it('draws the unread count on the crest and the record beside the platform', () => {
    const c = open({
      railUnread: { f1: 3, f2: 0, b1: 140 },
      railRecords: { f1: { wins: 6, losses: 3, ties: 0, rank: 2, teams: 12 }, b1: { wins: 4, losses: 4, ties: 1, rank: null, teams: 10 } },
    })
    expect(tile(c, 'f1').querySelector('.af-rail-unread')?.textContent).toBe('3')
    expect(tile(c, 'f2').querySelector('.af-rail-unread')).toBeNull()
    expect(tile(c, 'b1').querySelector('.af-rail-unread')?.textContent).toBe('99+')
    expect(tile(c, 'f1').getAttribute('aria-label')).toContain('3 unread chat messages')
    expect(tile(c, 'f1').querySelector('.af-rail-row-record')?.textContent).toBe('6-3 · 2nd')
    expect(tile(c, 'b1').querySelector('.af-rail-row-record')?.textContent).toBe('4-4-1')
    expect(tile(c, 'f2').querySelector('.af-rail-row-record')).toBeNull()
  })
})
