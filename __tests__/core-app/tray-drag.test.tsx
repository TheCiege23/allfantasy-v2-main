import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { useRef } from 'react'

const nav = vi.hoisted(() => ({ push: vi.fn(), prefetch: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, prefetch: nav.prefetch }),
  usePathname: () => '/core/my-team',
}))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => ({ language: 'en' }) }))

import { traySwipeCommits, TRAY_COMMIT_FRACTION } from '@/lib/core-app/leagueSwipe'
import { LeagueSwipe } from '@/components/core-app/LeagueSwipe'
import { useTrayDrag, TRAY_SETTLE_MS, type TrayDrag } from '@/components/core-app/useTrayDrag'

/*
 * The phone league list follows the finger (owner, 2026-12-03): a right swipe drags it in, a left swipe on
 * the open list drags it out, and letting go either finishes the move or slides it back.
 */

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
function drag(el: Element, xs: number[]) {
  touch(el, 'touchstart', xs[0]!)
  for (const x of xs.slice(1)) touch(el, 'touchmove', x)
  touch(el, 'touchend', xs[xs.length - 1]!)
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('tray swipe — when letting go finishes the move', () => {
  it('past a third of the screen, or a quick flick, finishes; anything else slides back', () => {
    const w = 400
    expect(TRAY_COMMIT_FRACTION).toBe(0.35)
    expect(traySwipeCommits({ dx: 150, dy: 0, ms: 2000 }, w, 'open')).toBe(true) // slow but far
    expect(traySwipeCommits({ dx: 100, dy: 0, ms: 2000 }, w, 'open')).toBe(false) // slow and short
    expect(traySwipeCommits({ dx: 100, dy: 0, ms: 200 }, w, 'open')).toBe(true) // a flick
    expect(traySwipeCommits({ dx: -150, dy: 0, ms: 2000 }, w, 'open')).toBe(false) // wrong way
    expect(traySwipeCommits({ dx: -150, dy: 0, ms: 2000 }, w, 'close')).toBe(true)
    expect(traySwipeCommits({ dx: -100, dy: 0, ms: 200 }, w, 'close')).toBe(true)
    expect(traySwipeCommits({ dx: 150, dy: 0, ms: 200 }, w, 'close')).toBe(false)
  })
})

describe('LeagueSwipe — a right swipe drags the list in under the finger', () => {
  const LEAGUES = [
    { id: 'A', name: 'Alpha League' },
    { id: 'B', name: 'Bravo League' },
    { id: 'C', name: 'Charlie League' },
  ]
  let listDrag: { start: ReturnType<typeof vi.fn>; move: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> }
  let open: ReturnType<typeof vi.fn>
  beforeEach(() => {
    nav.push.mockClear()
    listDrag = { start: vi.fn(), move: vi.fn(), end: vi.fn() }
    open = vi.fn()
  })
  function mount() {
    document.body.innerHTML = ''
    const main = document.createElement('main')
    main.id = 'af-content'
    const content = document.createElement('div')
    main.appendChild(content)
    const slot = document.createElement('div')
    main.appendChild(slot)
    document.body.appendChild(main)
    render(<LeagueSwipe leagues={LEAGUES} selectedLeagueId="B" onOpenList={open} listDrag={listDrag as unknown as TrayDrag} />, { container: slot })
    return content
  }

  it('starts the list at the first sideways move, follows every move, and finishes on a flick', () => {
    const el = mount()
    drag(el, [100, 190, 280])
    expect(listDrag.start).toHaveBeenCalledTimes(1)
    expect(listDrag.move.mock.calls.map((c) => c[0])).toEqual([90, 180])
    expect(listDrag.end).toHaveBeenCalledWith(true)
    // The list itself is the feedback: no "All leagues" peek pill, and no jump to another league.
    expect(document.querySelector('.af-lswipe-peek')).toBeNull()
    expect(open).not.toHaveBeenCalled()
    expect(nav.push).not.toHaveBeenCalled()
  })

  it('a short drag slides the list back', () => {
    const el = mount()
    drag(el, [100, 120, 140])
    expect(listDrag.start).toHaveBeenCalledTimes(1)
    expect(listDrag.end).toHaveBeenCalledWith(false)
  })

  it('once the list is out, dragging back past where the finger started never turns into "next league"', () => {
    const el = mount()
    drag(el, [200, 260, 120, 60])
    expect(listDrag.move.mock.calls.map((c) => c[0])).toEqual([60, -80, -140])
    expect(listDrag.end).toHaveBeenCalledWith(false)
    expect(nav.push).not.toHaveBeenCalled()
  })

  it('a left swipe still steps to the next league, and never touches the list', () => {
    const el = mount()
    drag(el, [300, 210, 120])
    expect(listDrag.start).not.toHaveBeenCalled()
    expect(nav.push).toHaveBeenCalledWith('/core/my-team?league=C')
  })

  it('a cancelled touch slides the list back', () => {
    const el = mount()
    touch(el, 'touchstart', 100)
    touch(el, 'touchmove', 200)
    touch(el, 'touchcancel', 200)
    expect(listDrag.end).toHaveBeenCalledWith(false)
  })
})

describe('useTrayDrag — the list under the finger', () => {
  let api: TrayDrag
  const setOpen = vi.fn()
  function Probe({ open, closeSwipe }: { open: boolean; closeSwipe: boolean }) {
    const ref = useRef<HTMLElement>(null)
    api = useTrayDrag(ref, open, setOpen, closeSwipe)
    return <nav ref={ref} data-testid="tray" />
  }
  beforeEach(() => {
    setOpen.mockClear()
    vi.useFakeTimers()
  })
  const W = () => window.innerWidth // jsdom lays nothing out, so the hook falls back to the viewport

  it('opening: the list rides the finger, then the stylesheet finishes the slide', () => {
    const { getByTestId } = render(<Probe open={false} closeSwipe={false} />)
    const tray = getByTestId('tray')
    act(() => api.start())
    expect(setOpen).toHaveBeenCalledWith(true)
    expect(tray.style.transition).toBe('none')
    expect(tray.style.transform).toBe(`translateX(${-W()}px)`)
    act(() => api.move(300))
    expect(tray.style.transform).toBe(`translateX(${300 - W()}px)`)
    // Never past fully open, however far the finger goes.
    act(() => api.move(W() + 200))
    expect(tray.style.transform).toBe('translateX(0px)')
    act(() => api.end(true))
    expect(tray.style.transform).toBe('')
    expect(tray.style.transition).toBe('')
    expect(tray.getAttribute('data-dragging')).toBeNull()
  })

  it('a let-go short of the line slides it off screen, closes after the slide, then clears', () => {
    const { getByTestId, rerender } = render(<Probe open={false} closeSwipe={false} />)
    const tray = getByTestId('tray')
    act(() => api.start())
    rerender(<Probe open closeSwipe={false} />)
    act(() => api.move(60))
    setOpen.mockClear()
    act(() => api.end(false))
    expect(tray.style.transform).toBe('translateX(-100%)')
    expect(setOpen).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(TRAY_SETTLE_MS))
    expect(setOpen).toHaveBeenCalledWith(false)
    // Still off screen until the closed state is committed — no flash back on screen.
    expect(tray.style.transform).toBe('translateX(-100%)')
    rerender(<Probe open={false} closeSwipe={false} />)
    expect(tray.style.transform).toBe('')
  })

  it('a flick let go before React has even opened the tray still slides out, with no flash open', () => {
    const { getByTestId, rerender } = render(<Probe open={false} closeSwipe={false} />)
    const tray = getByTestId('tray')
    act(() => {
      api.start()
      api.move(30)
      api.end(false)
    })
    // The open state from start() commits now, while the slide-out is still running: it must not
    // hand the tray to the open stylesheet mid-slide.
    rerender(<Probe open closeSwipe={false} />)
    expect(tray.style.transform).toBe('translateX(-100%)')
    act(() => vi.advanceTimersByTime(TRAY_SETTLE_MS))
    expect(setOpen).toHaveBeenLastCalledWith(false)
  })

  it('closing: a left swipe on the open list drags it out and closes it', () => {
    const { getByTestId } = render(<Probe open closeSwipe />)
    const tray = getByTestId('tray')
    touch(tray, 'touchstart', 300)
    touch(tray, 'touchmove', 200)
    expect(tray.style.transform).toBe('translateX(-100px)')
    touch(tray, 'touchmove', 0)
    touch(tray, 'touchend', 0)
    expect(tray.style.transform).toBe('translateX(-100%)')
    act(() => vi.advanceTimersByTime(TRAY_SETTLE_MS))
    expect(setOpen).toHaveBeenCalledWith(false)
  })

  it('a small left drag springs back; a right drag or a start at the screen edge does nothing', () => {
    const { getByTestId } = render(<Probe open closeSwipe />)
    const tray = getByTestId('tray')
    vi.setSystemTime(0)
    touch(tray, 'touchstart', 300)
    touch(tray, 'touchmove', 280)
    vi.setSystemTime(2000) // slow, so not a flick
    touch(tray, 'touchend', 270)
    expect(tray.style.transform).toBe('')
    act(() => vi.advanceTimersByTime(TRAY_SETTLE_MS))
    expect(setOpen).not.toHaveBeenCalled()

    touch(tray, 'touchstart', 100)
    touch(tray, 'touchmove', 200)
    expect(tray.style.transform).toBe('translateX(0px)') // pinned open, never further right
    touch(tray, 'touchend', 300)
    expect(tray.style.transform).toBe('')
    act(() => vi.advanceTimersByTime(TRAY_SETTLE_MS))
    expect(setOpen).not.toHaveBeenCalled()

    // A long left swipe that starts in the screen-edge strip belongs to the phone, not to the list.
    drag(tray, [window.innerWidth - 8, 300, 100])
    expect(tray.style.transform).toBe('')
    act(() => vi.advanceTimersByTime(TRAY_SETTLE_MS))
    expect(setOpen).not.toHaveBeenCalled()
  })

  it('no close swipe while it is switched off (the list closed, or reordering)', () => {
    const { getByTestId } = render(<Probe open closeSwipe={false} />)
    const tray = getByTestId('tray')
    drag(tray, [300, 150, 0])
    expect(tray.style.transform).toBe('')
    act(() => vi.advanceTimersByTime(TRAY_SETTLE_MS))
    expect(setOpen).not.toHaveBeenCalled()
  })
})
