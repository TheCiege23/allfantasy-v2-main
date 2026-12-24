import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AFTER_NAVIGATION_MS } from '@/lib/core-app/afterPageLoad'
import { resetScreenLoads, screenRequest, trackScreen } from '@/lib/core-app/screenLoads'

const router = vi.hoisted(() => ({ prefetch: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => router }))

import { HomePrefetch } from '@/components/core-app/home/HomeClientEffects'

const TARGETS = ['/core/my-team?league=L1', '/core?league=L1', '/core/notifications']
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
/** The router asking the server for a screen; call the result when the last of it has arrived. */
const loading = (href: string) => trackScreen(screenRequest(href, { headers: { rsc: '1' } }))
const asked = () => router.prefetch.mock.calls.map(([href]) => href)

beforeEach(() => {
  vi.useFakeTimers()
  router.prefetch.mockReset()
  vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete')
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); resetScreenLoads() })

describe('HomePrefetch', () => {
  it('warms nothing while the home it sits on is still arriving', async () => {
    const done = loading('/core')
    render(<HomePrefetch targets={TARGETS} />)
    await wait(20_000)
    expect(asked()).toEqual([])
    done(null)
    await wait(1_000)
    expect(asked()).toEqual(TARGETS.slice(0, 1))
  })

  it('warms the next screen only once the one before it has been rendered', async () => {
    let done = (_: Response | null) => {}
    router.prefetch.mockImplementation((href: string) => { done = loading(href) as typeof done })
    render(<HomePrefetch targets={TARGETS} />)
    await wait(AFTER_NAVIGATION_MS)
    expect(asked()).toEqual(TARGETS.slice(0, 1))
    await wait(15_000)
    expect(asked()).toEqual(TARGETS.slice(0, 1))
    done(null)
    await wait(AFTER_NAVIGATION_MS)
    expect(asked()).toEqual(TARGETS.slice(0, 2))
  })

  it('warms every target in order when nothing else is loading', async () => {
    render(<HomePrefetch targets={[...TARGETS, 'https://elsewhere.example/']} />)
    await wait(AFTER_NAVIGATION_MS * 5)
    expect(asked()).toEqual(TARGETS)
  })

  it('stops when the reader leaves the home, and never warms from a hidden tab', async () => {
    const view = render(<HomePrefetch targets={TARGETS} />)
    await wait(AFTER_NAVIGATION_MS)
    view.unmount()
    await wait(60_000)
    expect(asked()).toEqual(TARGETS.slice(0, 1))

    router.prefetch.mockReset()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    render(<HomePrefetch targets={TARGETS} />)
    await wait(60_000)
    expect(asked()).toEqual([])
  })
})
