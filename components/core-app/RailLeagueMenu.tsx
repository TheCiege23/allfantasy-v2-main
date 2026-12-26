'use client'

import { useEffect, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type TouchEvent } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { useOverlayContainment } from '@/components/core-app/useOverlayContainment'
import { railRowMessages } from '@/lib/core-app/messages/railRow'

/**
 * Pin, Move and Hide for one league in a league list — the sheet, and the press-and-hold that opens it.
 *
 * ⚠ ONE IMPLEMENTATION, TWO LISTS: /core's rail and the /league workspace rail both draw this, so a
 * change to how a hold is read or what the sheet offers lands in both (the same rule RailRowBody
 * follows). The row itself stays ONE link; the actions live here, beside it, never as buttons inside it.
 */

/**
 * Press-and-hold (touch) and right-click / the context-menu key (desktop) on a league row. A hold
 * that fired swallows the click that follows it, so lifting the finger does not also open the
 * league; a touch that moves (a scroll) never opens anything.
 */
export function useRailHold(open: (id: string) => void) {
  const hold = useRef<{ timer: number | null; fired: boolean; x: number; y: number }>({ timer: null, fired: false, x: 0, y: 0 })
  const clear = () => {
    if (hold.current.timer) window.clearTimeout(hold.current.timer)
    hold.current.timer = null
  }
  return {
    /** Spread onto the row's link. */
    handlers: (id: string) => ({
      onContextMenu: (event: MouseEvent) => {
        event.preventDefault()
        open(id)
      },
      onTouchStart: (event: TouchEvent) => {
        const t = event.touches[0]
        clear()
        hold.current.fired = false
        hold.current.x = t?.clientX ?? 0
        hold.current.y = t?.clientY ?? 0
        hold.current.timer = window.setTimeout(() => {
          hold.current.timer = null
          hold.current.fired = true
          open(id)
        }, 550)
      },
      onTouchMove: (event: TouchEvent) => {
        const t = event.touches[0]
        if (hold.current.timer && t && Math.hypot(t.clientX - hold.current.x, t.clientY - hold.current.y) > 10) clear()
      },
      onTouchEnd: clear,
      onTouchCancel: clear,
    }),
    /** Call first in the row's onClick: true when this click is the lift after a hold, already swallowed. */
    swallowClick: (event: MouseEvent): boolean => {
      if (!hold.current.fired) return false
      hold.current.fired = false
      event.preventDefault()
      event.stopPropagation()
      return true
    },
  }
}

/** How near a list's top or bottom edge a dragged grip must be for the list to scroll, and how fast. */
const AUTO_SCROLL_EDGE_PX = 72
const AUTO_SCROLL_MAX_PX = 16

/** The nearest ancestor that actually scrolls vertically, or null. */
function scrollParentOf(el: HTMLElement | null): HTMLElement | null {
  for (let node = el; node; node = node.parentElement) {
    const overflowY = window.getComputedStyle(node).overflowY
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node
  }
  return null
}

/**
 * Drag a league up or down within its section. A mouse drags a row straight away; a finger drags only in
 * reorder mode (opened from the sheet), where the rows stop being links and show a handle, because on a
 * touch screen an ordinary drag is a scroll. Rows carry `data-rail-id` and `data-rail-section`; the drop
 * point is read from the rendered rows of that section, so a filtered or folded list reorders exactly
 * what the reader sees. `onReorder(sectionIds, id, toIndex)` gets the visible ids of the section, the
 * dragged id and its new index among the others — `reorderWithinSection` in railArrange.ts takes those.
 */
