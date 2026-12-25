/**
 * When a page may ask the server for things the reader is not waiting for.
 *
 * ⚠ WHY THIS EXISTS (2026-12-24). The /core home streams its cards from one Node thread. The shell and three cards
 * started their own work the moment they mounted — the account-wide lineup check, the values link's sweep of every
 * league, three waiver boards — while that same thread was still rendering the page they sit on. Measured on
 * production: the first cards took 3-5 s, and the last one 24 s, with the thread 89% busy on work nobody was
 * looking at yet.
 *
 * A streamed document fires `load` only when its last card has arrived, so that is the signal for a full page load.
 * After an in-app navigation the document is already complete, so the signal is the router's own request for the
 * screen ending (screenLoads.ts). A fixed 2.5 s stood in for it at first and fired in the middle of every slow open.
 *
 * ⚠ BOTH, FOR THE iOS APP (2026-12-25). It opens on /app-start, a tiny page whose `load` fires while the home it asked
 * the router for is still on its way. So `load` alone is not enough: any screen being fetched must end too.
 */
import { whenScreensLoaded } from '@/lib/core-app/screenLoads'

export const AFTER_NAVIGATION_MS = 2_500

/** `settleMs`: how long after a navigation to look, for work that needs no pause of its own pass 0. */
export function afterPageLoad(run: () => void, settleMs = AFTER_NAVIGATION_MS): () => void {
  let cancelled = false
  let stopWaiting = () => {}
  let timer: ReturnType<typeof setTimeout> | null = null
  const start = () => {
    if (!cancelled) run()
  }
  const look = () => {
    if (!cancelled) stopWaiting = whenScreensLoaded(start)
  }
  const settled = () => {
    if (cancelled) return
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(look, { timeout: 2_000 })
    else timer = setTimeout(look, 200)
  }
  if (document.readyState === 'complete') {
    if (settleMs > 0) timer = setTimeout(look, settleMs)
    else look()
  } else window.addEventListener('load', settled, { once: true })
  return () => {
    cancelled = true
    stopWaiting()
    window.removeEventListener('load', settled)
    if (timer) clearTimeout(timer)
  }
}

let last: Promise<unknown> = Promise.resolve()

/** Run `job` after every job queued before it, so a page's optional requests never arrive together. */
export function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const mine = last.then(job, job)
  last = mine.catch(() => undefined)
  return mine
}
