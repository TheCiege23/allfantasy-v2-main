import React from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * One open, one page load (2026-12-24). Every open of the home sent `POST /api/user/time-context` first, which counted
 * as a change the reader had made, so the page they were ALREADY loading was loaded a second time beside it: 15 s for
 * two, 6 s for the one time it was asked for once.
 */
const nav = vi.hoisted(() => ({ path: '/' as string | null, search: '', refresh: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: nav.refresh }),
  usePathname: () => nav.path,
  useSearchParams: () => new URLSearchParams(nav.search),
}))
vi.mock('@/lib/core-app/deployGuard', () => ({
  refreshInBackground: (fn: () => void) => { fn(); return Promise.resolve() },
}))

import { RouterCacheFreshness, __resetRouterCacheFreshnessForTests, isAppWrite, writeCount } from '@/components/shell/RouterCacheFreshness'

const tree = (marker?: string) => encodeURIComponent(JSON.stringify(marker ? ['', {}, null, marker] : ['', {}]))
let reply: () => Response
beforeEach(() => {
  __resetRouterCacheFreshnessForTests()
  nav.path = '/'
  nav.search = ''
  nav.refresh.mockReset()
  reply = () => new Response('{}')
  vi.stubGlobal('fetch', vi.fn(async () => reply()))
})
afterEach(() => { cleanup(); __resetRouterCacheFreshnessForTests(); vi.unstubAllGlobals() })

const write = (url = '/api/leagues/import/commit') => act(async () => { await window.fetch(url, { method: 'POST' }) })
/** What the Next router sends for a screen it does not have: `RSC: 1`, and no prefetch header. */
const ask = (url: string, headers: Record<string, string> = {}) =>
  act(async () => {
    await window.fetch(new URL(`${url}${url.includes('?') ? '&' : '?'}_rsc=abc12`, window.location.origin), {
      headers: { rsc: '1', 'next-router-state-tree': tree(), ...headers },
    })
  })

function mount() {
  const { rerender } = render(<RouterCacheFreshness />)
  return (path: string | null, search = '') => {
    nav.path = path
    nav.search = search
    act(() => rerender(<RouterCacheFreshness />))
  }
}

describe('the watch is on before any page can ask for a screen', () => {
  /*
   * 🛑 The iOS app opens on /app-start, whose effect asks the router for /core before the shell's own effects run. With
   * the watch switched on in an effect, that request was missed: the home counted as finished 3-5 s into a 20 s load.
   */
  it('counts the home the launch screen asks for', async () => {
    vi.resetModules()
    let body!: ReadableStreamDefaultController<Uint8Array>
    reply = () => new Response(new ReadableStream<Uint8Array>({ start: (c) => { body = c } }))
    const shell = await import('@/components/shell/RouterCacheFreshness')
    const { whenScreensLoaded } = await import('@/lib/core-app/screenLoads')
    function LaunchScreen() {
      React.useEffect(() => { void window.fetch('/core?from=app-start&_rsc=a1', { headers: { rsc: '1' } }) }, [])
      return null
    }
    await act(async () => { render(<><LaunchScreen /><shell.RouterCacheFreshness /></>) })
    const afterwards = vi.fn()
    whenScreensLoaded(afterwards)
    expect(afterwards).not.toHaveBeenCalled()
    await act(async () => { body.close() })
    await vi.waitFor(() => expect(afterwards).toHaveBeenCalledTimes(1))
    shell.__resetRouterCacheFreshnessForTests()
  })
})

describe('a screen fetched after the change is not fetched again', () => {
  it('opening the app after a change loads the home once', async () => {
    const go = mount()
    await write()
    await ask('/core?league=L1')
    go('/core', 'league=L1')
    expect(nav.refresh).not.toHaveBeenCalled()
  })

  it('a home that came from the cache, or was only prefetched, is still corrected', async () => {
    const go = mount()
    await ask('/core')
    await write()
    await ask('/core', { 'next-router-prefetch': '1' })
    go('/core')
    expect(nav.refresh).toHaveBeenCalledTimes(1)
  })

  it('a tab kept from before the change is corrected when you reach it, even after a fresh screen', async () => {
    const go = mount()
    await ask('/core/standings')
    go('/core/standings')
    await ask('/settings')
    go('/settings')
    await write()
    await ask('/core')
    go('/core')
    expect(nav.refresh).not.toHaveBeenCalled()
    go('/core/standings') // the router still holds the copy from before the write
    expect(nav.refresh).toHaveBeenCalledTimes(1)
  })

  it('moving between tabs of one section still refreshes: the frame around them was not fetched again', async () => {
    nav.path = '/core'
    const go = mount()
    await write()
    await ask('/core/standings')
    go('/core/standings')
    expect(nav.refresh).toHaveBeenCalledTimes(1)
  })

  it('a refresh the page did itself after the change counts, and a change after it does not', async () => {
    nav.path = '/core'
    const go = mount()
    await write()
    await ask('/core', { 'next-router-state-tree': tree('refetch') })
    await ask('/core/standings')
    go('/core/standings')
    expect(nav.refresh).not.toHaveBeenCalled()
    await write()
    go('/core')
    expect(nav.refresh).toHaveBeenCalledTimes(1)
  })
})

it('an address the router does not know yet (null) is survived, and the next screen still judged', async () => {
  const go = mount()
  go(null)
  await write()
  await ask('/core')
  go('/core')
  expect(nav.refresh).not.toHaveBeenCalled()
})

describe('posts the app sends by itself are not changes', () => {
  it.each(['/api/user/time-context', '/api/i18n/preference'])('%s', (url) => {
    expect(isAppWrite(url, { method: 'POST' })).toBe(false)
  })

  it('a lineup check counts only when a lineup moved', async () => {
    mount()
    reply = () => new Response('{}', { headers: { 'x-af-unchanged': '1' } })
    await write('/api/core/players/refresh-lineups')
    expect(writeCount()).toBe(0)
    reply = () => new Response('{}')
    await write('/api/core/players/refresh-lineups')
    expect(writeCount()).toBe(1)
  })
})
