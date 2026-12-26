// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

// Next keeps `useSearchParams` in step with history.pushState; so does this stand-in.
vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await import('react')
  const listeners = new Set<() => void>()
  for (const how of ['pushState', 'replaceState'] as const) {
    const original = window.history[how].bind(window.history)
    window.history[how] = (...args: Parameters<History['pushState']>) => {
      original(...args)
      listeners.forEach((l) => l())
    }
  }
  window.addEventListener('popstate', () => listeners.forEach((l) => l()))
  const subscribe = (l: () => void) => {
    listeners.add(l)
    return () => listeners.delete(l)
  }
  return { useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)) }
})
vi.mock('@/lib/landing-analytics', () => ({ trackLandingCtaClick: vi.fn() }))

import { LeagueHealthReport } from '@/components/league-report/LeagueHealthReport'
import { EXAMPLE_REPORT, findingCopy, leagueReportMessages } from '@/lib/i18n/league-report-copy'
import { missingMessages } from '@/lib/i18n/messages'
import { savePressRemembered } from '@/lib/league-report/saveLink'

const LEAGUES = [
  { leagueId: '1000001', name: 'Dynasty Dragons', season: '2026', teams: 12, format: 'dynasty', runs: true },
  { leagueId: '1000002', name: 'Office Pool', season: '2026', teams: 10, format: 'redraft', runs: false },
]
const listOf = (leagues: unknown[]) => ({ ok: true, status: 'ok', username: 'Guap', season: '2026', leagues, leaguesNotShown: 0 })
const REPORT = {
  ok: true,
  report: {
    leagueId: '1000001', leagueName: 'Dynasty Dragons', teams: 12, season: '2026', fromLastSeason: false,
    weeks: { from: 1, to: 15 }, asOf: '2026-12-25T00:00:00Z', level: 'bad',
    findings: [
      { key: 'quiet', level: 'bad', teams: 12, quiet: 3, fromWeek: 10, toWeek: 14 },
      { key: 'trades', level: 'good', teams: 12, trades: 9, tradingTeams: 7 },
    ],
    missing: [{ key: 'returning', reason: 'first_season' }],
  },
}

const fetchMock = vi.fn()
const answers: { list: [number, unknown]; report: [number, unknown] } = { list: [200, null], report: [200, null] }
const sent = (path: string) =>
  fetchMock.mock.calls.filter((c) => c[0] === `/api/league-health/${path}`).map((c) => JSON.parse(c[1].body) as Record<string, unknown>)

function open(address: string, props: Partial<Parameters<typeof LeagueHealthReport>[0]> = {}) {
  window.history.replaceState(null, '', address)
  return render(<LeagueHealthReport lang="en" signedIn={false} {...props} />)
}

