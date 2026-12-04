// @vitest-environment jsdom
/**
 * The four high-severity gaps from the 2026-12-04 UX-pattern audit of the front door (landing, sign-in,
 * the league invite). Each one left a person stuck or misled, and each test here is paired with the case
 * that must NOT change, so a fix that over-reaches goes red too.
 *
 * 1. /join/[token]: a failed LOAD (500, no signal) read "This invite is no longer valid" — say it could
 *    not load, with Try again. A real 404 still says the link is dead.
 * 2. /login?error=OAuthCallback: a failed Google / Apple sign-in came back to "Welcome back" in silence.
 * 3. /join/[token] for someone already in the league read "League full" — say they are in, and open it.
 * 4. Landing player check: Check pressed before the search for the CURRENT text came back answered for
 *    the previous text's top player.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const nav = vi.hoisted(() => ({ search: '' }))
const session = vi.hoisted(() => ({ status: 'authenticated' as 'authenticated' | 'unauthenticated' }))

vi.mock('@/lib/analytics/client', () => ({ sendProductAnalyticsBeacon: vi.fn() }))
vi.mock('next-auth/react', () => ({ useSession: () => ({ status: session.status, data: null }), signIn: vi.fn() }))
vi.mock('next/navigation', () => ({
  useParams: () => ({ token: 'TOK123' }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}))
vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))
vi.mock('@/lib/auth/SocialProviderResolver', () => ({ isSocialProviderEnabled: () => false }))
vi.mock('@/components/league-join/ClassGateNotice', () => ({ ClassGateNotice: () => null, isClassGateBlocked: () => false }))
vi.mock('@/components/ManagerRoleBadge', () => ({ ManagerRoleBadge: () => null }))

import JoinLeagueInvitePage from '@/app/join/[token]/page'
import { AuthV4 } from '@/components/core-app/screens/AuthV4'
import { LandingPlayerCheck } from '@/components/core-app/screens/LandingPlayerCheck'
import { AUTH_REDIRECT_ERROR_MESSAGES, resolveAuthRedirectError } from '@/lib/auth/AuthErrorMessageResolver'
import { getLandingCopy } from '@/lib/i18n/landing-copy'

const openTeam = { id: 't1', externalId: 'e1', teamName: 'Open Team 4', ownerName: '', avatarUrl: null, role: 'member', isOrphan: false, isClaimed: false, claimEligibility: 'open' }
const claimedTeam = { ...openTeam, id: 't2', externalId: 'e2', teamName: 'Taken Team', isClaimed: true }

beforeEach(() => {
  nav.search = ''
  session.status = 'authenticated'
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function serveInvite(body: unknown, status = 200) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('/join/[token] — a load that failed is not a dead invite', () => {
  it('a 500 says it could not load, as an alert, and Try again fetches the invite again', async () => {
    const fetchMock = serveInvite({ error: 'boom' }, 500)
    render(<JoinLeagueInvitePage />)
    const panel = await screen.findByTestId('join-invite-unreachable')
    expect(panel.getAttribute('role')).toBe('alert')
    expect(panel.textContent).toContain("We couldn't load this invite")
    expect(screen.queryByText('This invite is no longer valid')).toBeNull()

    fetchMock.mockImplementation(async () =>
      new Response(JSON.stringify({ leagueId: 'L1', leagueName: 'Hoops', sport: 'NBA', teamCount: 10, teams: [openTeam] }), { status: 200 }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('Open Team 4')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('no network at all is the same "could not load"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    render(<JoinLeagueInvitePage />)
    await screen.findByTestId('join-invite-unreachable')
  })

  it('CONTROL: a 404 still says the invite is no longer valid, with no retry', async () => {
    serveInvite({ error: 'Invite not found or expired' }, 404)
    render(<JoinLeagueInvitePage />)
    await screen.findByText('This invite is no longer valid')
    expect(screen.queryByTestId('join-invite-unreachable')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })
})

describe('/join/[token] — someone already in the league', () => {
  it('says they are in, names their team, and opens the league — not "League full"', async () => {
    serveInvite({ leagueId: 'L1', leagueName: 'Hoops', sport: 'NBA', teamCount: 2, teams: [claimedTeam], you: { teamName: 'Taken Team' } })
    render(<JoinLeagueInvitePage />)
    const panel = await screen.findByTestId('join-already-member')
    expect(panel.textContent).toContain("You're already in Hoops")
    expect(panel.textContent).toContain('Your team is Taken Team.')
    expect(panel.querySelector('a')?.getAttribute('href')).toBe('/league/L1')
    expect(screen.queryByText('League full')).toBeNull()
  })

  it('is said even while other teams are open — the claim would refuse them with a 409', async () => {
    serveInvite({ leagueId: 'L1', leagueName: 'Hoops', sport: 'NBA', teamCount: 2, teams: [openTeam], you: { teamName: null } })
    render(<JoinLeagueInvitePage />)
    const panel = await screen.findByTestId('join-already-member')
    expect(panel.textContent).toContain('You already have a team here.')
    expect(screen.queryByText(/Join as Open Team 4/)).toBeNull()
  })

  it('CONTROL: without `you`, the team picker shows as before', async () => {
    serveInvite({ leagueId: 'L1', leagueName: 'Hoops', sport: 'NBA', teamCount: 2, teams: [openTeam] })
    render(<JoinLeagueInvitePage />)
    await screen.findByText(/Join as Open Team 4/)
    expect(screen.queryByTestId('join-already-member')).toBeNull()
  })
})

describe('/login after a failed Google / Apple sign-in', () => {
  it('shows what failed at the top of the card, as an alert', async () => {
    nav.search = 'error=OAuthCallback&callbackUrl=%2Fcore'
    render(<AuthV4 mode="signin" />)
    const banner = await screen.findByTestId('auth-redirect-error')
    expect(banner.getAttribute('role')).toBe('alert')
    expect(banner.textContent).toBe(AUTH_REDIRECT_ERROR_MESSAGES.OAuthCallback)
    // Above the sign-in buttons and the form, not under them.
    const card = banner.closest('.af-au-card')!
    expect(card.firstElementChild?.tagName).toBe('HEADER')
    expect(card.children[1]).toBe(banner)
  })

  it('an unknown code still says sign-in failed, and never prints the code itself', async () => {
    nav.search = 'error=%3Cb%3Eyou+were+hacked%3C%2Fb%3E'
    render(<AuthV4 mode="signin" />)
    const banner = await screen.findByTestId('auth-redirect-error')
    expect(banner.textContent).toBe(AUTH_REDIRECT_ERROR_MESSAGES.Default)
    expect(document.body.textContent).not.toContain('hacked')
  })

  it('CONTROL: a plain /login shows no banner', async () => {
    render(<AuthV4 mode="signin" />)
    await screen.findByText('Welcome back')
    expect(screen.queryByTestId('auth-redirect-error')).toBeNull()
  })

  it('the resolver: known code → its line, unknown → Default, none → null; inherited keys are not codes', () => {
    expect(resolveAuthRedirectError('OAuthAccountNotLinked')).toBe(AUTH_REDIRECT_ERROR_MESSAGES.OAuthAccountNotLinked)
    expect(resolveAuthRedirectError('nope')).toBe(AUTH_REDIRECT_ERROR_MESSAGES.Default)
    expect(resolveAuthRedirectError('toString')).toBe(AUTH_REDIRECT_ERROR_MESSAGES.Default)
    expect(resolveAuthRedirectError('')).toBeNull()
    expect(resolveAuthRedirectError(null)).toBeNull()
  })
})

describe('landing player check — Check answers for the text in the box', () => {
  const copy = getLandingCopy('en', null).hero.check
  const BY_TERM: Record<string, Array<{ id: string; name: string; sport: string; position: string; team: string }>> = {
    vale: [{ id: 'p1', name: 'Marcus Vale', sport: 'NBA', position: 'G', team: 'BOS' }],
    jokic: [{ id: 'p9', name: 'Nikola Jokic', sport: 'NBA', position: 'C', team: 'DEN' }],
  }
  function stubPlayers(opts: { searchFails?: boolean } = {}) {
    const fetchMock = vi.fn(async (url: unknown) => {
      const u = String(url)
      if (u.startsWith('/api/players/status')) {
        const id = new URL(u, 'http://x').searchParams.get('id')
        const player = Object.values(BY_TERM).flat().find((p) => p.id === id)!
        return new Response(JSON.stringify({ player, status: { kind: 'none', designation: null, detail: null, reportedAt: null } }), { status: 200 })
      }
      if (opts.searchFails) return new Response('{}', { status: 500 })
      const q = new URL(u, 'http://x').searchParams.get('q') ?? ''
      return new Response(JSON.stringify(BY_TERM[q] ?? []), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }
  const renderCheck = () =>
    render(<LandingPlayerCheck copy={copy} signupHref="/signup" signedInHref="/core/players" signedIn={false} lang="en" coveredSports={['NBA']} />)

  it('Check pressed before the new search lands answers for the NEW text, not the last list', async () => {
    stubPlayers()
    renderCheck()
    const input = screen.getByTestId('landing-player-check-input')
    fireEvent.change(input, { target: { value: 'vale' } })
    await screen.findByRole('option', { name: /Marcus Vale/ })
    // Type a different name and press Check at once — inside the 250ms wait, Vale's list still on screen.
    fireEvent.change(input, { target: { value: 'jokic' } })
    fireEvent.click(screen.getByTestId('landing-player-check-submit'))
    const result = await screen.findByTestId('landing-player-check-result')
    expect(result.textContent).toContain('Nikola Jokic')
    expect(result.textContent).not.toContain('Marcus Vale')
    expect((input as HTMLInputElement).value).toBe('Nikola Jokic')
  })

  it('a search that FAILS says so on Check — not "no player by that name"', async () => {
    stubPlayers({ searchFails: true })
    renderCheck()
    fireEvent.change(screen.getByTestId('landing-player-check-input'), { target: { value: 'jokic' } })
    fireEvent.click(screen.getByTestId('landing-player-check-submit'))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(copy.error))
    expect(screen.queryByText(copy.noMatch)).toBeNull()
  })

  it('CONTROL: a real no-match still says no player by that name', async () => {
    stubPlayers()
    renderCheck()
    fireEvent.change(screen.getByTestId('landing-player-check-input'), { target: { value: 'zzzz' } })
    fireEvent.click(screen.getByTestId('landing-player-check-submit'))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(copy.noMatch))
  })

  it('CONTROL: once the list for the current text is on screen, Check uses it without searching again', async () => {
    const fetchMock = stubPlayers()
    renderCheck()
    fireEvent.change(screen.getByTestId('landing-player-check-input'), { target: { value: 'vale' } })
    await screen.findByRole('option', { name: /Marcus Vale/ })
    fireEvent.click(screen.getByTestId('landing-player-check-submit'))
    await screen.findByTestId('landing-player-check-result')
    const searches = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/players/search'))
    expect(searches).toHaveLength(1)
  })
})
