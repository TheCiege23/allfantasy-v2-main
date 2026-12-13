/**
 * lib/observability/sentryClientStart.ts: browser Sentry starts after page load instead of before
 * first paint (2026-12-12), without losing errors thrown before it starts.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ capture: vi.fn(), init: vi.fn() }))
vi.mock('@/lib/observability/sentryClientInit', () => ({
  initSentryClient: (dsn: string) => {
    h.init(dsn)
    return { captureException: h.capture }
  },
}))

import {
  MAX_EARLY_ERRORS,
  loadSentryClient,
  resetSentryClientStartForTests,
  startSentryClientWhenIdle,
} from '@/lib/observability/sentryClientStart'

const DSN = 'https://public@o0.ingest.sentry.io/0'
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

/** A window whose load state and idle callback the test controls. */
function fakeWindow(readyState: DocumentReadyState) {
  const target = new EventTarget()
  const idle: Array<() => void> = []
  const win = {
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    document: { readyState },
    requestIdleCallback: (cb: () => void) => {
      idle.push(cb)
      return idle.length
    },
    setTimeout,
  }
  return { win: win as unknown as Window, runIdle: () => idle.splice(0).forEach((cb) => cb()), idle }
}

function errorEvent(error: unknown, message = 'boom'): ErrorEvent {
  return new ErrorEvent('error', { error, message })
}

beforeEach(() => {
  vi.clearAllMocks()
  resetSentryClientStartForTests()
  process.env.NEXT_PUBLIC_SENTRY_DSN = DSN
})
afterEach(() => {
  resetSentryClientStartForTests()
  delete process.env.NEXT_PUBLIC_SENTRY_DSN
})

describe('startSentryClientWhenIdle', () => {
  it('does not start Sentry before the browser is idle, then starts it once', async () => {
    const { win, runIdle } = fakeWindow('complete')
    startSentryClientWhenIdle(win)
    await flush()
    expect(h.init).not.toHaveBeenCalled()

    runIdle()
    await flush()
    expect(h.init).toHaveBeenCalledTimes(1)
    expect(h.init).toHaveBeenCalledWith(DSN)
  })

  it('waits for the page load event when the page is still loading', async () => {
    const { win, idle } = fakeWindow('loading')
    startSentryClientWhenIdle(win)
    expect(idle).toHaveLength(0)
    win.dispatchEvent(new Event('load'))
    expect(idle).toHaveLength(1)
  })

  it('sends errors thrown before it started, once it starts', async () => {
    const { win, runIdle } = fakeWindow('complete')
    startSentryClientWhenIdle(win)
    const early = new Error('before start')
    win.dispatchEvent(errorEvent(early))
    const reason = new Error('rejected before start')
    const rejection = new Event('unhandledrejection') as PromiseRejectionEvent
    Object.defineProperty(rejection, 'reason', { value: reason })
    win.dispatchEvent(rejection)
    // A cross-origin "Script error." carries nothing to send.
    win.dispatchEvent(errorEvent(null, 'Script error.'))

    runIdle()
    await flush()
    expect(h.capture).toHaveBeenCalledTimes(2)
    expect(h.capture).toHaveBeenNthCalledWith(1, early, { tags: { 'af.sentry_start': 'held' } })
    expect(h.capture).toHaveBeenNthCalledWith(2, reason, { tags: { 'af.sentry_start': 'held' } })

    // After the start the SDK's own handlers take over; the early catcher is gone.
    win.dispatchEvent(errorEvent(new Error('after start')))
    await flush()
    expect(h.capture).toHaveBeenCalledTimes(2)
  })

  it(`holds at most ${MAX_EARLY_ERRORS} early errors`, async () => {
    const { win, runIdle } = fakeWindow('complete')
    startSentryClientWhenIdle(win)
    for (let i = 0; i < MAX_EARLY_ERRORS + 5; i++) win.dispatchEvent(errorEvent(new Error(`e${i}`)))
    runIdle()
    await flush()
    expect(h.capture).toHaveBeenCalledTimes(MAX_EARLY_ERRORS)
  })

  it('does nothing without a DSN', async () => {
    delete process.env.NEXT_PUBLIC_SENTRY_DSN
    const { win, idle } = fakeWindow('complete')
    startSentryClientWhenIdle(win)
    expect(idle).toHaveLength(0)
    await expect(loadSentryClient()).resolves.toBeNull()
    expect(h.init).not.toHaveBeenCalled()
  })
})

describe('loadSentryClient', () => {
  it('starts Sentry at once for an error screen, without waiting for idle, and only once', async () => {
    const { win } = fakeWindow('complete')
    startSentryClientWhenIdle(win)
    const [a, b] = await Promise.all([loadSentryClient(), loadSentryClient()])
    expect(a).toBe(b)
    expect(a).not.toBeNull()
    expect(h.init).toHaveBeenCalledTimes(1)
  })
})
