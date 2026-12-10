// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const m = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('next/navigation', () => ({ usePathname: () => '/zombie/lg1', useParams: () => ({ leagueId: 'lg1' }) }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useLanguage: () => ({ t: (k: string) => k, tInterpolate: (k: string) => k }),
  useOptionalLanguage: () => ({ language: 'en' }),
}))
vi.mock('@/components/league/LeagueFormatFaqLink', () => ({ LeagueFormatFaqLink: () => null }))

import ZombieLeagueShell from '@/app/zombie/[leagueId]/ZombieLeagueShell'
import ZombieStandingsPage from '@/app/zombie/[leagueId]/standings/page'

const json = (data: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => data })
const league = (withTeam: boolean) => ({
  league: {
    name: 'Beta 2', currentWeek: 5, status: 'active', counts: { alive: 10, horde: 9 },
    teams: [
      { rosterId: 'r1', status: 'Survivor', wins: 3, losses: 1, pointsFor: 512, fantasyTeamName: 'Alpha', displayName: 'a', heldItems: [{ itemType: 'serum' }, { itemType: 'serum' }, { itemType: 'weapon_gun' }] },
      { rosterId: 'r2', status: 'Zombie', wins: 1, losses: 3, pointsFor: 401, fantasyTeamName: 'Bravo', displayName: 'b', heldItems: [] },
    ],
  },
  myTeam: withTeam ? { rosterId: 'r1' } : null,
})
const notices = [
  { id: 'n1', kind: 'taken', itemType: 'weapon_gun', reason: 'loot', otherTeamName: 'Bravo', week: 4 },
  { id: 'n2', kind: 'award', itemType: 'serum', reason: 'weekly_high_score', otherTeamName: null, week: 4 },
]

function route(withTeam: boolean, unseen: unknown[]) {
  m.fetch.mockImplementation((url: string, init?: RequestInit) => {
    if (init?.method === 'POST') return json({ ok: true })
    if (url.includes('/api/zombie/inventory') && url.includes('notices=1')) return json({ notices: unseen })
    if (url.includes('/api/zombie/league')) return json(league(withTeam))
    return json({})
  })
}

describe('item award pop-up mounted on real league pages', () => {
  beforeEach(() => { m.fetch.mockReset(); vi.stubGlobal('fetch', m.fetch) })
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })

  it('shows the loot notice with item art on any league page, steps through, and marks seen once', async () => {
    route(true, notices)
    render(<ZombieLeagueShell leagueId="lg1"><p>page body</p></ZombieLeagueShell>)
    const toast = await screen.findByTestId('zombie-item-award-toast')
    expect(toast.textContent).toContain('Loot!')
    const art = toast.querySelector('img') as HTMLImageElement
    expect(art.getAttribute('src')).toBe('/zombie/art/v2/item_gun-256.webp')
    fireEvent.click(screen.getByRole('button', { name: /Next/ }))
    expect(screen.getByTestId('zombie-item-award-toast').textContent).toContain('Item earned')
    fireEvent.click(screen.getByRole('button', { name: 'Nice!' }))
    await waitFor(() => expect(screen.queryByTestId('zombie-item-award-toast')).toBeNull())
    const post = m.fetch.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST')!
    expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ leagueId: 'lg1', noticeIds: ['n1', 'n2'] })
    expect(screen.getByTestId('zombie-shell-main').className).toContain('zombie-themed-bg')
  })

  it('shows a greyed "Item lost" notice to the manager who lost the item', async () => {
    route(true, [{ id: 'n3', kind: 'lost', itemType: 'weapon_gun', reason: 'loot', otherTeamName: 'Alpha', week: 4 }])
    render(<ZombieLeagueShell leagueId="lg1"><p /></ZombieLeagueShell>)
    const toast = await screen.findByTestId('zombie-item-award-toast')
    expect(toast.textContent).toContain('Item lost')
    expect(toast.querySelector('img')!.className).toContain('grayscale')
  })

  it('never fetches notices for viewers without a team, and shows nothing once seen', async () => {
    route(false, notices)
    render(<ZombieLeagueShell leagueId="lg1"><p /></ZombieLeagueShell>)
    await waitFor(() => expect(m.fetch).toHaveBeenCalled())
    expect(m.fetch.mock.calls.some(([u]) => String(u).includes('notices=1'))).toBe(false)
    cleanup()
    route(true, [])
    render(<ZombieLeagueShell leagueId="lg1"><p /></ZombieLeagueShell>)
    await waitFor(() => expect(m.fetch.mock.calls.some(([u]) => String(u).includes('notices=1'))).toBe(true))
    expect(screen.queryByTestId('zombie-item-award-toast')).toBeNull()
  })

  it('standings rows carry item chips with art', async () => {
    route(true, [])
    render(<ZombieStandingsPage />)
    const chips = await screen.findByTestId('zombie-item-chips')
    const srcs = [...chips.querySelectorAll('img')].map((i) => i.getAttribute('src'))
    expect(srcs).toEqual(['/zombie/art/v2/item_serum-64.webp', '/zombie/art/v2/item_gun-64.webp'])
    expect(chips.textContent).toContain('2')
  })
})
