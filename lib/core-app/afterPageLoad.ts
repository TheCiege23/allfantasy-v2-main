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
 * After an in-app navigation the document is already complete and nothing marks the end of the new screen's stream,
 * so the wait is a short fixed one.
 */
export const AFTER_NAVIGATION_MS = 2_500

export function afterPageLoad(run: () => void): () => void {
  let cancelled = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const start = () => {
    if (!cancelled) run()
  }
  const settled = () => {
    if (cancelled) return
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(start, { timeout: 2_000 })
    else timer = setTimeout(start, 200)
  }
  if (document.readyState === 'complete') timer = setTimeout(start, AFTER_NAVIGATION_MS)
  else window.addEventListener('load', settled, { once: true })
  return () => {
    cancelled = true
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