export function useRailDrag(onReorder: (sectionIds: string[], id: string, toIndex: number) => void) {
  const [reorderMode, setReorderMode] = useState(false)
  const [drag, setDrag] = useState<{ id: string; overId: string | null; after: boolean } | null>(null)
  const live = useRef<{ id: string; rows: HTMLElement[]; x: number; y: number; lastY: number; active: boolean; toIndex: number; ids: string[] } | null>(null)
  const swallow = useRef(false)
  const reorderRef = useRef(onReorder)
  reorderRef.current = onReorder

  useEffect(() => {
    if (!reorderMode) return
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setReorderMode(false)
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [reorderMode])

  /**
   * `fromHandle`: the press landed on a grip (`handleProps`), not on the row. A grip exists only to be
   * dragged, so a finger drags it straight away with no reorder mode, and the list scrolls itself when
   * the finger nears its top or bottom edge — the grip takes the touch, so the finger cannot scroll it.
   */
  const start = (event: ReactPointerEvent<HTMLElement>, id: string, section: string, fromHandle = false) => {
    if (event.button !== 0) return
    if (!fromHandle && !reorderMode && event.pointerType !== 'mouse') return
    // A grip sits inside its row, so the list is the nearest `[data-rail-list]`, not the parent.
    const list = (fromHandle ? event.currentTarget.closest<HTMLElement>('[data-rail-list]') : null) ?? event.currentTarget.parentElement
    if (!list) return
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-rail-id][data-rail-section]')).filter(
      (el) => el.getAttribute('data-rail-section') === section,
    )
    const ids = rows.map((el) => el.getAttribute('data-rail-id')!)
    if (ids.length < 2) return
    if (fromHandle) event.preventDefault()
    live.current = { id, rows, x: event.clientX, y: event.clientY, lastY: event.clientY, active: false, toIndex: ids.indexOf(id), ids }
    // Where would it land: the number of OTHER rows whose middle is above the pointer.
    const place = (clientY: number) => {
      const d = live.current
      if (!d) return
      const others = d.rows.filter((el) => el.getAttribute('data-rail-id') !== d.id)
      const mids = others.map((el) => {
        const r = el.getBoundingClientRect()
        return r.top + r.height / 2
      })
      const toIndex = mids.filter((m) => m < clientY).length
      d.toIndex = toIndex
      const target = others[Math.min(toIndex, others.length - 1)]
      setDrag({ id: d.id, overId: target?.getAttribute('data-rail-id') ?? null, after: toIndex >= others.length })
    }
    const scroller = fromHandle ? scrollParentOf(list) : null
    let frame = 0
    const autoScroll = () => {
      const d = live.current
      if (!d || !scroller) return
      if (d.active) {
        const box = scroller.getBoundingClientRect()
        const edge = AUTO_SCROLL_EDGE_PX
        const over = d.lastY < box.top + edge ? d.lastY - (box.top + edge) : d.lastY > box.bottom - edge ? d.lastY - (box.bottom - edge) : 0
        if (over) {
          const before = scroller.scrollTop
          scroller.scrollTop += Math.max(-AUTO_SCROLL_MAX_PX, Math.min(AUTO_SCROLL_MAX_PX, over / 3))
          if (scroller.scrollTop !== before) place(d.lastY)
        }
      }
      frame = window.requestAnimationFrame(autoScroll)
    }
    if (scroller) frame = window.requestAnimationFrame(autoScroll)
    const move = (e: PointerEvent) => {
      const d = live.current
      if (!d) return
      d.lastY = e.clientY
      if (!d.active) {
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < (reorderMode || fromHandle ? 4 : 6)) return
        d.active = true
      }
      e.preventDefault()
      place(e.clientY)
    }
    const end = (e: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      if (frame) window.cancelAnimationFrame(frame)
      const d = live.current
      live.current = null
      setDrag(null)
      if (!d?.active) return
      // A grip is not inside the row's link, so there is no click on the link to swallow.
      if (!fromHandle) swallow.current = true
      if (e.type === 'pointerup') reorderRef.current(d.ids, d.id, d.toIndex)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }

  /** The attributes the drag reads a row by, and the two it draws with (dragging, drop line). */
  const rowAttrs = (id: string, section: string) => ({
    'data-rail-id': id,
    'data-rail-section': section,
    'data-dragging': drag?.id === id ? 'true' : undefined,
    'data-drop': drag && drag.overId === id && drag.id !== id ? (drag.after ? 'after' : 'before') : undefined,
  })

  return {
    reorderMode,
    setReorderMode,
    /**
     * For a list whose rows are dragged by a grip (the league picker): spread `rowAttrs` on the row,
     * `handleProps` on the grip inside it, and mark the list `data-rail-list`.
     */
    rowAttrs,
    handleProps: (id: string, section: string) => ({
      onPointerDown: (event: ReactPointerEvent<HTMLElement>) => start(event, id, section, true),
    }),
    /** Spread onto the row's link, next to the hold handlers. */
    rowProps: (id: string, section: string) => ({
      ...rowAttrs(id, section),
      // The browser's own link drag would take the pointer away from ours.
      draggable: false,
      onDragStart: (event: DragEvent) => event.preventDefault(),
      onPointerDown: (event: ReactPointerEvent<HTMLElement>) => start(event, id, section),
    }),
    /** Call first in the row's onClick: true when the click is the end of a drag, or the list is being reordered. */
    swallowClick: (event: MouseEvent): boolean => {
      if (!swallow.current && !reorderMode) return false
      swallow.current = false
      event.preventDefault()
      event.stopPropagation()
      return true
    },
  }
}

/** Save one of the account's league lists (favorites, order or hidden) through the existing preferences route. */
export function saveLeaguePreference(field: 'favorites' | 'order' | 'hidden', leagueIds: string[], onSaved?: () => void): void {
  void fetch('/api/core/league-preferences', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ field, leagueIds }),
  })
    .then((res) => {
      if (res.ok) onSaved?.()
    })
    .catch(() => {
      /* the on-screen change stays until the next render shows what was saved */
    })
}

