import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MIN_INSTALL_AGE_MS,
  REVIEW_INTERVAL_MS,
  decideAppReviewAsk,
  maybeAskForAppReview,
  noteAppError,
} from '@/lib/platform/appReviewPrompt'

const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 AllFantasyiOS/1.1 AFIAP/1'
const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 12)

describe('decideAppReviewAsk', () => {
  const base = { inIosApp: true, now: NOW, lastAskedAt: null, firstSeenAt: NOW - 10 * DAY, errorThisVisit: false, storageWorks: true }

  it('asks an established iOS user who has never been asked', () => {
    expect(decideAppReviewAsk(base)).toBe('ask')
  })
  it('never outside the iOS app', () => {
    expect(decideAppReviewAsk({ ...base, inIosApp: false })).toBe('not-ios-app')
  })
  it('never after an error in this visit', () => {
    expect(decideAppReviewAsk({ ...base, errorThisVisit: true })).toBe('error-this-visit')
  })
  it('at most once every 60 days', () => {
    expect(decideAppReviewAsk({ ...base, lastAskedAt: NOW - REVIEW_INTERVAL_MS + DAY })).toBe('too-soon')
    expect(decideAppReviewAsk({ ...base, lastAskedAt: NOW - REVIEW_INTERVAL_MS })).toBe('ask')
  })
  it('not on a new install', () => {
    expect(decideAppReviewAsk({ ...base, firstSeenAt: NOW - MIN_INSTALL_AGE_MS + DAY })).toBe('new-install')
    expect(decideAppReviewAsk({ ...base, firstSeenAt: null })).toBe('new-install')
  })
  it('never without storage, since the 60-day cap could not hold', () => {
    expect(decideAppReviewAsk({ ...base, storageWorks: false })).toBe('no-storage')
  })
})

describe('maybeAskForAppReview', () => {
  const nativePromise = vi.fn(async () => ({ requested: true }))
  let uaSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.useFakeTimers()
    window.localStorage.clear()
    window.sessionStorage.clear()
    nativePromise.mockClear()
    ;(window as unknown as { Capacitor?: unknown }).Capacitor = { nativePromise }
    uaSpy = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(IOS_UA)
  })
  afterEach(() => {
    vi.useRealTimers()
    uaSpy.mockRestore()
    delete (window as unknown as { Capacitor?: unknown }).Capacitor
  })

  async function run(at: number) {
    const p = maybeAskForAppReview('trade_accepted', at)
    await vi.runAllTimersAsync()
    return p
  }

  it('starts the clock on the first moment, asks once the install is established, then waits 60 days', async () => {
    expect(await run(NOW)).toBe('new-install')
    expect(nativePromise).not.toHaveBeenCalled()

    expect(await run(NOW + 5 * DAY)).toBe('ask')
    expect(nativePromise).toHaveBeenCalledWith('AppReview', 'requestReview', { moment: 'trade_accepted' })

    expect(await run(NOW + 30 * DAY)).toBe('too-soon')
    expect(nativePromise).toHaveBeenCalledTimes(1)

    expect(await run(NOW + 5 * DAY + REVIEW_INTERVAL_MS)).toBe('ask')
    expect(nativePromise).toHaveBeenCalledTimes(2)
  })

  it('does not ask in a visit that had an error', async () => {
    await run(NOW)
    noteAppError()
    expect(await run(NOW + 5 * DAY)).toBe('error-this-visit')
    expect(nativePromise).not.toHaveBeenCalled()
  })

  it('hears an uncaught error without being told', async () => {
    await run(NOW)
    window.dispatchEvent(new Event('error'))
    expect(await run(NOW + 5 * DAY)).toBe('error-this-visit')
    expect(nativePromise).not.toHaveBeenCalled()
  })

  it('does nothing in a browser', async () => {
    uaSpy.mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1')
    expect(await run(NOW + 5 * DAY)).toBe('not-ios-app')
    expect(nativePromise).not.toHaveBeenCalled()
  })

  it('an app build without the plugin does not use up the 60 days', async () => {
    await run(NOW)
    nativePromise.mockRejectedValueOnce(new Error('plugin not implemented'))
    expect(await run(NOW + 5 * DAY)).toBe('unavailable')
    expect(await run(NOW + 6 * DAY)).toBe('ask')
  })
})
