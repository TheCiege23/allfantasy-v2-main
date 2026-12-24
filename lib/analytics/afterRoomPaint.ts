import { afterPageLoad } from './posthogDeferredStart'

export const DRAFT_ROWS_READY = 'af:draft-rows-ready'

/** On an initial draft navigation, load/idle can precede the pool response.
 * Let the first rows paint before analytics starts competing with hydration.
 * A room without a player table (or a failed fetch) must still start analytics.
 */
export function afterRoomPaint(start: () => void, win: Window = window): () => void {
  if (!/^\/drafts\/[^/]+\/?$/.test(win.location.pathname)) return afterPageLoad(start, win)

  let frame: number | undefined
  let fallback: number | undefined
  let cancelIdle: (() => void) | undefined
  let scheduled = false
  function detach() {
    win.removeEventListener(DRAFT_ROWS_READY, ready)
    win.removeEventListener('popstate', schedule)
    if (frame !== undefined) win.cancelAnimationFrame(frame)
    if (fallback !== undefined) win.clearTimeout(fallback)
  }
  function schedule() {
    if (scheduled) return
    scheduled = true
    detach()
    cancelIdle = afterPageLoad(start, win)
  }
  function ready() {
    if (frame !== undefined) return
    frame = win.requestAnimationFrame(() => {
      frame = win.requestAnimationFrame(schedule)
    })
  }
  win.addEventListener(DRAFT_ROWS_READY, ready)
  win.addEventListener('popstate', schedule)
  fallback = win.setTimeout(schedule, 60000)
  // Child effects can run before the provider subscribes.
  if (win.document.querySelector('[data-draft-rows-ready]')) ready()
  return () => {
    detach()
    cancelIdle?.()
  }
}
