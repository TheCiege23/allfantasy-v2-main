// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { ClaimTeam } from '@/components/league-report/ClaimTeam'
import { SharedReport } from '@/components/league-report/SharedReport'
import { SharedReportBeacon } from '@/components/league-report/SharedReportBeacon'
import { ShareWithLeague } from '@/components/league-report/ShareWithLeague'
import { savePressRemembered } from '@/lib/league-report/saveLink'
import type { LeagueReportResult } from '@/lib/league-report/report'

const ID = '1000001'
const LINK = `${window.location.origin}/league-health/${ID}`
const RESULT = {
  status: 'ok',
  report: {
    leagueId: ID, leagueName: 'Dynasty Dragons', teams: 12, season: '2026', fromLastSeason: false,
    weeks: { from: 1, to: 15 }, asOf: '2026-12-25T01:00:00Z', level: 'bad',
    findings: [
      { key: 'quiet', level: 'bad', teams: 12, quiet: 3, fromWeek: 10, toWeek: 14 },
      { key: 'open_teams', level: 'bad', teams: 12, open: 1 },
    ],
    missing: [],
  },
} as unknown as LeagueReportResult

const fetchMock = vi.fn()
const events = () => fetchMock.mock.calls.filter((c) => c[0] === '/api/analytics/track').map((c) => JSON.parse(c[1].body))
const assign = vi.fn()
const nav = window.navigator as unknown as Record<string, unknown>

beforeEach(() => {
  window.localStorage.clear()
  assign.mockReset()
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, username: 'Pat' }) })
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('location', { ...window.location, origin: window.location.origin, assign })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  delete nav.share
  delete (window as unknown as Record<string, unknown>).matchMedia
})
const phone = (share: () => Promise<void>) => {
  ;(window as unknown as Record<string, unknown>).matchMedia = () => ({ matches: true })
  nav.share = vi.fn(share)
  return nav.share as ReturnType<typeof vi.fn>
}

describe('Share with your league', () => {
  const button = () => screen.getByRole('button', { name: 'Share with your league' })
  const show = () => render(<ShareWithLeague leagueId={ID} leagueName="Dynasty Dragons" lang="en" />)

  it('opens the phone’s share sheet with the clean link, and counts it once it is sent', async () => {
    const share = phone(async () => {})
    show()
    fireEvent.click(button())
    await waitFor(() => expect(events()).toHaveLength(1))
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ url: LINK }))
    expect(events()[0]).toEqual({ event: 'acquisition.report_shared', meta: { surface: 'league_health', how: 'share_sheet' } })
    expect(JSON.stringify(events())).not.toContain(ID)
  })

  it('counts nothing when they close the sheet', async () => {
    const share = phone(async () => {
      throw Object.assign(new Error('closed'), { name: 'AbortError' })
    })
    show()
    fireEvent.click(button())
    await waitFor(() => expect(share).toHaveBeenCalled())
    expect(events()).toEqual([])
    expect(screen.queryByLabelText('Link to send')).toBeNull()
  })

  it('shows the link to copy, text or send on WhatsApp where there is no sheet', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(window.navigator, 'clipboard', { value: { writeText }, configurable: true })
    show()
    fireEvent.click(button())
    expect(((await screen.findByLabelText('Link to send')) as HTMLInputElement).value).toBe(LINK)
    expect(events()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }))
    await screen.findByRole('button', { name: 'Copied' })
    expect(writeText).toHaveBeenCalledWith(LINK)
    expect(events()).toHaveLength(1)
    expect(screen.getByRole('link', { name: 'WhatsApp' }).getAttribute('href')).toContain(encodeURIComponent(LINK))
    expect(screen.getByRole('link', { name: 'Text it' }).getAttribute('href')).toMatch(/^sms:/)
  })

  it('says so when copying fails, and does not count it', async () => {
    Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('no')) }, configurable: true })
    show()
    fireEvent.click(button())
    fireEvent.click(await screen.findByRole('button', { name: 'Copy link' }))
    await screen.findByText(/Copying didn’t work/)
    expect(events()).toEqual([])
  })
})

