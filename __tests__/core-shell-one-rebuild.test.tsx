import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * One change, one rebuild of /core (2026-12-24). The shell's change check, the trade check and the automatic lineup
 * sync each rebuilt the whole page for themselves: coming back to a tab started two at the same instant (measured on
 * production, 67 s each), and a synced lineup was rebuilt twice, once by the sync and again by the next check.
 */

const nav = vi.hoisted(() => ({ router: { push: () => {}, replace: () => {}, prefetch: () => {}, refresh: vi.fn() } }))
vi.mock('@/lib/core-app/deployGuard', () => ({
  primeDeployBaseline: () => Promise.resolve(),
  canRefreshInBackground: () => Promise.resolve(true),
  refreshInBackground: (fn: () => void) => Promise.resolve().then(fn),
  isNewVersionReady: () => false,
  subscribeNewVersionReady: () => () => {},
}))
vi.mock('next/navigation', () => ({ useRouter: () => nav.router, usePathname: () => '/core', useSearchParams: () => new URLSearchParams() }))
vi.mock('@/components/core-app/comms/CommsDock', () => ({ default: () => null }))
vi.mock('@/components/core-app/SyncNowButton', () => ({ default: () => null }))
vi.mock('@/components/core-app/GeoRestrictionNotice', () => ({ GeoRestrictionNotice: () => null }))
vi.mock('@/components/core-app/AfCrest', () => ({ AfCrest: () => null }))
vi.mock('@/components/MiniPlayerImg', () => ({ default: () => null }))

import AfCoreShell from '@/components/core-app/AfCoreShell'
import CoreTradeRefresh from '@/components/core-app/CoreTradeRefresh'
import { SCREEN_WAIT_LIMIT_MS, resetScreenLoads, trackScreen } from '@/lib/core-app/screenLoads'

const server = { league: 'v1', trade: 't1', refreshed: 0, tradeDelay: 0 }
const later = (ms: number) => new Promise((r) => setTimeout(r, ms))
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
const fetchMock = vi.fn(async (input: unknown) => {
  const url = String(input)
  if (url.includes('/api/core/league-version')) return json({ version: server.league })
  if (url.includes('/api/core/trade-version')) {
    const version = server.trade
    await later(server.tradeDelay)
    return json({ version })
  }
  if (url.includes('/refresh-lineups')) {
    if (server.refreshed > 0) server.league = 'synced'
    return json({ total: 3, remaining: 0, refreshed: server.refreshed, unchanged: 3 - server.refreshed })
  }
  return json({})
})
const calls = (part: string) => fetchMock.mock.calls.filter(([u]) => String(u).includes(part)).length
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const comeBack = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(0) })

function Home({ league = null, liveGames = 0 }: { league?: string | null; liveGames?: number }) {
  return (
    <AfCoreShell active="home" selectedLeagueId={league} liveGameCount={liveGames} leagues={[{ id: 'l1', name: 'Dynasty Warriors', platform: 'sleeper', mark: 'DW' }] as never} syncAge={{ label: 'just now', stale: false }} syncEligibleCount={0} gameDayActive>
      <CoreTradeRefresh />
    </AfCoreShell>
  )
}

