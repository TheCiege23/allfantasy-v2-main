// @vitest-environment jsdom
/**
 * The landing's guest player check: type → pick → the answer, and the suggestion list must NOT reopen
 * over the answer. It did: picking wrote the name into the box, which re-ran the search and reopened
 * the list on top of the result (caught on a phone screenshot, 2026-12-03).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

import { LandingPlayerCheck } from '@/components/core-app/screens/LandingPlayerCheck'
import { getLandingCopy } from '@/lib/i18n/landing-copy'

const copy = getLandingCopy('en', null).hero.check
const rows = [
  { id: 'p1', name: 'Marcus Vale', sport: 'NBA', position: 'G', team: 'BOS' },
  { id: 'p2', name: 'Marcus Valdez', sport: 'MLB', position: 'SS', team: 'SEA' },
]
const status = {
  player: rows[0],
  status: { kind: 'out', designation: 'Out', detail: 'Ankle', reportedAt: '2026-12-03T23:41:00.000Z' },
}
const fetchMock = vi.fn(async (url: unknown) => ({
  ok: true,
  status: 200,
  json: async () => (String(url).startsWith('/api/players/status') ? status : rows),
}))

const defaultFetch = fetchMock.getMockImplementation()!
beforeEach(() => {
  fetchMock.mockClear()
  fetchMock.mockImplementation(defaultFetch)
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderCheck() {
  render(
    <LandingPlayerCheck copy={copy} signupHref="/signup?from=alerts" signedInHref="/core/players" signedIn={false} lang="en" coveredSports={['NFL', 'NBA', 'NHL', 'MLB']} />,
  )
}

describe('guest player check', () => {
  it('picking a player shows his answer, and the list stays closed afterwards', async () => {
    renderCheck()
    fireEvent.change(screen.getByTestId('landing-player-check-input'), { target: { value: 'vale' } })
    const option = await screen.findByRole('option', { name: /^Marcus Vale(?!z)/ })
    fireEvent.mouseDown(option)
    await screen.findByTestId('landing-player-check-result')
    // Wait well past the 250ms debounce: a re-run search would have reopened the list by now.
    await new Promise((r) => setTimeout(r, 600))
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.getByTestId('landing-player-check-result').textContent).toContain(copy.out)
    const searches = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/players/search'))
    expect(searches).toHaveLength(1)
  })

  it('says plainly when the report has namesakes we cannot tell him apart from, with no status tag', async () => {
    fetchMock.mockImplementation(async (url: unknown) => ({
      ok: true,
      status: 200,
      json: async () =>
        String(url).startsWith('/api/players/status')
          ? { player: rows[0], status: { kind: 'unclear', designation: null, detail: null, reportedAt: null } }
          : rows,
    }))
    renderCheck()
    fireEvent.change(screen.getByTestId('landing-player-check-input'), { target: { value: 'vale' } })
    fireEvent.mouseDown(await screen.findByRole('option', { name: /^Marcus Vale(?!z)/ }))
    const result = await screen.findByTestId('landing-player-check-result')
    expect(result.textContent).toContain('There’s injury news for more than one Marcus Vale, and we can’t tell which one is him.')
    expect(result.textContent).not.toContain(copy.none)
    expect(result.querySelector('.af-lp-card-tag')).toBeNull()
  })

  it('the answer ends with the sign-up button, tagged for alerts', async () => {
    renderCheck()
    fireEvent.change(screen.getByTestId('landing-player-check-input'), { target: { value: 'vale' } })
    fireEvent.mouseDown(await screen.findByRole('option', { name: /^Marcus Vale(?!z)/ }))
    const gate = await screen.findByTestId('landing-player-check-gate')
    expect(gate.getAttribute('href')).toBe('/signup?from=alerts')
    expect(gate.textContent).toBe(copy.gateCta)
  })

  it('typing again after a pick searches again', async () => {
    renderCheck()
    const input = screen.getByTestId('landing-player-check-input')
    fireEvent.change(input, { target: { value: 'vale' } })
    fireEvent.mouseDown(await screen.findByRole('option', { name: /^Marcus Vale(?!z)/ }))
    await screen.findByTestId('landing-player-check-result')
    fireEvent.change(input, { target: { value: 'valdez' } })
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeNull())
  })

  it('lists the player we can answer for first, once (production "lebron", 2026-12-03)', async () => {
    const lebron = [
      { id: 'a', name: 'Jordan-Lebron Downey', sport: 'NCAAF', position: 'DL', team: 'New Mexico State University', source: 'rolling_insights' },
      { id: 'b', name: 'LeBron Bond', sport: 'NCAAF', position: 'WR', team: 'Indiana University', source: 'rolling_insights' },
      { id: 'c', name: 'LeBron James', sport: 'NBA', position: 'SF', team: 'Philadelphia 76ers', source: 'thesportsdb' },
      { id: 'd', name: 'LeBron James', sport: 'NBA', position: 'PF', team: 'PHI', source: 'sleeper' },
    ]
    fetchMock.mockImplementationOnce(async () => ({ ok: true, status: 200, json: async () => lebron }))
    renderCheck()
    fireEvent.change(screen.getByTestId('landing-player-check-input'), { target: { value: 'lebron' } })
    const options = await screen.findAllByRole('option')
    expect(options.map((o) => o.querySelector('strong')?.textContent)).toEqual(['LeBron James', 'LeBron Bond', 'Jordan-Lebron Downey'])
    // A pool wider than the six shown, so a covered player sorted past five college names still arrives.
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('limit=25')
  })
})