/**
 * Hide one league from the account's lists. The hidden list is read back first and the league added
 * to it, so a list changed in Settings (or by another tab) since this page rendered is extended rather
 * than overwritten — the pages carry archived leagues in their hidden set too, which must not be saved.
 */
export function hideLeagueForAccount(leagueId: string, onSaved?: () => void): void {
  void fetch('/api/core/league-preferences', { credentials: 'same-origin', cache: 'no-store' })
    .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
    .then((prefs: { hidden?: unknown }) => {
      const hidden = Array.isArray(prefs?.hidden) ? prefs.hidden.filter((x): x is string => typeof x === 'string') : []
      if (hidden.includes(leagueId)) return onSaved?.()
      saveLeaguePreference('hidden', [...hidden, leagueId], onSaved)
    })
    .catch(() => {
      /* the row comes back on the next render, which is the truthful state */
    })
}

/**
 * Bring one hidden league back into the account's lists — `hideLeagueForAccount` in reverse, and read
 * back first for the same reason: the pages carry archived leagues in their hidden set, and saving that
 * set wholesale would write them into the account's hidden list.
 */
export function unhideLeagueForAccount(leagueId: string, onSaved?: () => void): void {
  void fetch('/api/core/league-preferences', { credentials: 'same-origin', cache: 'no-store' })
    .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
    .then((prefs: { hidden?: unknown }) => {
      const hidden = Array.isArray(prefs?.hidden) ? prefs.hidden.filter((x): x is string => typeof x === 'string') : []
      if (!hidden.includes(leagueId)) return onSaved?.()
      saveLeaguePreference('hidden', hidden.filter((id) => id !== leagueId), onSaved)
    })
    .catch(() => {
      /* the row goes back to hidden on the next render, which is the truthful state */
    })
}

export function RailLeagueMenu({
  name,
  pinned,
  canMoveUp,
  canMoveDown,
  movable = true,
  onPin,
  onMove,
  onHide,
  onReorder,
  onClose,
}: {
  name: string
  pinned: boolean
  canMoveUp: boolean
  canMoveDown: boolean
  /** False while the list is in an order of its own (the playoff order): one step up or down would not stay. */
  movable?: boolean
  onPin: () => void
  onMove: (direction: -1 | 1) => void
  onHide: () => void
  /** Reorder mode: the list's rows become draggable by finger (see useRailDrag). */
  onReorder?: () => void
  onClose: () => void
}) {
  const msg = useMessages(railRowMessages)
  const containerRef = useRef<HTMLDivElement>(null)
  const scrimRef = useRef<HTMLButtonElement>(null)
  useOverlayContainment({ active: true, containerRef, onClose, keepClickableRefs: [scrimRef] })
  return (
    <>
      <button
        ref={scrimRef}
        type="button"
        className="af-rail-menu-scrim"
        aria-label={msg.menuClose}
        tabIndex={-1}
        onClick={onClose}
      />
      <div ref={containerRef} className="af-rail-menu" role="dialog" aria-modal="true" aria-label={msg.menuTitle(name)}>
        <p className="af-rail-menu-title">{name}</p>
        <button
          type="button"
          className="af-rail-menu-item"
          onClick={() => {
            onPin()
            onClose()
          }}
        >
          <span aria-hidden>{pinned ? '☆' : '★'}</span>
          {pinned ? msg.unpin : msg.pin}
        </button>
        {movable ? (
          <>
            <button type="button" className="af-rail-menu-item" disabled={!canMoveUp} onClick={() => onMove(-1)}>
              <span aria-hidden>↑</span>
              {msg.moveUp}
            </button>
            <button type="button" className="af-rail-menu-item" disabled={!canMoveDown} onClick={() => onMove(1)}>
              <span aria-hidden>↓</span>
              {msg.moveDown}
            </button>
          </>
        ) : null}
        {onReorder ? (
          <button
            type="button"
            className="af-rail-menu-item"
            data-kind="reorder"
            onClick={() => {
              onReorder()
              onClose()
            }}
          >
            <span aria-hidden>⠿</span>
            {msg.reorder}
          </button>
        ) : null}
        <button
          type="button"
          className="af-rail-menu-item"
          data-kind="hide"
          onClick={() => {
            onHide()
            onClose()
          }}
        >
          <span aria-hidden>⊘</span>
          <span className="af-rail-menu-label">
            {msg.hide}
            <small>{msg.hideNote}</small>
          </span>
        </button>
        <button type="button" className="af-rail-menu-item" data-kind="done" onClick={onClose}>
          {msg.menuDone}
        </button>
      </div>
    </>
  )
}
