// @vitest-environment jsdom
/**
 * The landing's guest player check: type → pick → the answer, and the suggestion list must NOT reopen
 * over the answer. It did: picking wrote the name into the box, which re-ran the search and reopened
 * the list on top of the result (caught on a phone screenshot, 2026-12-03).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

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
const fetchMock = vi.fn(async (url: unknown, _init?: RequestInit) => ({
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

function renderCheck({ signedIn = false } = {}) {
  const sports = ['NFL', 'NBA', 'NHL', 'MLB']
  render(
    <LandingPlayerCheck
      copy={copy}
      signupHref="/signup?from=alerts"
      signedInHref="/core/players"
      signedIn={signedIn}
      lang="en"
      coveredSports={sports}
      sports={sports.map((code) => ({ code, label: code }))}
    />,
  )
}

describe('guest player check', () => {
  it('keeps suggestions dismissed during debounce and after a pending request', async () => {
    renderCheck()
    const input = screen.getByRole('combobox')
    fireEvent.change(input, { target: { value: 'val' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByRole('listbox')).toBeNull()

    let resolve!: (response: Awaited<ReturnType<typeof defaultFetch>>) => void
    fetchMock.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    fireEvent.change(input, { target: { value: 'vale' } })
    await screen.findByTestId('landing-player-check-searching')
    fireEvent.pointerDown(document.body)
    await act(async () => resolve(await defaultFetch('/api/players/search')))
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('dismisses empty suggestions and clears the active option when leaving the input', async () => {
    renderCheck()
    const input = screen.getByRole('combobox')
    fetchMock.mockImplementationOnce(async () => ({ ok: true, status: 200, json: async () => [] }))
    fireEvent.change(input, { target: { value: 'zzzz' } })
    await screen.findByTestId('landing-player-check-empty')
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    fireEvent.change(input, { target: { value: 'vale' } })
    await screen.findByRole('option', { name: /^Marcus Vale(?!z)/ })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(input.getAttribute('aria-activedescendant')).toBeTruthy()
    fireEvent.blur(input)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(input.hasAttribute('aria-activedescendant')).toBe(false)
  })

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

  it("shows the player page's answer when there is one, and asks for it in this browser's time zone", async () => {
    const answer = { tone: 'none', verdict: 'No game tonight', lines: ['The Boston Celtics play next on Sunday, January 3 at 7:30 PM, at the Miami Heat.'] }
    fetchMock.mockImplementation(async (url: unknown) => ({
      ok: true,
      status: 200,
      json: async () => (String(url).startsWith('/api/players/status') ? { player: rows[0], status: { kind: 'none', designation: null, detail: null, reportedAt: null }, answer } : rows),
    }))
    renderCheck()
    fireEvent.change(screen.getByTestId('landing-player-check-input'), { target: { value: 'vale' } })
    fireEvent.mouseDown(await screen.findByRole('option', { name: /^Marcus Vale(?!z)/ }))
    const result = await screen.findByTestId('landing-player-check-result')
    expect(screen.getByTestId('landing-player-check-verdict').textContent).toBe('No game tonight')
    expect(result.textContent).toContain(answer.lines[0])
    // "No injury report" beside "No game tonight" would be two answers to one question.
    expect(result.textContent).not.toContain(copy.none)
    expect(result.querySelector('.af-lp-card-tag')).toBeNull()
    const calls = fetchMock.mock.calls.map(([url, init]) => [String(url), String(init?.body ?? '')])
    const asked = new URL(calls.filter(([url]) => url.startsWith('/api/players/status')).at(-1)![0], 'http://x').searchParams
    expect(Object.fromEntries(asked)).toEqual({ id: 'p1', lang: 'en', tz: Intl.DateTimeFormat().resolvedOptions().timeZone })
    // The search is counted once, by how it ended: never the name that was typed or the player it found.
    const counted = calls.filter(([url]) => url === '/api/analytics/track').map(([, body]) => body)
    expect(counted).toHaveLength(1)
    expect(JSON.parse(counted[0])).toMatchObject({ event: 'acquisition.player_searched', meta: { page: 'landing', result: 'answered' } })
    expect(counted[0]).not.toMatch(/vale|"p1"/i)
  })

  it('a member’s search is not counted as a visitor’s, and is not told they need no account', async () => {
    renderCheck({ signedIn: true })
    expect(screen.getByTestId('landing-player-check-label').textContent).toBe(copy.placeholder)
    fireEvent.change(screen.getByTestId('landing-player-check-input'), { target: { value: 'vale' } })
    fireEvent.mouseDown(await screen.findByRole('option', { name: /^Marcus Vale(?!z)/ }))
    await screen.findByTestId('landing-player-check-result')
    expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/analytics/track')).toBe(false)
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

  it('scopes the existing search to a selected sport, then can return to all sports', async () => {
    fetchMock.mockImplementation(async (url: unknown) => ({
      ok: true,
      status: 200,
      json: async () => {
        const sport = new URL(String(url), 'https://allfantasy.test').searchParams.get('sport')
        return sport ? rows.filter((row) => row.sport === sport) : rows
      },
    }))
    renderCheck()
    const all = screen.getByRole('button', { name: copy.allSports })
    const baseball = screen.getByRole('button', { name: 'MLB' })
    expect(all.getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(baseball)
    fireEvent.change(screen.getByTestId('landing-player-check-input'), { target: { value: 'marcus' } })
    await screen.findByRole('option', { name: /Marcus Valdez/ })
    expect(baseball.getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByRole('option', { name: /^Marcus Vale(?!z)/ })).toBeNull()
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('sport=MLB')

    fireEvent.click(all)
    await screen.findByRole('option', { name: /^Marcus Vale(?!z)/ })
    expect(all.getAttribute('aria-pressed')).toBe('true')
    expect(String(fetchMock.mock.calls.at(-1)?.[0])).not.toContain('sport=')
  })

  it('ignores an injury lookup that finishes after switching sports', async () => {
    let finishStatus!: (value: Awaited<ReturnType<typeof defaultFetch>>) => void
    const pendingStatus = new Promise<Awaited<ReturnType<typeof defaultFetch>>>((resolve) => {
      finishStatus = resolve
    })
    fetchMock.mockImplementation(async (url: unknown) =>
      String(url).startsWith('/api/players/status')
        ? pendingStatus
        : { ok: true, status: 200, json: async () => rows },
    )
    renderCheck()
    fireEvent.change(screen.getByTestId('landing-player-check-input'), { target: { value: 'vale' } })
    fireEvent.mouseDown(await screen.findByRole('option', { name: /^Marcus Vale(?!z)/ }))
    fireEvent.click(screen.getByRole('button', { name: 'MLB' }))
    await act(async () => finishStatus({ ok: true, status: 200, json: async () => status }))
    expect(screen.queryByTestId('landing-player-check-result')).toBeNull()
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
