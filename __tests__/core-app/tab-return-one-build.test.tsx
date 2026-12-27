import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Coming back to a tab builds the page once (2026-12-27). Several things notice the return at the same moment: the
 * visibility event, a timer that fell due while the tab was hidden, a reload onto a new version. Each used to ask the
 * server for the whole page. The deploy guard and the screen counter here are the real ones.
 */

const nav = vi.hoisted(() => ({ router: { push: () => {}, replace: () => {}, prefetch: () => {}, refresh: vi.fn() } }))
vi.mock('next/navigation', () => ({ useRouter: () => nav.router, usePathname: () => '/core', useSearchParams: () => new URLSearchParams() }))
vi.mock('@/components/core-app/comms/CommsDock', () => ({ default: () => null }))
vi.mock('@/components/core-app/SyncNowButton', () => ({ default: () => null }))
vi.mock('@/components/core-app/GeoRestrictionNotice', () => ({ GeoRestrictionNotice: () => null }))
vi.mock('@/components/core-app/AfCrest', () => ({ AfCrest: () => null }))
vi.mock('@/components/MiniPlayerImg', () => ({ default: () => null }))

import AfCoreShell from '@/components/core-app/AfCoreShell'
import { MatchupPulseRefresh } from '@/components/core-app/MatchupPulseRefresh'
import { claimRouteRefresh } from '@/components/core-app/routeRefreshClaim'
import RefreshBracketStandings from '@/components/brackets/RefreshBracketStandings'
import { useLeaguePageRefresh } from '@/components/league/useLeaguePageRefresh'
import { __resetDeployGuardForTests, holdRefreshesDuring, markPageReloading } from '@/lib/core-app/deployGuard'
import { resetScreenLoads, trackScreen } from '@/lib/core-app/screenLoads'

const server = { league: 'v1' }
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
const fetchMock = vi.fn(async (input: unknown) => {
  const url = String(input)
  // The deploy check takes a moment, as it does on the network: everything that noticed the return waits on it.
  if (url.includes('/api/af-debug/sha')) {
    await new Promise((r) => setTimeout(r, 200))
    return json({ deploymentId: 'd1', buildId: 'b1' })
  }
  if (url.includes('/api/core/league-version')) return json({ version: server.league })
  return json({})
})
const refresh = nav.router.refresh
const see = (state: 'visible' | 'hidden') =>
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const back = async () => {
  see('visible')
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
}

beforeEach(() => {
  vi.useFakeTimers()
  window.sessionStorage.clear()
  __resetDeployGuardForTests()
  resetScreenLoads()
  refresh.mockClear()
  server.league = 'v1'
  vi.stubGlobal('fetch', fetchMock)
  see('visible')
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('a timer that fell due while the tab was hidden', () => {
  it.each([
    ['the matchup screens', 20_000, () => <MatchupPulseRefresh inPlay />],
    ['the bracket standings', 30_000, () => <RefreshBracketStandings />],
  ])('%s: the return and the timer build the page once, and the next beat still works', async (_name, period, screen) => {
    render(screen())
    see('hidden')
    await tick(period * 4 - 1)
    expect(refresh).not.toHaveBeenCalled()
    await back()
    await tick(1) // the timer, while the deploy check is still out
    await tick(1_000)
    expect(refresh).toHaveBeenCalledTimes(1)
    await tick(period + 1_000) // a refresh restarts the matchup timer, and the check takes a moment
    expect(refresh).toHaveBeenCalledTimes(2)
  })
})

describe('the core pages, back after an update went live', () => {
  const Shell = () => (
    <AfCoreShell active="home" leagues={[{ id: 'l1', name: 'Dynasty Warriors', platform: 'sleeper', mark: 'DW' }] as never} syncAge={{ label: 'just now', stale: false }} syncEligibleCount={0} gameDayActive />
  )
  async function comeBackWhile(reloads: boolean) {
    render(<Shell />)
    await tick(12_000)
    server.league = 'v2'
    let decide = () => {}
    holdRefreshesDuring(new Promise<void>((done) => { decide = done }))
    await back()
    await tick(2_000)
    expect(refresh).not.toHaveBeenCalled()
    if (reloads) markPageReloading()
    decide()
    await tick(5_000)
  }

  it('does not also refresh a page that is reloading', async () => {
    await comeBackWhile(true)
    expect(refresh).not.toHaveBeenCalled()
  })

  it('refreshes once when there is nothing to reload onto', async () => {
    await comeBackWhile(false)
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})

describe('the league page', () => {
  const open = (platform = 'allfantasy') => renderHook(() => useLeaguePageRefresh({ leagueId: 'L1', platform, router: nav.router }))
  const focus = () => act(async () => { window.dispatchEvent(new Event('focus')) })

  it('focus and visibility together refresh once', async () => {
    open('sleeper')
    await back()
    await focus()
    await tick(2_000)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('leaves a page that is already on its way alone, and refreshes again once it has arrived', async () => {
    open()
    const arrived = trackScreen({ key: '/league/L1?view=team', whole: false })
    await focus()
    await tick(2_000)
    expect(refresh).not.toHaveBeenCalled()
    arrived(null)
    await tick(30_000)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('a page that never finishes does not stop it for good', async () => {
    open('sleeper')
    trackScreen({ key: '/league/L1', whole: false })
    await tick(61_000)
    await focus()
    await tick(2_000)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('a save always refreshes, even then', async () => {
    open()
    trackScreen({ key: '/league/L1', whole: false })
    await act(async () => { window.dispatchEvent(new CustomEvent('af:league-settings-saved', { detail: { leagueId: 'L1' } })) })
    await tick(2_000)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('its timer stands down while a matchup screen polls its own scores', async () => {
    open()
    const release = claimRouteRefresh()
    await tick(62_000)
    expect(refresh).not.toHaveBeenCalled()
    release()
    await tick(31_000)
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})
