import { act, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The league rail is EXPANDED BY DEFAULT on desktop — 2026-09-07 handoff.
 *
 * 🛑 WHY THIS IS A TRI-STATE AND NOT A FLIPPED BOOLEAN. `data-rail-open` drives
 * TWO presentations from one flag: the desktop column AND the mobile
 * full-screen tray. Defaulting it to `true` — the obvious implementation —
 * opens the tray over every page on every phone load. Measured in a 375px
 * frame: `.af-rail` becomes `position: fixed`, `x: 0`, full viewport.
 *
 * So `absent` has to mean two different things at once, which is precisely what
 * a boolean cannot express:
 *
 *   absent    no preference    desktop EXPANDED (via CSS), mobile tray CLOSED
 *   'false'   chose collapsed  desktop 68px crests
 *   'true'    chose expanded   desktop expanded, mobile tray OPEN
 *
 * ⚠ THESE ASSERT THE ATTRIBUTE, NOT THE LAYOUT, AND THAT IS THE LIMIT OF THIS
 * FILE. jsdom does not lay out grid, so no test here can tell you the rail is
 * 300px wide or that the page is not 232px. The widths were measured in a real
 * engine and recorded in the commit; what these pin is the STATE MACHINE that
 * selects them — which is the half that a refactor silently breaks.
 */

/*
 * 🛑 ONE ROUTER OBJECT, NOT ONE PER CALL. The shell's rail-clock effect depends
 * on `router` and sets state synchronously; a fresh object per render loops
 * forever inside act() and the suite hangs silently. See core-admin-nav.test.tsx.
 */
const nav = vi.hoisted(() => ({
  router: { push: () => {}, replace: () => {}, prefetch: () => {}, refresh: () => {} },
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

import AfCoreShell from '@/components/core-app/AfCoreShell'

const LEAGUES = [
  { id: 'l1', name: 'Dynasty Warriors', platform: 'sleeper', mark: 'DW' },
  { id: 'l2', name: 'Pirate League', platform: 'sleeper', mark: 'PL' },
]

/* The bar's More button, and More → Leagues, which is how a phone opens the tray (2026-11-07). */
const moreButton = (c: HTMLElement) =>
  Array.from(c.querySelectorAll<HTMLButtonElement>('.af-tabbar-item')).find((b) => b.textContent?.includes('More'))!
async function openTrayFromMore(c: HTMLElement) {
  fireEvent.click(moreButton(c))
  fireEvent.click(c.querySelector<HTMLButtonElement>('[data-testid="af-more-leagues"]')!)
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
}

function shell() {
  return (
    <AfCoreShell
      active="home"
      leagues={LEAGUES as never}
      syncAge={{ label: 'just now', stale: false }}
      syncEligibleCount={0}
    >
      <div>screen</div>
    </AfCoreShell>
  )
}

/**
 * ⚠ jsdom SHIPS NO `matchMedia`, so without this the component's own try/catch
 * swallows a TypeError and every test silently exercises the "no matchMedia"
 * branch — including the ones meant to prove the desktop branch works. Defining
 * it explicitly is what makes the desktop and mobile cases distinguishable
 * rather than both quietly taking the same path.
 */
function setViewport(isDesktop: boolean, isTablet = false) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query.includes('min-width: 721px')
        ? isDesktop
        : query.includes('max-width: 1280px')
          ? isTablet
          : !isDesktop,
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      onchange: null,
      dispatchEvent: () => false,
    }),
  })
}

const railFlag = (c: HTMLElement) =>
  c.querySelector('.af-shell')?.getAttribute('data-rail-open') ?? null

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
})

