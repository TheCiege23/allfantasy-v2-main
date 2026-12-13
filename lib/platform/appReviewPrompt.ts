/**
 * Asks the App Store for its own "Enjoying AllFantasy?" rating sheet, at a good moment
 * (work order 2026-12-12 §6).
 *
 * The rules, all enforced here so a call site only names the moment:
 * - Inside the iOS app only. The Android app is a Trusted Web Activity with no native bridge, so
 *   Google's in-app review cannot be reached from the page (docs/STATUS.md says what it would take).
 * - Only after a positive moment: a trade accepted, a draft finished. Callers pass which one.
 * - At most once every 60 days on this device. Apple also caps the sheet at three a year and may
 *   show nothing at all; we cannot tell, so a request counts as an ask either way.
 * - Never after an error: if anything went wrong in this visit (a crashed screen, an unhandled
 *   error) we do not ask. `noteAppError` is called by the error boundary; uncaught errors are
 *   heard by the listener this module installs once it is first imported.
 * - Never on the first visit: the first moment on a new install only starts the clock.
 *
 * Through the bridge Capacitor injects (no @capacitor/core in the website bundle), to the app's
 * own `AppReview` plugin (ios-app/ios/App/App/AppReviewPlugin.swift). An app build without the
 * plugin rejects the call; that is caught and counts as no ask, so the next build can ask.
 */

import { isInIosAppClient } from './iosApp'

export type AppReviewMoment = 'trade_accepted' | 'draft_completed'

const PLUGIN = 'AppReview'
const LAST_ASKED_KEY = 'af-app-review-asked-at'
const FIRST_SEEN_KEY = 'af-app-review-first-seen-at'
const ERROR_KEY = 'af-app-error-at'
export const REVIEW_INTERVAL_MS = 60 * 24 * 60 * 60 * 1000
/** A visit this young is a first visit: the moment only starts the clock. */
export const MIN_INSTALL_AGE_MS = 3 * 24 * 60 * 60 * 1000
/** A moment within this long of the positive action, so the sheet lands on the success screen. */
const ASK_DELAY_MS = 1500

type CapacitorBridge = {
  nativePromise?: (plugin: string, method: string, options?: Record<string, unknown>) => Promise<unknown>
}

function readNumber(storage: Storage, key: string): number | null {
  try {
    const raw = storage.getItem(key)
    const n = raw == null ? NaN : Number(raw)
    return Number.isFinite(n) ? n : null
  } catch {
    return null
  }
}

function write(storage: Storage, key: string, value: number): void {
  try {
    storage.setItem(key, String(value))
  } catch {
    /* storage blocked: nothing remembered, so nothing is asked either (see canAsk) */
  }
}

/** Something went wrong in this visit; no rating ask until the next one. */
export function noteAppError(now = Date.now()): void {
  if (typeof window === 'undefined') return
  write(window.sessionStorage, ERROR_KEY, now)
}

let listening = false
function listenForErrors(): void {
  if (listening || typeof window === 'undefined') return
  listening = true
  window.addEventListener('error', () => noteAppError())
  window.addEventListener('unhandledrejection', () => noteAppError())
}
listenForErrors()

export type AskDecision = 'ask' | 'not-ios-app' | 'error-this-visit' | 'too-soon' | 'new-install' | 'no-storage'

/** The whole rule set, without side effects, so it can be tested on its own. */
export function decideAppReviewAsk(input: {
  inIosApp: boolean
  now: number
  lastAskedAt: number | null
  firstSeenAt: number | null
  errorThisVisit: boolean
  storageWorks: boolean
}): AskDecision {
  if (!input.inIosApp) return 'not-ios-app'
  // Without storage the 60-day cap cannot hold, so never ask rather than ask every time.
  if (!input.storageWorks) return 'no-storage'
  if (input.errorThisVisit) return 'error-this-visit'
  if (input.firstSeenAt == null || input.now - input.firstSeenAt < MIN_INSTALL_AGE_MS) return 'new-install'
  if (input.lastAskedAt != null && input.now - input.lastAskedAt < REVIEW_INTERVAL_MS) return 'too-soon'
  return 'ask'
}

function storageWorks(): boolean {
  try {
    const k = '__af_review_probe__'
    window.localStorage.setItem(k, '1')
    window.localStorage.removeItem(k)
    return true
  } catch {
    return false
  }
}

/**
 * Call at a positive moment. Returns what it decided; asks (after a short pause, so the sheet
 * lands on the success screen rather than over the tap) only when every rule above allows it.
 */
export async function maybeAskForAppReview(moment: AppReviewMoment, now = Date.now()): Promise<AskDecision | 'unavailable'> {
  if (typeof window === 'undefined') return 'not-ios-app'
  const inIosApp = isInIosAppClient()
  const works = inIosApp && storageWorks()
  if (works && readNumber(window.localStorage, FIRST_SEEN_KEY) == null) write(window.localStorage, FIRST_SEEN_KEY, now)

  const decision = decideAppReviewAsk({
    inIosApp,
    now,
    lastAskedAt: works ? readNumber(window.localStorage, LAST_ASKED_KEY) : null,
    firstSeenAt: works ? readNumber(window.localStorage, FIRST_SEEN_KEY) : null,
    errorThisVisit: works ? readNumber(window.sessionStorage, ERROR_KEY) != null : false,
    storageWorks: works,
  })
  if (decision !== 'ask') return decision

  const cap = (window as unknown as { Capacitor?: CapacitorBridge }).Capacitor
  if (!cap || typeof cap.nativePromise !== 'function') return 'unavailable'
  await new Promise((r) => setTimeout(r, ASK_DELAY_MS))
  // An error in the pause (the success screen crashed) still cancels the ask.
  if (readNumber(window.sessionStorage, ERROR_KEY) != null) return 'error-this-visit'
  try {
    await cap.nativePromise(PLUGIN, 'requestReview', { moment })
  } catch {
    return 'unavailable'
  }
  write(window.localStorage, LAST_ASKED_KEY, now)
  return 'ask'
}
