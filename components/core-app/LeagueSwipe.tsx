'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { coreTriageMessages } from '@/lib/core-app/messages/coreTriage'
import {
  classifySwipe,
  leagueSwipeHref,
  lockAxis,
  neighborLeagues,
  swipeStartBlocked,
  trayDragStarts,
  traySwipeCommits,
  SWIPE_MIN_PX,
  type SwipeLeague,
} from '@/lib/core-app/leagueSwipe'
import { swipeTargetNode as asNode } from '@/components/core-app/swipeTargetNode'
import type { TrayDrag } from '@/components/core-app/useTrayDrag'
import './af-league-swipe.css'

/**
 * Swipe between leagues on a phone (see lib/core-app/leagueSwipe.ts for the rules).
 *
 * Two halves, and the second is not optional:
 *   - the GESTURE: a horizontal swipe on the screen content moves to the previous/next league on the
 *     same screen, with a peek pill naming where you are about to land;
 *   - the PAGER: a slim "‹ prev · 3 / 12 · next ›" row with real links. A swipe-only control is
 *     invisible until someone is told about it and unusable with a switch or screen reader; the
 *     pager is how the gesture is discovered and the accessible way to do the same thing.
 *
 * ⚠ THE LISTENERS ARE PASSIVE AND NEVER CALL preventDefault. Vertical scrolling must stay exactly as
 * it is; this only watches. A swipe that starts at a screen edge, in a form control, or inside
 * anything that scrolls sideways (chip rows, tables) is ignored — those gestures belong to the OS
 * or to the element.
 */