let hour = 0
beforeEach(() => {
  vi.useFakeTimers()
  // Each test in an hour of its own: the page remembers when it was last rebuilt (routeRefreshClaim.ts), and the test
  // before this one ran on the same fake minutes.
  vi.setSystemTime(new Date(2027, 0, 1, (hour += 1)))
  window.sessionStorage.clear()
  resetScreenLoads()
  nav.router.refresh.mockClear()
  fetchMock.mockClear()
  Object.assign(server, { league: 'v1', trade: 't1', refreshed: 0, tradeDelay: 0 })
  vi.stubGlobal('fetch', fetchMock)
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('one change, one rebuild', () => {
  it('coming back to a new trade that also moved a lineup rebuilds once', async () => {
    render(<Home />)
    await tick(12_000)
    Object.assign(server, { league: 'v2', trade: 't2' })
    await comeBack()
    await tick(60_000)
    expect(nav.router.refresh).toHaveBeenCalledTimes(1)
  })

  it('also when one of the two checks answers late', async () => {
    render(<Home />)
    await tick(12_000)
    Object.assign(server, { league: 'v2', trade: 't2', tradeDelay: 1_500 })
    await comeBack()
    await tick(60_000)
    expect(nav.router.refresh).toHaveBeenCalledTimes(1)
  })

  it('a second change after that still rebuilds', async () => {
    render(<Home />)
    await tick(12_000)
    Object.assign(server, { league: 'v2', trade: 't2' })
    await comeBack()
    await tick(10_000)
    server.trade = 't3'
    await tick(6_000)
    expect(nav.router.refresh).toHaveBeenCalledTimes(2)
  })

  it('a synced lineup rebuilds the page once, not again on the next check', async () => {
    server.refreshed = 1
    render(<Home />)
    await tick(5_000)
    expect(calls('/refresh-lineups')).toBe(1)
    expect(nav.router.refresh).toHaveBeenCalledTimes(1)
    await tick(60_000)
    expect(nav.router.refresh).toHaveBeenCalledTimes(1)
  })

  it('a sync that moved nothing does not rebuild', async () => {
    render(<Home />)
    await tick(60_000)
    expect(calls('/refresh-lineups')).toBe(1)
    expect(nav.router.refresh).not.toHaveBeenCalled()
  })

  /*
   * Opening a league starts its lineup sync, and on production the sync often answered while the league was still
   * streaming in: the page was asked for again, side by side, and the reader waited for both (2027-01-01).
   */
  async function openLeagueWhileItStreams() {
    const view = render(<Home />)
    await tick(5_000) // the account-wide sync, which moves nothing
    server.refreshed = 1
    const arrived = trackScreen({ key: '/core?league=l1', whole: false })
    view.rerender(<Home league="l1" />)
    await tick(6_000)
    expect(calls('/refresh-lineups')).toBe(2)
    return { ...view, arrived }
  }

  it('🛑 a lineup synced while its league is still arriving waits for the league, then rebuilds once', async () => {
    const { arrived } = await openLeagueWhileItStreams()
    expect(nav.router.refresh, 'asked for the page a second time while the first was on its way').not.toHaveBeenCalled()
    await act(async () => { arrived(null) })
    await tick(1_000)
    expect(nav.router.refresh).toHaveBeenCalledTimes(1)
    await tick(60_000)
    expect(nav.router.refresh, 'the next check rebuilt for the same lineup again').toHaveBeenCalledTimes(1)
  })

  it('🛑 the league landing with live games does not lose that rebuild', async () => {
    const { arrived, rerender } = await openLeagueWhileItStreams()
    rerender(<Home league="l1" liveGames={3} />) // published by the screen as it lands; restarts the change check
    await tick(1_000)
    expect(nav.router.refresh).not.toHaveBeenCalled()
    await act(async () => { arrived(null) })
    await tick(1_000)
    expect(nav.router.refresh).toHaveBeenCalledTimes(1)
  })

  it('a league that never finishes arriving still gets its new lineup', async () => {
    await openLeagueWhileItStreams()
    await tick(SCREEN_WAIT_LIMIT_MS)
    expect(nav.router.refresh).toHaveBeenCalledTimes(1)
  })

  it('leaving the page while waiting rebuilds nothing', async () => {
    const { arrived, unmount } = await openLeagueWhileItStreams()
    unmount()
    await act(async () => { arrived(null) })
    await tick(5_000)
    expect(nav.router.refresh).not.toHaveBeenCalled()
  })

  it('the automatic sync does not start while the page is still arriving', async () => {
    const ready = vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive')
    render(<Home />)
    await tick(30_000)
    expect(calls('/refresh-lineups')).toBe(0)
    window.dispatchEvent(new Event('load'))
    await tick(3_000)
    expect(calls('/refresh-lineups')).toBe(1)
    ready.mockRestore()
  })
})