describe('the desktop rail opens without being asked', () => {
  it('reconciles to open on desktop when nothing is stored', () => {
    setViewport(true)
    const { container } = render(shell())
    expect(railFlag(container)).toBe('true')
  })

  /*
   * 🛑 THE ONE THAT MATTERS. A phone with no stored preference must render NO
   * flag — the tray is `position: fixed; inset: 0`, so 'true' here is a
   * full-screen league list covering the page the reader asked for.
   */
  it('leaves the flag absent on mobile, so the tray stays shut', () => {
    setViewport(false)
    const { container } = render(shell())
    expect(railFlag(container)).toBeNull()
  })

  /* No floating pill (2026-10-29) and no bar tab (2026-11-07): More → Leagues opens the tray. */
  it('opens the phone tray from More → Leagues, closing More on the way', async () => {
    setViewport(false)
    const { container } = render(shell())
    expect(container.querySelector('.af-rail-handle')).toBeNull()
    expect(container.querySelector('[data-testid="af-tabbar-leagues"]')).toBeNull()
    await openTrayFromMore(container)
    expect(container.querySelector('#af-mobile-more')).toBeNull()
    expect(railFlag(container)).toBe('true')
  })

  /* The open tray's header row is its close control at the top: a ✕ that says so, and that closes it. */
  it('turns the tray header into a close control on mobile, and only while open', async () => {
    setViewport(false)
    const { container } = render(shell())
    const toggle = container.querySelector<HTMLButtonElement>('.af-rail-toggle')!
    expect(toggle.getAttribute('aria-label')).toBeNull()
    await openTrayFromMore(container)
    expect(toggle.getAttribute('aria-label')).toBe('Close leagues')
    expect(toggle.querySelector('.af-rail-toggle-icon')?.textContent).toBe('✕')
    fireEvent.click(toggle)
    expect(railFlag(container)).toBe('false')
  })

  it('keeps the desktop collapse arrow above 720px', () => {
    setViewport(true)
    const { container } = render(shell())
    const toggle = container.querySelector<HTMLButtonElement>('.af-rail-toggle')!
    expect(toggle.getAttribute('aria-label')).toBeNull()
    expect(toggle.querySelector('.af-rail-toggle-icon')?.textContent).toBe('«')
  })

  it('contains phone tray focus, closes with Escape, and restores the page', async () => {
    setViewport(false)
    // jsdom has no layout; treat these rendered controls as visible here.
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
    const { container } = render(shell())
    // The tray opens from inside More, which closes first; focus comes back to the bar's More button.
    const opener = moreButton(container)
    const close = container.querySelector<HTMLButtonElement>('.af-rail-toggle')!
    const rail = container.querySelector<HTMLElement>('#af-rail')!
    const home = container.querySelector<HTMLAnchorElement>('.af-rail-logo')!
    const content = container.querySelector<HTMLElement>('#af-content')!
    const previousOverflow = document.body.style.overflow
    opener.focus()
    await openTrayFromMore(container)
    // With the pill gone the tray's own ✕ header row is where focus starts — it is the way out.
    expect(document.activeElement).toBe(close)
    expect(document.body.style.overflow).toBe('hidden')
    expect(content.closest('.af-main')?.inert ?? content.inert).toBe(true)
    // Shift+Tab from the tray's first control wraps inside the tray, never out to the inert bar.
    home.focus()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(rail.contains(document.activeElement)).toBe(true)
    expect(document.activeElement).not.toBe(home)
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(home)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(railFlag(container)).not.toBe('true')
    expect(document.activeElement).toBe(opener)
    expect(document.body.style.overflow).toBe(previousOverflow)
    expect(content.closest('.af-main')?.inert ?? content.inert).not.toBe(true)
  })

  it('closes the phone tray for its home and utility links too', async () => {
    setViewport(false)
    const { container } = render(shell())
    for (const selector of ['.af-rail-logo', '.af-rail-add', '.af-rail-profile']) {
      await openTrayFromMore(container)
      expect(railFlag(container)).toBe('true')
      fireEvent.click(container.querySelector(selector)!)
      expect(railFlag(container)).not.toBe('true')
      expect(document.body.style.overflow).not.toBe('hidden')
    }
  })

  /*
   * ⚠ 'false' AND absent MUST NOT COLLAPSE INTO ONE VALUE. Emitting `undefined`
   * for a reader who collapsed the rail would re-expand it on their next page
   * load, because absent is what the CSS reads as "expanded" on desktop.
   */
  it('emits a literal false for someone who collapsed it, never an absent flag', () => {
    setViewport(true)
    window.localStorage.setItem('af-rail-open', '0')
    const { container } = render(shell())
    expect(railFlag(container)).toBe('false')
  })

  it('still honours a stored open preference', () => {
    setViewport(true)
    window.localStorage.setItem('af-rail-open', '1')
    const { container } = render(shell())
    expect(railFlag(container)).toBe('true')
  })

  /*
   * 721–1280px with nothing stored: an expanded rail pushes the nav column out on a
   * tablet, so the default there is collapsed — and it must not be saved, or a tablet
   * visit would become the reader's desktop choice.
   */
  it('starts collapsed on a tablet-width desktop layout when nothing is stored', () => {
    setViewport(true, true)
    const { container } = render(shell())
    expect(railFlag(container)).toBe('false')
    expect(window.localStorage.getItem('af-rail-open')).toBeNull()
  })

  it('lets a stored open preference win on a tablet-width layout', () => {
    setViewport(true, true)
    window.localStorage.setItem('af-rail-open', '1')
    const { container } = render(shell())
    expect(railFlag(container)).toBe('true')
  })

  it('keeps the phone tray shut even with an expanded desktop preference', () => {
    setViewport(false)
    window.localStorage.setItem('af-rail-open', '1')
    const { container } = render(shell())
    expect(railFlag(container)).toBeNull()
  })

  it('does not save a temporary phone tray as the desktop preference', async () => {
    setViewport(false)
    window.localStorage.setItem('af-rail-open', '0')
    const { container } = render(shell())
    await openTrayFromMore(container)
    expect(railFlag(container)).toBe('true')
    expect(window.localStorage.getItem('af-rail-open')).toBe('0')
  })

  /*
   * ⚠ THE TOGGLE MUST NOT ANNOUNCE THE OPPOSITE OF WHAT IS PAINTED. The rail is
   * expanded on a default desktop load, so `aria-expanded` has to say so — this
   * is the reason the effect adopts 'open' instead of leaving the flag null and
   * letting CSS do it alone.
   */
  it('does not tell a screen reader the rail is closed while it is open', () => {
    setViewport(true)
    const { container } = render(shell())
    const toggle = container.querySelector('.af-rail-toggle')
    expect(railFlag(container)).toBe('true')
    expect(toggle?.getAttribute('aria-expanded')).toBe('true')
  })

  /*
   * Storage that THROWS is a real state — a private window, or a browser set to
   * block site data — and it must not take the shell down or strand the rail.
   */
  it('survives localStorage throwing', () => {
    setViewport(true)
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    const { container } = render(shell())
    expect(railFlag(container)).toBe('true')
    spy.mockRestore()
  })
})

it('keeps a narrow Home compact across a resize without overwriting the desktop choice', () => {
  setViewport(true, true)
  const original = window.matchMedia
  let narrow = true
  const changes = new Set<() => void>()
  const compact = Object.create(original('(max-width: 900px)'), {
    matches: { get: () => narrow },
    addEventListener: { value: (_event: string, listener: () => void) => changes.add(listener) },
    removeEventListener: { value: (_event: string, listener: () => void) => changes.delete(listener) },
  })
  window.matchMedia = query => query === compact.media ? compact : original(query)
  localStorage.setItem('af-rail-open', '1')
  const { container, unmount } = render(shell())
  const toggle = container.querySelector<HTMLButtonElement>('.af-rail-toggle')!
  expect(railFlag(container)).toBe('false')
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  fireEvent.click(toggle)
  expect(railFlag(container)).toBe('false')
  expect(localStorage.getItem('af-rail-open')).toBe('1')
  act(() => { narrow = false; changes.forEach(fn => fn()) })
  expect(railFlag(container)).toBe('true')
  act(() => { narrow = true; changes.forEach(fn => fn()) })
  expect(railFlag(container)).toBe('false')
  unmount()
  expect(changes.size).toBe(0)
  window.matchMedia = original
})
