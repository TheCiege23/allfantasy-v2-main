/**
 * Starts browser Sentry once the page has loaded and the browser is idle, instead of before first
 * paint.
 *
 * WHY (2026-12-12). `sentry.client.config.ts` is injected into the entry chunk of every page, and it
 * imported `@sentry/nextjs` statically, so the SDK and its tracing were in the code every page must
 * download and run before it can draw. On the home page PageSpeed (mobile) put that shared chunk at
 * 136 KB compressed and 547 ms of main-thread time, the largest first-party cost on the page.
 *
 * WHAT IS KEPT.
 *  - Errors before the SDK is up are not lost: `error` and `unhandledrejection` are caught from the
 *    first script on, held (at most `MAX_EARLY_ERRORS`), and sent once Sentry starts.
 *  - An error screen does not wait for idle: `loadSentryClient()` starts the SDK at once and
 *    resolves when it can capture (`reportBoundaryError` uses it).
 *  - Page-load tracing still reports the page load (see `sentryClientInit.ts`).
 *
 * FAIL OPEN, as before: a failure here turns telemetry off for the page load, never the page.
 */
import type { SentryBrowser } from './sentryClientInit'

/** Errors held before the SDK starts; a page throwing in a loop should not queue thousands. */
export const MAX_EARLY_ERRORS = 10
/** Longest the SDK waits for the browser to go idle after `load`. */
export const SENTRY_IDLE_TIMEOUT_MS = 4_000

type EarlyError = unknown

let loading: Promise<SentryBrowser | null> | null = null
let early: EarlyError[] = []
let catching = false
let catchingWin: Window | null = null

function onEarlyError(event: ErrorEvent): void {
  // A cross-origin script reports only "Script error." with no error object: nothing to send.
  const value = event.error ?? (event.message && event.message !== 'Script error.' ? event.message : null)
  if (value != null && early.length < MAX_EARLY_ERRORS) early.push(value)
}

function onEarlyRejection(event: PromiseRejectionEvent): void {
  if (early.length < MAX_EARLY_ERRORS) early.push(event.reason)
}

function stopCatching(): void {
  if (!catching || !catchingWin) return
  catchingWin.removeEventListener('error', onEarlyError)
  catchingWin.removeEventListener('unhandledrejection', onEarlyRejection)
  catching = false
  catchingWin = null
}

function sentryDsn(): string | undefined {
  return process.env.NEXT_PUBLIC_SENTRY_DSN || undefined
}

/**
 * Starts the SDK now if it has not started, and resolves to it (or `null` when there is no DSN or
 * the start failed). Safe to call any number of times.
 */
export function loadSentryClient(): Promise<SentryBrowser | null> {
  if (loading) return loading
  const dsn = sentryDsn()
  if (!dsn || typeof window === 'undefined') {
    loading = Promise.resolve(null)
    return loading
  }
  loading = import('./sentryClientInit')
    .then(({ initSentryClient }) => {
      const sentry = initSentryClient(dsn)
      stopCatching()
      const held = early
      early = []
      for (const error of held) {
        try {
          sentry.captureException(error, { tags: { 'af.sentry_start': 'held' } })
        } catch {
          // One bad value must not drop the rest.
        }
      }
      return sentry
    })
    .catch((error: unknown) => {
      stopCatching()
      early = []
      console.error('[Sentry] client init failed; tracing and error reporting are off for this page load', error)
      return null
    })
  return loading
}

/** Called once from `sentry.client.config.ts`: catch errors now, start the SDK when idle. */
export function startSentryClientWhenIdle(win: Window = window): void {
  if (!sentryDsn() || loading) return
  if (!catching) {
    win.addEventListener('error', onEarlyError)
    win.addEventListener('unhandledrejection', onEarlyRejection)
    catching = true
    catchingWin = win
  }
  const start = () => void loadSentryClient()
  const whenIdle = () => {
    if (typeof win.requestIdleCallback === 'function') win.requestIdleCallback(start, { timeout: SENTRY_IDLE_TIMEOUT_MS })
    else win.setTimeout(start, 1_500)
  }
  if (win.document.readyState === 'complete') whenIdle()
  else win.addEventListener('load', whenIdle, { once: true })
}

/** Test-only: forget a previous start. */
export function resetSentryClientStartForTests(): void {
  stopCatching()
  loading = null
  early = []
}
