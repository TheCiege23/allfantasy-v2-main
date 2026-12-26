import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The 2026-12-12 crash: close the app, a deploy lands, reopen it → the old build asks for a chunk
 * the new server does not have → error panel. Two defences, each simulated here end to end with
 * the real deployGuard against a fake /api/af-debug/sha:
 *
 *   1. On resume (back after >2 min, or from the back/forward cache) the page reads the version
 *      marker fresh and reloads onto the new deployment before the reader can tap anything.
 *   2. If a stale chunk is requested anyway, the global handler reloads at once — or shows
 *      "AllFantasy updated. Tap to refresh." when a reload would lose music or typing.
 */

const h = vi.hoisted(() => ({
  music: { yt: null as unknown, appleNow: null as unknown },
  pathname: '/core/leagues',
  deployment: 'deploy-A',
  markerOk: true,
  refresh: vi.fn(),
}))

vi.mock('@/components/app-music/musicBus', () => ({ musicBus: { getSnapshot: () => h.music } }))
vi.mock('next/navigation', () => ({ usePathname: () => h.pathname, useRouter: () => ({ refresh: h.refresh }) }))

import { NewVersionReload, RESUME_AFTER_MS } from '@/components/shell/NewVersionReload'
import { ChunkErrorRecovery } from '@/components/shell/ChunkErrorRecovery'
import { AdminLiveRefresh } from '@/components/admin/AdminLiveRefresh'
import { __resetDeployGuardForTests, checkForNewVersionNow } from '@/lib/core-app/deployGuard'
import { __resetChunkRecoveryForTests } from '@/lib/core-app/chunkLoadRecovery'

const reload = vi.fn()
let now = Date.parse('2026-12-12T19:27:00Z')
let visibility: DocumentVisibilityState = 'visible'

function setVisibility(next: DocumentVisibilityState) {
  visibility = next
  document.dispatchEvent(new Event('visibilitychange'))
}

async function flush() {
  for (let i = 0; i < 10; i++) await act(async () => {})
}

beforeEach(() => {
  __resetDeployGuardForTests()
  __resetChunkRecoveryForTests()
  window.sessionStorage.clear()
  reload.mockClear()
  h.refresh.mockClear()
  h.music = { yt: null, appleNow: null }
  h.pathname = '/core/leagues'
  h.deployment = 'deploy-A'
  h.markerOk = true
  visibility = 'visible'
  now = Date.parse('2026-12-12T19:27:00Z')
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
  Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, href: 'http://localhost/core', reload } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      h.markerOk
        ? new Response(JSON.stringify({ deploymentId: h.deployment, buildId: 'af-stable-1' }), { status: 200 })
        : new Response('', { status: 502 }),
    ),
  )
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function bootOnDeployA() {
  render(<NewVersionReload />)
  render(<ChunkErrorRecovery />)
  // The page records the deployment it booted on (what AfCoreShell's pollers do at mount).
  await act(async () => {
    await checkForNewVersionNow({ retryDelaysMs: [0] })
  })
}

