/** The import screen for an account that may use Yahoo while it is coming soon for everyone else. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'

/* Yahoo is live, so these run against the config with it switched off: closing it must still close it all. */
vi.mock('@/lib/league-import/provider-ui-config', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/league-import/provider-ui-config')>()
  real.IMPORT_PROVIDER_UI_OPTIONS.find((o) => o.provider === 'yahoo')!.available = false
  return real
})
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/import',
}))

import { ImportV4 } from '@/components/core-app/screens/ImportV4'

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn(async (input: unknown) =>
    String(input).includes('/import/discover')
      ? new Response(JSON.stringify({ leagues: [{ sourceId: '461.l.777', name: 'Gridiron', season: '2026', sport: 'NFL', teamCount: 12 }] }), { status: 200 })
      : new Response('{}', { status: 200 }),
  )
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

const discoverCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).includes('/import/discover'))

describe('Yahoo on the import screen', () => {
  it('lists the connected account’s leagues for a preview account', async () => {
    render(<ImportV4 defaultProvider="yahoo" yahooConnected yahooOpen />)
    await waitFor(() => expect(discoverCalls()).toHaveLength(1))
    expect(await screen.findByText('Gridiron')).toBeTruthy()
    expect(screen.queryByText(/Yahoo import is coming soon/)).toBeNull()
  })

  it('stays coming soon for everyone else, and looks nothing up', async () => {
    render(<ImportV4 defaultProvider="yahoo" yahooConnected />)
    expect((await screen.findAllByText(/Yahoo import is coming soon/)).length).toBeGreaterThan(0)
    expect(discoverCalls()).toHaveLength(0)
  })
})

describe('Yahoo’s other sports on the import screen', () => {
  it('asks for every sport, and says how to paste one only to an account that may import it', async () => {
    const { unmount } = render(<ImportV4 defaultProvider="yahoo" yahooOpen yahooAllSports />)
    expect(await screen.findByText(/For basketball, baseball or hockey, paste the whole link/)).toBeTruthy()
    await waitFor(() => expect(discoverCalls().length).toBeGreaterThan(0))
    expect(JSON.parse(String((discoverCalls()[0]![1] as RequestInit).body))).toMatchObject({ provider: 'yahoo', sport: 'all' })
    unmount()
    render(<ImportV4 defaultProvider="yahoo" yahooOpen />)
    expect(await screen.findByText(/A bare number is read as football\. For basketball, paste the whole link/)).toBeTruthy()
    expect(screen.queryByText(/baseball or hockey/)).toBeNull()
  })
})