beforeEach(() => {
  window.localStorage.clear()
  window.scrollTo = vi.fn() as never
  answers.list = [200, listOf(LEAGUES)]
  answers.report = [200, REPORT]
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (url: string) => {
    const [status, body] = url.endsWith('/leagues') ? answers.list : answers.report
    return { ok: status === 200, status, json: async () => body }
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const type = (value: string) => {
  fireEvent.change(screen.getByLabelText('Sleeper username'), { target: { value } })
  fireEvent.click(screen.getByRole('button', { name: 'Check my league' }))
}

describe('/league-health', () => {
  it('goes username, league, report, with their own leagues first', async () => {
    open('/league-health')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Will your league survive the offseason?')
    expect(fetchMock).not.toHaveBeenCalled()

    type('@Guap')
    await screen.findByRole('heading', { name: 'Pick a league' })
    expect(sent('leagues')).toEqual([{ username: 'Guap', typed: true, website: '', form_rendered_at: expect.any(Number) }])
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Leagues you run', 'Other leagues'])

    fireEvent.click(screen.getByRole('button', { name: /Dynasty Dragons/ }))
    await screen.findByTestId('league-report')
    expect(window.location.search).toBe('?u=Guap&league=1000001')
    expect(screen.getByTestId('league-report-verdict').textContent).toContain('Needs attention')
    expect(screen.getByText('3 of 12 teams have gone quiet')).toBeTruthy()
    // A check that could not run is said, not hidden.
    expect(screen.getByText('What we couldn’t check')).toBeTruthy()
    expect(screen.getByText(/first season on Sleeper/)).toBeTruthy()
    // Picking a league did not read the list again.
    expect(sent('leagues')).toHaveLength(1)
  })

  it('opens the report straight away for someone with one league', async () => {
    answers.list = [200, listOf([LEAGUES[0]])]
    open('/league-health?u=Guap')
    await screen.findByTestId('league-report')
    expect(screen.getByRole('button', { name: /Try another username/ })).toBeTruthy()
  })

  it('counts the homepage form as a typed username and an opened link as not one', async () => {
    open('/league-health?from=home&u=Guap')
    await screen.findByRole('heading', { name: 'Pick a league' })
    expect(sent('leagues')).toEqual([{ username: 'Guap', typed: true, website: '' }])
    // The marker is gone, so a refresh is not a second submission.
    expect(window.location.search).toBe('?u=Guap')
    cleanup()
    fetchMock.mockClear()
    open('/league-health?u=Guap')
    await screen.findByRole('heading', { name: 'Pick a league' })
    expect(sent('leagues')).toEqual([{ username: 'Guap' }])
  })

  it('carries the league and username into sign-up, and remembers who pressed the button', async () => {
    open('/league-health?u=Guap&league=1000001')
    const save = await screen.findByTestId('league-report-save')
    await waitFor(() => expect(screen.getByTestId('league-report-save').getAttribute('href')).toContain('runs'))
    const signup = new URL(save.getAttribute('href')!, 'https://allfantasy.test')
    expect(signup.pathname).toBe('/signup')
    const next = [...signup.searchParams.values()].find((v) => v.startsWith('/league-health/save'))
    expect(next).toBe('/league-health/save?u=Guap&league=1000001&runs=1')
    expect(screen.getByTestId('league-report-alerts').getAttribute('href')).toContain('alerts')

    expect(savePressRemembered('1000001')).toBe(false)
    save.addEventListener('click', (e) => e.preventDefault())
    fireEvent.click(save)
    expect(savePressRemembered('1000001')).toBe(true)
    expect(savePressRemembered('1000002')).toBe(false)
  })

  it('does not offer lineup alerts for a best ball league', async () => {
    answers.report = [200, { ok: true, report: { ...REPORT.report, missing: [{ key: 'lineups', reason: 'best_ball' }] } }]
    open('/league-health?u=Guap&league=1000001')
    await screen.findByTestId('league-report-save')
    expect(screen.queryByTestId('league-report-alerts')).toBeNull()
  })

  it('skips sign-up for someone already signed in', async () => {
    open('/league-health?u=Guap&league=1000001', { signedIn: true })
    const save = await screen.findByTestId('league-report-save')
    expect(save.getAttribute('href')).toMatch(/^\/league-health\/save\?/)
    expect(screen.queryByText('Sign in')).toBeNull()
  })

  it('refuses a team name before asking Sleeper', async () => {
    open('/league-health')
    type('My Team Name!')
    expect((await screen.findByRole('alert')).textContent).toContain('Your team name won’t work')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['not found', [404, { error: 'NOT_FOUND' }], /can’t find “Guap” on Sleeper/],
    ['no leagues', [200, listOf([])], /no fantasy football leagues on Sleeper for 2026/],
    ['Sleeper down', [503, { error: 'SLEEPER_UNAVAILABLE' }], /Sleeper is not answering/],
    ['too many tries', [429, { error: 'COOLDOWN' }], /a lot of checks/],
  ] as const)('%s keeps the form on screen and says what happened', async (_name, answer, message) => {
    answers.list = answer as unknown as [number, unknown]
    open('/league-health?u=Guap')
    expect((await screen.findByRole('alert')).textContent).toMatch(message)
    expect((screen.getByLabelText('Sleeper username') as HTMLInputElement).value).toBe('Guap')
  })

  it('a failed report can be tried again, and a league with no season says so without a retry', async () => {
    answers.report = [503, { error: 'BUSY' }]
    open('/league-health?u=Guap&league=1000001')
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    answers.report = [200, REPORT]
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    await screen.findByTestId('league-report')
    cleanup()
    answers.report = [422, { error: 'NO_SEASON', leagueName: 'Rookies' }]
    open('/league-health?u=Guap&league=1000002')
    expect((await screen.findByRole('alert')).textContent).toContain('Rookies hasn’t finished a week yet')
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('reads in Spanish from start to finish, and keeps the language in the address', async () => {
    open('/league-health?lang=es', { lang: 'es' })
    const es = leagueReportMessages.es!
    fireEvent.change(screen.getByLabelText(es.usernameLabel!), { target: { value: 'Guap' } })
    fireEvent.click(screen.getByRole('button', { name: es.submit! }))
    fireEvent.click(await screen.findByRole('button', { name: /Dynasty Dragons/ }))
    const report = await screen.findByTestId('league-report')
    expect(report.textContent).toContain('3 de 12 equipos dejaron de moverse')
    expect(window.location.search).toContain('lang=es')
    expect(screen.getByTestId('league-report-save').getAttribute('href')).toContain('lang%3Des')
  })
})

describe('the wording', () => {
  it('is complete in Spanish', () => {
    expect(missingMessages(leagueReportMessages, 'es')).toEqual([])
  })

  it('keeps to the house rules in both languages: no "AI", no betting words', () => {
    for (const lang of ['en', 'es'] as const) {
      const words = Object.values(leagueReportMessages[lang]!)
        .map((v) => (typeof v === 'function' ? (v as (...a: unknown[]) => string)('Guap', 1, 2) : String(v)))
        .concat(EXAMPLE_REPORT.findings.flatMap((f) => Object.values(findingCopy(f, lang)).map(String)))
        .join(' ')
      expect(words).not.toMatch(/\bAI\b|\bIA\b|\bbets?\b|betting|gambl|wager|\bodds\b|apuesta/i)
    }
  })
})