describe('the shared report', () => {
  const show = (result: LeagueReportResult = RESULT, lang: 'en' | 'es' = 'en') =>
    render(<SharedReport leagueId={ID} result={result} lang={lang} signedIn={false} />)

  it('shows good-news counts, the day they were read, and no verdict or advice', () => {
    const { container } = show()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('How Dynasty Dragons did in 2026')
    expect(screen.getByText('9 of 12 teams are still making moves')).toBeTruthy()
    expect(screen.getByText('Read on December 24, 2026.')).toBeTruthy()
    expect(container.textContent).not.toMatch(/needs attention|quiet|3 of 12/i)
  })

  it('has words for a league that is gone, one still loading, and one with nothing to count', () => {
    show({ status: 'not_found' })
    expect(screen.getByText('We can’t find that league')).toBeTruthy()
    expect(screen.queryByLabelText('Your Sleeper username')).toBeNull()
    cleanup()
    show({ status: 'unavailable' })
    expect(screen.getByRole('link', { name: 'Try again' }).getAttribute('href')).toBe(`/league-health/${ID}`)
    cleanup()
    show({ status: 'no_season', leagueName: 'Rookies' })
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Rookies')
    expect(screen.getByText(/doesn’t have enough on this league yet/)).toBeTruthy()
    // They can still claim a team in a league that has not started.
    expect(screen.getByRole('button', { name: 'Claim my team' })).toBeTruthy()
  })

  it('is in Spanish for a Spanish link', () => {
    show(RESULT, 'es')
    expect(screen.getByText('9 de 12 equipos siguen activos')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reclamar mi equipo' })).toBeTruthy()
  })
})

describe('Claim my team', () => {
  const send = (username: string) => {
    fireEvent.change(screen.getByLabelText('Your Sleeper username'), { target: { value: username } })
    fireEvent.click(screen.getByRole('button', { name: 'Claim my team' }))
  }
  const refuse = (error: string) => fetchMock.mockResolvedValue({ ok: false, status: 404, json: async () => ({ ok: false, error }) })

  it('checks the league, then goes to sign-up with the league and name carried along', async () => {
    render(<ClaimTeam leagueId={ID} lang="en" signedIn={false} />)
    send('@pat')
    await waitFor(() => expect(assign).toHaveBeenCalled())
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toMatchObject({ leagueId: ID, username: 'pat' })
    const to = decodeURIComponent(assign.mock.calls[0]![0])
    expect(to).toMatch(/^\/signup/)
    expect(to).toContain(`/league-health/save?u=Pat&league=${ID}&then=team`)
    expect(savePressRemembered(ID)).toBe(true)
  })

  it('skips sign-up for someone signed in', async () => {
    render(<ClaimTeam leagueId={ID} lang="en" signedIn />)
    send('pat')
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/league-health/save?u=Pat&league=${ID}&then=team`))
  })

  it('stops a name that is not in the league, before any sign-up', async () => {
    refuse('NOT_IN_LEAGUE')
    render(<ClaimTeam leagueId={ID} lang="en" signedIn={false} />)
    send('pat')
    expect((await screen.findByRole('alert')).textContent).toMatch(/@pat isn’t in this league/)
    expect(assign).not.toHaveBeenCalled()
    expect(savePressRemembered(ID)).toBe(false)
    expect((screen.getByRole('button', { name: 'Claim my team' }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('counting opens', () => {
  it('counts a leaguemate’s look, without the league id', async () => {
    render(<SharedReportBeacon leagueId={ID} signedIn={false} />)
    await waitFor(() => expect(events().map((e) => e.event)).toEqual(['acquisition.shared_report_opened', 'acquisition.landing_viewed']))
    expect(JSON.stringify(events())).not.toContain(ID)
  })

  it('does not count the person who shared it looking at their own link', async () => {
    render(<ShareWithLeague leagueId={ID} leagueName="Dynasty Dragons" lang="en" />)
    const preview = screen.getByRole('link', { name: 'See what they’ll see' })
    expect(preview.getAttribute('href')).toBe(`/league-health/${ID}`)
    preview.addEventListener('click', (e) => e.preventDefault())
    fireEvent.click(preview)
    render(<SharedReportBeacon leagueId={ID} signedIn={false} />)
    await new Promise((r) => setTimeout(r, 20))
    expect(events()).toEqual([])
  })
})
