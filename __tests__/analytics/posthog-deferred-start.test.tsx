// @vitest-environment jsdom
/**
 * PostHog starts after the page has loaded (2026-12-11). posthog-js DROPS every call made before
 * `init`, so the calls made in the meantime are held and replayed. These tests use a stand-in that
 * drops pre-init calls the same way, so a hold that does not work fails here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'

const sent = vi.hoisted(() => [] as Array<[string, unknown[]]>)

/** Like posthog-js: methods on the prototype, and nothing is sent until `init` has run. */
const fake = vi.hoisted(() => {
  class FakePostHog {
    __loaded = false
    init(_token: string, config: { loaded?: (ph: FakePostHog) => void }) {
      this.__loaded = true
      config.loaded?.(this)
    }
    capture(...args: unknown[]) {
      if (this.__loaded) sent.push(['capture', args])
    }
    captureException(...args: unknown[]) {
      if (this.__loaded) sent.push(['captureException', args])
    }
    identify(...args: unknown[]) {
      if (this.__loaded) sent.push(['identify', args])
    }
    register(...args: unknown[]) {
      if (this.__loaded) sent.push(['register', args])
    }
    setPersonProperties(...args: unknown[]) {
      if (this.__loaded) sent.push(['setPersonProperties', args])
    }
    reset(...args: unknown[]) {
      if (this.__loaded) sent.push(['reset', args])
    }
  }
  return { FakePostHog }
})

const client = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('posthog-js', () => {
  client.current = new fake.FakePostHog()
  return { default: client.current }
})
vi.mock('posthog-js/react', () => ({
  PostHogProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'unauthenticated' }) }))

import posthog from 'posthog-js'
import { PHProvider } from '@/components/providers/PostHogProvider'
import { afterPageLoad, holdCallsUntilLoaded, MAX_HELD_CALLS } from '@/lib/analytics/posthogDeferredStart'

function freshClient() {
  return new fake.FakePostHog() as unknown as Parameters<typeof holdCallsUntilLoaded>[0]
}

beforeEach(() => {
  sent.length = 0
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('holdCallsUntilLoaded', () => {
  it('holds calls made before init and replays them in order once restored', () => {
    const ph = freshClient()
    const hold = holdCallsUntilLoaded(ph)
    ph.identify('user-1')
    ph.capture('user_logged_in', { method: 'credentials' })
    expect(hold.size()).toBe(2)
    expect(sent).toEqual([])

    ;(ph as unknown as { __loaded: boolean }).__loaded = true
    hold.restore()
    hold.replay()
    expect(sent).toEqual([
      ['identify', ['user-1']],
      ['capture', ['user_logged_in', { method: 'credentials' }]],
    ])
  })

  it('puts the real prototype methods back', () => {
    const ph = freshClient()
    const hold = holdCallsUntilLoaded(ph)
    expect(Object.prototype.hasOwnProperty.call(ph, 'capture')).toBe(true)
    hold.restore()
    expect(Object.prototype.hasOwnProperty.call(ph, 'capture')).toBe(false)
    expect(ph.capture).toBe(fake.FakePostHog.prototype.capture)
  })

  it('holding the same client twice returns the first hold (Strict Mode runs effects twice)', () => {
    const ph = freshClient()
    const first = holdCallsUntilLoaded(ph)
    const second = holdCallsUntilLoaded(ph)
    expect(second).toBe(first)
    first.restore()
    expect(ph.capture).toBe(fake.FakePostHog.prototype.capture)
  })

  it('stops holding at the cap, so a page where PostHog never loads cannot grow without bound', () => {
    const ph = freshClient()
    const hold = holdCallsUntilLoaded(ph)
    for (let i = 0; i < MAX_HELD_CALLS + 50; i++) ph.capture('e' + i)
    expect(hold.size()).toBe(MAX_HELD_CALLS)
    hold.restore()
  })
})

describe('afterPageLoad', () => {
  it('waits for the load event when the page is still loading, and can be cancelled', () => {
    vi.useFakeTimers()
    const start = vi.fn()
    const readyState = vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading')
    const cancel = afterPageLoad(start)
    vi.advanceTimersByTime(5000)
    expect(start).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('load'))
    vi.advanceTimersByTime(5)
    expect(start).toHaveBeenCalledTimes(1)

    const late = vi.fn()
    const cancelLate = afterPageLoad(late)
    cancelLate()
    window.dispatchEvent(new Event('load'))
    vi.advanceTimersByTime(5)
    expect(late).not.toHaveBeenCalled()
    readyState.mockRestore()
    cancel()
  })
})

describe('PHProvider', () => {
  it('starts PostHog only after load, and an event sent before then still arrives — after the platform label', () => {
    vi.useFakeTimers()
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN', 'phc_test')
    const init = vi.spyOn(posthog, 'init')
    render(<PHProvider>child</PHProvider>)

    // The page has not finished its idle wait yet: nothing has started.
    expect(init).not.toHaveBeenCalled()
    posthog.capture('early_event', { n: 1 })
    expect(sent).toEqual([])

    vi.advanceTimersByTime(10)
    expect(init).toHaveBeenCalledTimes(1)
    expect(sent).toEqual([
      ['register', [{ app_platform: 'web' }]],
      ['capture', ['early_event', { n: 1 }]],
    ])

    // After start, calls go straight through.
    posthog.capture('later_event')
    expect(sent.at(-1)).toEqual(['capture', ['later_event']])
  })
})
