'use client'

import { useEffect, useMemo, useRef, type RefObject } from 'react'
import { lockAxis, swipeStartBlocked, traySwipeCommits } from '@/lib/core-app/leagueSwipe'
import { swipeTargetNode } from '@/components/core-app/swipeTargetNode'

/**
 * The phone league list follows the finger (owner, 2026-12-03, the way Sleeper's list slides in).
 *
 * The tray is `.af-rail`: fixed, full screen, `translateX(-100%)` when closed and `none` when open, with
 * a 180ms slide (af-core-shell.css). While a finger is down this writes the transform inline with the
 * transition off, so the list sits exactly under the finger; on release it hands back to the stylesheet,
 * whose slide finishes the move or sends the list back.
 *
 *   - OPEN: LeagueSwipe calls `start`, `move(dx)`, `end(commit)` for a right swipe on the screen.
 *     `start` opens the tray at once, so what is under the finger is the real open list (chips,
 *     "Needs you" first) and nothing pops in on release.
 *   - CLOSE: while the tray is open, a left swipe on the tray itself drags it back out.
 *
 * ⚠ THE INLINE TRANSFORM IS CLEARED ONLY AFTER REACT HAS COMMITTED THE NEW OPEN STATE. Clearing it in
 * the same tick as `setOpen(false)` would hand the tray back to the still-open stylesheet for a frame,
 * and the list would flash back on screen before disappearing.
 */
export type TrayDrag = { start: () => void; move: (dx: number) => void; end: (commit: boolean) => void }

/** A touch over the stylesheet's 180ms slide, so the close lands after the list is off screen. */
export const TRAY_SETTLE_MS = 200

function reducedMotion(): boolean {
  try {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  } catch {
    return false
  }
}

export function useTrayDrag(
  trayRef: RefObject<HTMLElement | null>,
  open: boolean,
  setOpen: (open: boolean) => void,
  /** The close swipe listens only while the tray is the open phone list and not reordering. */
  closeSwipeEnabled: boolean,
): TrayDrag {
  const setOpenRef = useRef(setOpen)
  setOpenRef.current = setOpen
  const dragging = useRef(false)
  const timer = useRef<number | null>(null)

  const width = () => trayRef.current?.getBoundingClientRect().width || window.innerWidth || 1
  const stopTimer = () => {
    if (timer.current != null) window.clearTimeout(timer.current)
    timer.current = null
  }
  /** The list under the finger: `px` from its open position (0), never past it either way. */
  const follow = (px: number) => {
    const el = trayRef.current
    if (!el) return
    el.style.transition = 'none'
    el.style.transform = `translateX(${Math.min(0, Math.max(-width(), px))}px)`
    el.setAttribute('data-dragging', 'true')
  }
  /** Let go: the stylesheet's slide takes over. `shut` sends the list off screen, then closes the tray. */
  const release = (shut: boolean) => {
    const el = trayRef.current
    dragging.current = false
    stopTimer()
    if (!el) {
      if (shut) setOpenRef.current(false)
      return
    }
    el.style.removeProperty('transition')
    el.removeAttribute('data-dragging')
    if (!shut) {
      el.style.removeProperty('transform')
      return
    }
    el.style.transform = 'translateX(-100%)'
    if (reducedMotion()) {
      setOpenRef.current(false)
      return
    }
    timer.current = window.setTimeout(() => {
      timer.current = null
      setOpenRef.current(false)
    }, TRAY_SETTLE_MS)
  }

  /* Once React has committed a new open state the stylesheet is right again: drop what was inline. */
  useEffect(() => {
    if (dragging.current || timer.current != null) return
    trayRef.current?.style.removeProperty('transform')
  }, [open, trayRef])
  useEffect(() => stopTimer, [])

  /* The close swipe, on the open tray itself. Passive: the list's vertical scroll is untouched. */
  useEffect(() => {
    const el = trayRef.current
    if (!el || !closeSwipeEnabled) return
    let start: { x: number; y: number; t: number } | null = null
    let axis: 'x' | 'y' | null = null
    const onStart = (e: TouchEvent) => {
      start = null
      axis = null
      if (e.touches.length !== 1) return
      const t = e.touches[0]!
      if (swipeStartBlocked(swipeTargetNode(e.target as Element, el.parentElement), t.clientX, window.innerWidth)) return
      start = { x: t.clientX, y: t.clientY, t: Date.now() }
    }
    const onMove = (e: TouchEvent) => {
      if (!start || e.touches.length !== 1) return
      const t = e.touches[0]!
      const dx = t.clientX - start.x
      axis = axis ?? lockAxis(dx, t.clientY - start.y)
      if (axis !== 'x') return
      if (!dragging.current) {
        dragging.current = true
        stopTimer()
      }
      follow(dx)
    }
    const onEnd = (e: TouchEvent) => {
      const s = start
      start = null
      if (!s || !dragging.current) return
      const t = e.changedTouches[0]
      release(Boolean(t && traySwipeCommits({ dx: t.clientX - s.x, dy: t.clientY - s.y, ms: Date.now() - s.t }, width(), 'close')))
    }
    const onCancel = () => {
      start = null
      if (dragging.current) release(false)
    }
    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: true })
    el.addEventListener('touchend', onEnd, { passive: true })
    el.addEventListener('touchcancel', onCancel, { passive: true })
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onCancel)
    }
    // The helpers read refs only; binding once per enable is the point (see LeagueSwipe's router note).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closeSwipeEnabled, trayRef])

  return useMemo<TrayDrag>(
    () => ({
      start: () => {
        stopTimer()
        dragging.current = true
        follow(-width())
        setOpenRef.current(true)
      },
      move: (dx: number) => follow(dx - width()),
      end: (commit: boolean) => release(!commit),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [trayRef],
  )
}
