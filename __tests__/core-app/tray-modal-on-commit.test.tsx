import { act, fireEvent, render } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * League-list audit item 3 (2026-12-04): the phone league list turned MODAL when a drag started, not
 * when it committed.
 *
 * A right swipe opens the tray at the start of the drag so the real list is under the finger. Most of
 * those drags are let go short and slide back. Before this fix every one of them still inerted the page,
 * locked scrolling, pulled focus onto the tray's ✕ and back out, and had the list button report
 * `aria-expanded="true"` for a list the reader never chose.
 *
 * Two levels: the hook, rendered with REAL open state and a log of every render (so "never modal for a
 * single render" is checkable, not just "not modal at the end"), and the whole shell on a phone, where
 * the modal containment is the shared `useOverlayContainment` (scroll lock + focus).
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
import { useTrayDrag, TRAY_SETTLE_MS, type TrayDragState } from '@/components/core-app/useTrayDrag'

/* jsdom has no Touch constructor; a plain event carrying `touches` is what the listeners read. */
function touch(target: Element, type: string, x: number, y = 300) {
  const e = new Event(type, { bubbles: true }) as Event & { touches: unknown; changedTouches: unknown }
  const point = [{ clientX: x, clientY: y }]
  Object.defineProperty(e, 'touches', { value: type === 'touchend' ? [] : point })
  Object.defineProperty(e, 'changedTouches', { value: point })
  act(() => {
    target.dispatchEvent(e)
  })
}

function setPhoneViewport() {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: !query.includes('min-width: 721px') && !query.includes('prefers-reduced-motion'),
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

/* jsdom lays nothing out, so every node would look unfocusable to the containment hook (see
 * core-more-menu-overlay-containment.test.tsx for the full reason). Scoped to this file. */
const realGetClientRects = Element.prototype.getClientRects
beforeEach(() => {
  setPhoneViewport()
  Element.prototype.getClientRects = function getClientRects() {
    return [{ width: 10, height: 10 }] as unknown as DOMRectList
  }
  window.localStorage.clear()
  window.sessionStorage.clear()
  document.body.style.overflow = ''
})
afterEach(() => {
  Element.prototype.getClientRects = realGetClientRects
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.style.overflow = ''
})

describe('useTrayDrag — open is not modal until the drag commits', () => {
  let api: TrayDragState
  /** Every render's view of the two states the shell combines. */
  let log: Array<{ open: boolean; opening: boolean }>
  function Probe({ closeSignal = 0 }: { closeSignal?: number }) {
    const ref = useRef<HTMLElement>(null)
    const [open, setOpen] = useState(false)
    const seen = useRef(closeSignal)
    if (seen.current !== closeSignal) {
      seen.current = closeSignal
      setOpen(false) // something else closes the tray (navigation, resize to desktop)
    }
    api = useTrayDrag(ref, open, setOpen, open)
    log.push({ open, opening: api.opening })
    return <nav ref={ref} data-testid="tray" />
  }
  const modalRenders = () => log.filter((r) => r.open && !r.opening).length
  beforeEach(() => {
    log = []
    vi.useFakeTimers()
  })

  it('a drag let go short is never modal, not even for one render', () => {
    render(<Probe />)
    act(() => api.start())
    act(() => api.move(50))
    expect(log.at(-1)).toEqual({ open: true, opening: true })
    act(() => api.end(false))
    expect(log.at(-1)).toEqual({ open: true, opening: true }) // still sliding out
    act(() => vi.advanceTimersByTime(TRAY_SETTLE_MS))
    expect(log.at(-1)).toEqual({ open: false, opening: false })
    expect(modalRenders()).toBe(0)
  })

  it('a flick let go before React even opened the tray is never modal either', () => {
    render(<Probe />)
    act(() => {
      api.start()
      api.move(30)
      api.end(false)
    })
    act(() => vi.advanceTimersByTime(TRAY_SETTLE_MS))
    expect(log.at(-1)).toEqual({ open: false, opening: false })
    expect(modalRenders()).toBe(0)
  })

  it('a drag that commits becomes modal on release, and not before', () => {
    render(<Probe />)
    act(() => api.start())
    act(() => api.move(400))
    expect(modalRenders()).toBe(0)
    act(() => api.end(true))
    expect(log.at(-1)).toEqual({ open: true, opening: false })
  })

  it('closed from elsewhere mid-drag: the next open from a button is modal at once', () => {
    const { rerender } = render(<Probe closeSignal={0} />)
    act(() => api.start())
    rerender(<Probe closeSignal={1} />)
    expect(log.at(-1)).toEqual({ open: false, opening: false })
  })
})

const LEAGUES = [
  { id: 'l1', name: 'Dynasty Warriors', platform: 'sleeper', mark: 'DW' },
  { id: 'l2', name: 'Pirate League', platform: 'sleeper', mark: 'PL' },
]
function shell() {
  return (
    <AfCoreShell
      active="home"
      selectedLeagueId="l1"
      leagues={LEAGUES as never}
      syncAge={{ label: 'just now', stale: false }}
      syncEligibleCount={0}
    >
      <div data-testid="screen">screen</div>
    </AfCoreShell>
  )
}
const railOpen = (c: HTMLElement) => c.querySelector('.af-shell')?.getAttribute('data-rail-open') === 'true'
const listButton = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="lswipe-all-leagues"]')

describe('the phone shell — the league list is modal only once it is chosen', () => {
  let focused: Element[]
  const onFocus = (e: FocusEvent) => focused.push(e.target as Element)
  beforeEach(() => {
    focused = []
    document.addEventListener('focusin', onFocus)
  })
  afterEach(() => document.removeEventListener('focusin', onFocus))
  const toggleFocused = () => focused.some((el) => el.classList?.contains('af-rail-toggle'))

  it('a drag let go short shows the list under the finger but never locks the page or moves focus', async () => {
    const { container, getByTestId } = render(shell())
    const screen = getByTestId('screen')
    expect(listButton(container)?.getAttribute('aria-expanded')).toBe('false')

    touch(screen, 'touchstart', 100)
    touch(screen, 'touchmove', 150)
    // The real list is under the finger...
    expect(railOpen(container)).toBe(true)
    // ...but nothing modal has happened.
    expect(document.body.style.overflow).toBe('')
    expect(toggleFocused()).toBe(false)
    expect(listButton(container)?.getAttribute('aria-expanded')).toBe('false')

    touch(screen, 'touchend', 150)
    await act(async () => {
      await new Promise((r) => setTimeout(r, TRAY_SETTLE_MS + 50))
    })
    expect(railOpen(container)).toBe(false)
    expect(document.body.style.overflow).toBe('')
    expect(toggleFocused()).toBe(false)
  })

  it('a drag that commits becomes modal when it is let go: page locked, focus on ✕, list expanded', () => {
    const { container, getByTestId } = render(shell())
    const screen = getByTestId('screen')
    touch(screen, 'touchstart', 100)
    touch(screen, 'touchmove', 300)
    touch(screen, 'touchmove', 500)
    expect(document.body.style.overflow).toBe('')
    touch(screen, 'touchend', 500)
    expect(railOpen(container)).toBe(true)
    expect(document.body.style.overflow).toBe('hidden')
    expect(document.activeElement?.classList.contains('af-rail-toggle')).toBe(true)
    expect(listButton(container)?.getAttribute('aria-expanded')).toBe('true')
  })

  it('opening from the list button is modal at once, as before', () => {
    const { container } = render(shell())
    fireEvent.click(listButton(container)!)
    expect(railOpen(container)).toBe(true)
    expect(document.body.style.overflow).toBe('hidden')
  })
})