describe('reopening the app after a deploy', () => {
  it('reloads during the resume when the deployment changed', async () => {
    await bootOnDeployA()
    setVisibility('hidden')
    // The app sits closed; JavaScript does not run, so nothing notices the deploy.
    h.deployment = 'deploy-B'
    now += 18 * 60 * 1000
    setVisibility('visible')
    await flush()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does nothing on resume when nothing was deployed', async () => {
    await bootOnDeployA()
    setVisibility('hidden')
    now += 18 * 60 * 1000
    setVisibility('visible')
    await flush()
    expect(reload).not.toHaveBeenCalled()
  })

  it('a quick app switch (under 2 minutes) does not even check', async () => {
    await bootOnDeployA()
    const fetchMock = vi.mocked(fetch)
    const before = fetchMock.mock.calls.length
    setVisibility('hidden')
    h.deployment = 'deploy-B'
    now += RESUME_AFTER_MS - 1000
    setVisibility('visible')
    await flush()
    expect(fetchMock.mock.calls.length).toBe(before)
    expect(reload).not.toHaveBeenCalled()
  })

  it('a page restored from the back/forward cache checks too', async () => {
    await bootOnDeployA()
    h.deployment = 'deploy-B'
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    await flush()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('in a draft room it shows the update banner instead of reloading', async () => {
    h.pathname = '/draft/abc'
    await bootOnDeployA()
    setVisibility('hidden')
    h.deployment = 'deploy-B'
    now += 10 * 60 * 1000
    setVisibility('visible')
    await flush()
    expect(reload).not.toHaveBeenCalled()
    expect(screen.getByTestId('af-update-banner').textContent).toContain('AllFantasy updated.')
  })
})

/**
 * /admin refreshes itself on the same "tab is back" event that reloads it onto a new deployment. Both
 * used to go ahead, so the server built the page twice at once (2026-12-25: 12.6 s instead of 3-8 s).
 */
describe('reopening a page that also refreshes itself', () => {
  async function bootAdmin() {
    // Mounted first, as on the real page: the reloader arrives in its own chunk.
    render(<AdminLiveRefresh generatedAt={new Date(now).toISOString()} />)
    await bootOnDeployA()
  }

  async function comeBackAfter(ms: number) {
    now += ms
    // A returning tab gets both events.
    setVisibility('visible')
    window.dispatchEvent(new Event('focus'))
    await flush()
  }

  it('🛑 reloads onto the new deployment WITHOUT refreshing the old page as well', async () => {
    await bootAdmin()
    setVisibility('hidden')
    h.deployment = 'deploy-B'
    await comeBackAfter(18 * 60 * 1000)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(h.refresh).not.toHaveBeenCalled()
  })

  it('refreshes once when nothing was deployed', async () => {
    await bootAdmin()
    setVisibility('hidden')
    await comeBackAfter(18 * 60 * 1000)
    expect(reload).not.toHaveBeenCalled()
    expect(h.refresh).toHaveBeenCalledTimes(1)
  })

  it('still refreshes when the reload is held back for music', async () => {
    h.music = { yt: { id: 'x' }, appleNow: null }
    await bootAdmin()
    setVisibility('hidden')
    h.deployment = 'deploy-B'
    await comeBackAfter(18 * 60 * 1000)
    expect(reload).not.toHaveBeenCalled()
    expect(h.refresh).toHaveBeenCalledTimes(1)
  })

  it('still refreshes after a short trip away, when no reload is considered', async () => {
    await bootAdmin()
    setVisibility('hidden')
    h.deployment = 'deploy-B'
    await comeBackAfter(RESUME_AFTER_MS - 1000)
    expect(reload).not.toHaveBeenCalled()
    expect(h.refresh).toHaveBeenCalledTimes(1)
  })
})

describe('a stale chunk requested after a deploy', () => {
  const chunkError = () => Object.assign(new Error('Loading chunk app/core/page-aaa111 failed.'), { name: 'ChunkLoadError' })

  function rejectUnhandled(reason: unknown) {
    const event = new Event('unhandledrejection') as PromiseRejectionEvent
    Object.defineProperty(event, 'reason', { value: reason })
    window.dispatchEvent(event)
  }

  it('reloads at once on an unhandled ChunkLoadError', async () => {
    await bootOnDeployA()
    act(() => rejectUnhandled(chunkError()))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('reloads when a /_next/static script fails to load', async () => {
    await bootOnDeployA()
    const script = document.createElement('script')
    script.src = '/_next/static/chunks/app/core/page-aaa111.js'
    document.head.appendChild(script)
    act(() => {
      script.dispatchEvent(new Event('error'))
    })
    script.remove()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('ignores a third-party script failing', async () => {
    await bootOnDeployA()
    const script = document.createElement('script')
    script.src = 'https://connect.facebook.net/en_US/sdk.js'
    document.head.appendChild(script)
    act(() => {
      script.dispatchEvent(new Event('error'))
    })
    script.remove()
    expect(reload).not.toHaveBeenCalled()
  })

  it('with music loaded: banner, no reload, and the banner button reloads', async () => {
    h.music = { yt: { id: 'x' }, appleNow: null }
    await bootOnDeployA()
    act(() => rejectUnhandled(chunkError()))
    expect(reload).not.toHaveBeenCalled()
    act(() => {
      screen.getByRole('button', { name: 'Tap to refresh' }).click()
    })
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('ignores ordinary errors', async () => {
    await bootOnDeployA()
    act(() => rejectUnhandled(new Error('network down')))
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('a page with no background pollers', () => {
  it('records its boot deployment itself, so a resume can still detect a deploy', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      render(<NewVersionReload />)
      // No checkForNewVersionNow at boot here: only the reloader's own idle-time read.
      await act(async () => {
        vi.advanceTimersByTime(2500)
      })
    } finally {
      vi.useRealTimers()
    }
    await flush()
    setVisibility('hidden')
    h.deployment = 'deploy-B'
    now += 18 * 60 * 1000
    setVisibility('visible')
    await flush()
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