export function LeagueSwipe({
  leagues,
  selectedLeagueId,
  targetId = 'af-content',
  onOpenList,
  listDrag,
  needsCount = 0,
  listOpen = false,
}: {
  leagues: SwipeLeague[]
  selectedLeagueId: string
  targetId?: string
  /**
   * Opens the full league list over the page (owner, 2026-12-03, the way Sleeper's league list slides
   * in). When given, a RIGHT swipe opens the list instead of stepping back one league — the list reaches
   * the previous league and every other one — and the pager's middle becomes the same button. A left
   * swipe still moves to the next league.
   */
  onOpenList?: () => void
  /**
   * The list follows the finger (owner, 2026-12-03): with this, a right swipe drags the list in under the
   * finger instead of showing a peek and opening on release (useTrayDrag.ts). `onOpenList` stays the
   * pager button's action.
   */
  listDrag?: TrayDrag
  /** Leagues with something to fix, drawn as a red count on the pager's middle. */
  needsCount?: number
  /** Is the league list (#af-rail) open? The pager's list button says so (aria-expanded). */
  listOpen?: boolean
}) {
  const router = useRouter()
  const pathname = usePathname() ?? '/core'
  const m = useMessages(coreTriageMessages)
  const nav = neighborLeagues(leagues, selectedLeagueId)
  const [peek, setPeek] = useState<{ dir: 'next' | 'prev'; progress: number } | null>(null)
  const navRef = useRef(nav)
  navRef.current = nav
  const pathRef = useRef(pathname)
  pathRef.current = pathname
  /*
   * ⚠ THE ROUTER IS READ THROUGH A REF, NOT AN EFFECT DEPENDENCY. The peek re-renders this component
   * on every touchmove; with `router` as a dependency, any render that hands back a new router object
   * tears the listeners down mid-gesture and the touch start is lost — the swipe silently does
   * nothing. The listeners are bound once per target and read the latest router, path and
   * neighbours from refs.
   */
  const routerRef = useRef(router)
  routerRef.current = router
  const openListRef = useRef(onOpenList)
  openListRef.current = onOpenList
  const listDragRef = useRef(listDrag)
  listDragRef.current = listDrag

  useEffect(() => {
    const target = document.getElementById(targetId)
    if (!target) return
    let start: { x: number; y: number; t: number } | null = null
    let axis: 'x' | 'y' | null = null
    let warmed = false
    /* This gesture is dragging the league list in; it stays that way until the finger lifts. */
    let listing = false

    const reset = () => {
      start = null
      axis = null
      warmed = false
      listing = false
      setPeek(null)
    }
    const onCancel = () => {
      if (listing) listDragRef.current?.end(false)
      reset()
    }
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return reset()
      const t = e.touches[0]!
      if (swipeStartBlocked(asNode(e.target as Element, target.parentElement), t.clientX, window.innerWidth)) return reset()
      start = { x: t.clientX, y: t.clientY, t: Date.now() }
      axis = null
    }
    const onMove = (e: TouchEvent) => {
      if (!start || e.touches.length !== 1) return
      const t = e.touches[0]!
      const dx = t.clientX - start.x
      const dy = t.clientY - start.y
      axis = axis ?? lockAxis(dx, dy)
      if (axis !== 'x') return
      // Already dragging the list: it follows the finger back and forth until release.
      if (listing) return listDragRef.current?.move(dx)
      const dir = dx < 0 ? 'next' : 'prev'
      if (dir === 'prev' && openListRef.current && listDragRef.current) {
        // Not yet: a drifting scroll must not open the list (see trayDragStarts). No peek either.
        if (!trayDragStarts(dx, dy)) return setPeek(null)
        listing = true
        setPeek(null)
        listDragRef.current.start()
        listDragRef.current.move(dx)
        return
      }
      // Swipe right opens the list when the shell offers one: the peek names the list, not a league.
      if (dir === 'prev' && openListRef.current) return setPeek({ dir, progress: Math.min(1, Math.abs(dx) / SWIPE_MIN_PX) })
      const to = dir === 'next' ? navRef.current?.next : navRef.current?.prev
      if (!to) return setPeek(null)
      // A head start on the page the swipe is heading for, once per gesture, and never on Save-Data.
      if (!warmed) {
        warmed = true
        const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
        if (!saveData) routerRef.current.prefetch(leagueSwipeHref(pathRef.current, to.id))
      }
      setPeek({ dir, progress: Math.min(1, Math.abs(dx) / SWIPE_MIN_PX) })
    }
    const onEnd = (e: TouchEvent) => {
      if (!start) return reset()
      const t = e.changedTouches[0]
      if (listing) {
        const commit = Boolean(t && traySwipeCommits({ dx: t.clientX - start.x, dy: t.clientY - start.y, ms: Date.now() - start.t }, window.innerWidth, 'open'))
        reset()
        listDragRef.current?.end(commit)
        return
      }
      const verdict = t && axis === 'x' ? classifySwipe({ dx: t.clientX - start.x, dy: t.clientY - start.y, ms: Date.now() - start.t }) : null
      if (verdict === 'prev' && openListRef.current) {
        reset()
        openListRef.current()
        return
      }
      const to = verdict === 'next' ? navRef.current?.next : verdict === 'prev' ? navRef.current?.prev : null
      reset()
      if (!to) return
      try {
        navigator.vibrate?.(8)
      } catch {
        /* Some browsers throw on vibrate without a user-activation; the switch matters, the buzz does not. */
      }
      routerRef.current.push(leagueSwipeHref(pathRef.current, to.id))
    }

    target.addEventListener('touchstart', onStart, { passive: true })
    target.addEventListener('touchmove', onMove, { passive: true })
    target.addEventListener('touchend', onEnd, { passive: true })
    target.addEventListener('touchcancel', onCancel, { passive: true })
    return () => {
      target.removeEventListener('touchstart', onStart)
      target.removeEventListener('touchmove', onMove)
      target.removeEventListener('touchend', onEnd)
      target.removeEventListener('touchcancel', onCancel)
    }
  }, [targetId])

  if (!nav) return null
  const listPeek = Boolean(peek && peek.dir === 'prev' && onOpenList)
  const peekTo = peek && !listPeek ? (peek.dir === 'next' ? nav.next : nav.prev) : null

  return (
    <>
      <nav className="af-lswipe" aria-label={m.swipeAria}>
        {/*
          With the list on offer, a right swipe opens the list, so a "‹ League A" link here contradicted
          the gesture drawn beside it (audit, 2026-12-03). ‹ now means one thing: the list button does it.
        */}
        {nav.prev && !onOpenList ? (
          <Link className="af-lswipe-btn" href={leagueSwipeHref(pathname, nav.prev.id)} data-dir="prev">
            <span aria-hidden>‹</span>
            <span className="af-lswipe-name">{nav.prev.name}</span>
          </Link>
        ) : (
          <span className="af-lswipe-btn" data-dir="prev" aria-hidden />
        )}
        {onOpenList ? (
          <button
            type="button"
            className="af-lswipe-count af-lswipe-all af-num"
            data-testid="lswipe-all-leagues"
            aria-label={m.allLeaguesAria(needsCount, nav.index + 1, nav.total)}
            aria-expanded={listOpen}
            aria-controls="af-rail"
            onClick={onOpenList}
          >
            <span aria-hidden>☰</span>
            <span aria-hidden>{nav.index + 1} / {nav.total}</span>
            {needsCount > 0 ? <span className="af-lswipe-needs" aria-hidden>{needsCount}</span> : null}
          </button>
        ) : (
          <span className="af-lswipe-count af-num" aria-live="polite">
            {nav.index + 1} / {nav.total}
          </span>
        )}
        {nav.next ? (
          <Link className="af-lswipe-btn" href={leagueSwipeHref(pathname, nav.next.id)} data-dir="next">
            <span className="af-lswipe-name">{nav.next.name}</span>
            <span aria-hidden>›</span>
          </Link>
        ) : (
          <span className="af-lswipe-btn" data-dir="next" aria-hidden />
        )}
      </nav>
      {peek && listPeek ? (
        <div
          className="af-lswipe-peek"
          data-dir="prev"
          data-list="true"
          data-ready={peek.progress >= 1 ? 'true' : undefined}
          style={{ opacity: 0.35 + peek.progress * 0.65 }}
          aria-hidden
        >
          {'‹ '}
          <span>{m.allLeaguesPeek}</span>
          {needsCount > 0 ? <span className="af-lswipe-needs">{needsCount}</span> : null}
        </div>
      ) : null}
      {peek && peekTo ? (
        <div
          className="af-lswipe-peek"
          data-dir={peek.dir}
          data-ready={peek.progress >= 1 ? 'true' : undefined}
          style={{ opacity: 0.35 + peek.progress * 0.65 }}
          aria-hidden
        >
          {peek.dir === 'prev' ? '‹ ' : ''}
          {peekTo.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={peekTo.imageUrl} alt="" width={20} height={20} />
          ) : null}
          <span>{peekTo.name}</span>
          {peek.dir === 'next' ? ' ›' : ''}
        </div>
      ) : null}
    </>
  )
}

export default LeagueSwipe
