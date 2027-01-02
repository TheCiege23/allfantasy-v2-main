// @vitest-environment jsdom
/**
 * The front door's medium and low gaps from the 2026-12-04 UX audit. Each one left a person confused
 * rather than stuck, and each test here is paired with the case that must NOT change.
 *
 * /join/[token]: a dead link said only "no longer valid" — now it says why and who to ask, with a way
 * home and a way in. The claim error is announced. The page has a Home link.
 * /signup: errors sit under the field they are about (aria-invalid + aria-describedby), and the
 * 8-character rule stays on screen. An account created but not signed in says so, with Sign in.
 * Landing: the sign-up link keeps its destination (`callbackUrl`, not `next`); the player search has a
 * visible label, says when it is looking and when nobody matched, and closes on a tap outside.
 */
import React from 'react'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const nav = vi.hoisted(() => ({ search: '' }))
const session = vi.hoisted(() => ({ status: 'authenticated' as 'authenticated' | 'unauthenticated' }))
const signIn = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => ({ error: undefined as string | undefined })))

vi.mock('@/lib/analytics/client', () => ({ sendProductAnalyticsBeacon: vi.fn() }))
vi.mock('next-auth/react', () => ({ useSession: () => ({ status: session.status, data: null }), signIn: (...a: unknown[]) => signIn(...a) }))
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
import { getLandingCopy } from '@/lib/i18n/landing-copy'

const ROOT = path.resolve(__dirname, '../..')
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n')

const openTeam = { id: 't1', externalId: 'e1', teamName: 'Open Team 4', ownerName: '', avatarUrl: null, role: 'member', isOrphan: false, isClaimed: false, claimEligibility: 'open' }

beforeEach(() => {
  nav.search = ''
  session.status = 'authenticated'
  signIn.mockReset()
  signIn.mockImplementation(async () => ({ error: undefined }))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function serve(handler: (url: string, init?: RequestInit) => { body: unknown; status?: number }) {
  const fetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
    const { body, status = 200 } = handler(String(url), init)
    return new Response(JSON.stringify(body), { status })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('/join/[token] — a dead link says why, and who to ask', () => {
  it.each([
    ['turned_off', 'This invite link was turned off', 'Ask Mike for a new link to Hoops.'],
    ['expired', 'This invite link has expired', 'Ask Mike for a new link to Hoops.'],
    ['used_up', 'This invite link has been used up', 'Ask Mike for a new link to Hoops.'],
  ])('%s', async (reason, title, advice) => {
    serve(() => ({ body: { error: 'Invite not found or expired', reason, inviterName: 'Mike', leagueName: 'Hoops' }, status: 404 }))
    render(<JoinLeagueInvitePage />)
    expect((await screen.findByTestId('join-invite-dead-title')).textContent).toBe(title)
    expect(screen.getByTestId('join-invite-dead-advice').textContent).toBe(advice)
  })

  it('a token we never issued asks them to check the link was copied whole', async () => {
    serve(() => ({ body: { error: 'Invite not found or expired', reason: 'not_found', inviterName: null, leagueName: null }, status: 404 }))
    render(<JoinLeagueInvitePage />)
    expect((await screen.findByTestId('join-invite-dead-title')).textContent).toBe("We can't find this invite link")
    expect(screen.getByTestId('join-invite-dead-advice').textContent).toMatch(/copied the whole link/)
  })

  it('signed out, the dead page offers Sign in and Home; signed in, it opens their leagues', async () => {
    serve(() => ({ body: { error: 'x', reason: 'expired', inviterName: null, leagueName: null }, status: 404 }))
    session.status = 'unauthenticated'
    render(<JoinLeagueInvitePage />)
    await screen.findByTestId('join-invite-dead')
    expect(screen.getByTestId('join-dead-signin').getAttribute('href')).toBe('/login')
    expect(screen.getByTestId('join-dead-home').getAttribute('href')).toBe('/')
    expect(screen.queryByTestId('join-dead-leagues')).toBeNull()
    cleanup()

    session.status = 'authenticated'
    render(<JoinLeagueInvitePage />)
    await screen.findByTestId('join-invite-dead')
    expect(screen.getByTestId('join-dead-leagues')).not.toBeNull()
    expect(screen.queryByTestId('join-dead-signin')).toBeNull()
  })

  it('the page always has a way home', async () => {
    serve(() => ({ body: { leagueId: 'L1', leagueName: 'Hoops', sport: 'NBA', teamCount: 10, teams: [openTeam] } }))
    render(<JoinLeagueInvitePage />)
    await screen.findByText('Open Team 4')
    expect(screen.getByTestId('join-home').getAttribute('href')).toBe('/')
  })

  it('a claim that fails is announced, and the claim button can be pressed again', async () => {
    serve((url, init) =>
      init?.method === 'POST'
        ? { body: { error: 'That team was just claimed.' }, status: 409 }
        : { body: { leagueId: 'L1', leagueName: 'Hoops', sport: 'NBA', teamCount: 10, teams: [openTeam] } },
    )
    render(<JoinLeagueInvitePage />)
    const card = await screen.findByText('Open Team 4')
    fireEvent.click(card.closest('button') ?? card)
    expect((card.closest('button') ?? card).getAttribute('aria-pressed')).toBe('true')
    const claim = screen.getByTestId('join-claim')
    fireEvent.click(claim)
    const err = await screen.findByTestId('join-claim-error')
    expect(err.getAttribute('role')).toBe('alert')
    expect(err.textContent).toBe('That team was just claimed.')
    expect((screen.getByTestId('join-claim') as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('/signup — each error sits under its field', () => {
  function openEmailForm() {
    render(<AuthV4 mode="signup" />)
    const open = screen.queryByTestId('signup-use-email-open')
    if (open) fireEvent.click(open)
    return screen.getByTestId('signup-email-form') as HTMLFormElement
  }
  const field = (form: HTMLElement, type: string) => form.querySelector(`input[type="${type}"]`) as HTMLInputElement
  const passwordInput = () => document.getElementById('signup-password') as HTMLInputElement

  it('the 8-character rule is on screen before typing, and still there after', () => {
    const form = openEmailForm()
    const hint = screen.getByTestId('signup-password-hint')
    expect(hint.textContent).toBe('At least 8 characters.')
    fireEvent.change(passwordInput(), { target: { value: 'abc' } })
    expect(screen.getByTestId('signup-password-hint')).toBe(hint)
    expect(passwordInput().getAttribute('aria-describedby')).toContain('signup-password-hint')
    expect(form).not.toBeNull()
  })

  it('an empty email is flagged on the email box — not in a box above the button', () => {
    const form = openEmailForm()
    fireEvent.submit(form)
    const err = screen.getByTestId('signup-email-error')
    expect(err.getAttribute('role')).toBe('alert')
    expect(field(form, 'email').getAttribute('aria-invalid')).toBe('true')
    expect(field(form, 'email').getAttribute('aria-describedby')).toBe('signup-email-error')
    expect(form.querySelector('.af-au-error')).toBeNull()
  })

  it('a short password is flagged on the password, and typing clears it', () => {
    const form = openEmailForm()
    fireEvent.change(field(form, 'email'), { target: { value: 'a@b.co' } })
    fireEvent.change(passwordInput(), { target: { value: 'short' } })
    fireEvent.submit(form)
    expect(screen.getByTestId('signup-password-error').textContent).toBe('Passwords need at least 8 characters.')
    expect(passwordInput().getAttribute('aria-invalid')).toBe('true')
    expect(passwordInput().getAttribute('aria-describedby')).toBe('signup-password-error signup-password-hint')
    fireEvent.change(passwordInput(), { target: { value: 'longenough1' } })
    expect(screen.queryByTestId('signup-password-error')).toBeNull()
    expect(passwordInput().getAttribute('aria-invalid')).toBeNull()
  })

  it('the browser does not pre-empt these messages with its own bubbles, and a half email is caught here', () => {
    const form = openEmailForm()
    expect(form.noValidate).toBe(true)
    fireEvent.change(field(form, 'email'), { target: { value: 'mike@example' } })
    fireEvent.submit(form)
    expect(screen.getByTestId('signup-email-error').textContent).toBe('Enter a full email address, like you@email.com.')
  })

  it('an unticked agreement is flagged on the checkbox', () => {
    const form = openEmailForm()
    fireEvent.change(field(form, 'email'), { target: { value: 'a@b.co' } })
    fireEvent.change(passwordInput(), { target: { value: 'longenough1' } })
    fireEvent.submit(form)
    expect(screen.getByTestId('signup-agree-error')).not.toBeNull()
    expect(field(form, 'checkbox').getAttribute('aria-invalid')).toBe('true')
  })

  it('an account created but not signed in says it exists, links Sign in, and blocks a second create', async () => {
    serve(() => ({ body: { ok: true, userId: 'u9' } }))
    signIn.mockImplementation(async () => ({ error: 'CredentialsSignin' }))
    const form = openEmailForm()
    fireEvent.change(field(form, 'email'), { target: { value: 'a@b.co' } })
    fireEvent.change(passwordInput(), { target: { value: 'longenough1' } })
    fireEvent.click(field(form, 'checkbox'))
    fireEvent.submit(form)
    const note = await screen.findByTestId('signup-created-signin-failed')
    expect(note.textContent).toContain('Your account is ready')
    expect(note.querySelector('a')?.getAttribute('href')).toMatch(/^\/login\?callbackUrl=/)
    expect((form.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(true)
  })

  it('switching to sign-in keeps the ad tag and the partner code', () => {
    nav.search = 'from=alerts&code=COACH7'
    render(<AuthV4 mode="signup" />)
    const href = screen.getByTestId('auth-switch').getAttribute('href') ?? ''
    expect(href).toContain('from=alerts')
    expect(href).toContain('code=COACH7')
  })

  it('CONTROL: a tag or code that is not plain letters is dropped, not forwarded', () => {
    nav.search = 'from=%3Cscript%3E&code=a%20b'
    render(<AuthV4 mode="signup" />)
    const href = screen.getByTestId('auth-switch').getAttribute('href') ?? ''
    expect(href).not.toContain('from=')
    expect(href).not.toContain('code=')
  })
})

describe('/login — a sign-in error is tied to both fields', () => {
  it('login and password point at the one error', async () => {
    serve(() => ({ body: {} }))
    signIn.mockImplementation(async () => ({ error: 'CredentialsSignin' }))
    render(<AuthV4 mode="signin" />)
    const usePassword = screen.queryByTestId('signin-use-password')
    if (usePassword) fireEvent.click(usePassword)
    const login = document.querySelector('input[name="login"]') as HTMLInputElement | null
    expect(login).not.toBeNull()
    if (!login) return
    fireEvent.change(login, { target: { value: 'mike' } })
    fireEvent.change(document.getElementById('signin-password') as HTMLInputElement, { target: { value: 'wrongpass1' } })
    fireEvent.submit(login.closest('form') as HTMLFormElement)
    const err = await waitFor(() => {
      const el = document.getElementById('signin-error')
      expect(el).not.toBeNull()
      return el as HTMLElement
    })
    expect(err.getAttribute('role')).toBe('alert')
    expect(login.getAttribute('aria-describedby')).toBe('signin-error')
    expect(login.getAttribute('aria-invalid')).toBe('true')
  })
})

describe('landing player check — label, looking, nobody, tap outside', () => {
  const copy = getLandingCopy('en', null).hero.check
  function renderCheck() {
    render(
      <LandingPlayerCheck copy={copy} signupHref="/signup?from=alerts" signedInHref="/core/players" signedIn={false} lang="en" coveredSports={['NFL', 'NBA', 'NHL', 'MLB']} />,
    )
    return screen.getByTestId('landing-player-check-input') as HTMLInputElement
  }

  it('the search box has a visible label that names it', () => {
    const input = renderCheck()
    const label = screen.getByTestId('landing-player-check-label')
    expect(label.tagName).toBe('LABEL')
    expect(label.getAttribute('for')).toBe(input.id)
    expect(screen.getByLabelText(copy.placeholder, { exact: false })).toBe(input)
  })

  it('while the search is out the list says it is looking; with nobody back it says no match', async () => {
    let release: (v: Response) => void = () => undefined
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => (release = r))))
    const input = renderCheck()
    fireEvent.change(input, { target: { value: 'zzqx' } })
    const looking = await screen.findByTestId('landing-player-check-searching')
    expect(looking.textContent).toBe(copy.searching)
    expect(input.getAttribute('aria-expanded')).toBe('true')
    await act(async () => release(new Response('[]', { status: 200 })))
    expect((await screen.findByTestId('landing-player-check-empty')).textContent).toBe(copy.noMatch)
    expect(screen.queryByTestId('landing-player-check-searching')).toBeNull()
  })

  it('CONTROL: with players back, no status row — just the players', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([{ id: 'p1', name: 'Marcus Vale', sport: 'NBA', position: 'G', team: 'BOS' }]), { status: 200 })))
    const input = renderCheck()
    fireEvent.change(input, { target: { value: 'vale' } })
    await screen.findByRole('option', { name: /Marcus Vale/ })
    expect(screen.queryByTestId('landing-player-check-searching')).toBeNull()
    expect(screen.queryByTestId('landing-player-check-empty')).toBeNull()
  })

  it('a tap outside closes the list; a tap inside the search does not', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([{ id: 'p1', name: 'Marcus Vale', sport: 'NBA', position: 'G', team: 'BOS' }]), { status: 200 })))
    const input = renderCheck()
    fireEvent.change(input, { target: { value: 'vale' } })
    await screen.findByRole('option', { name: /Marcus Vale/ })
    // The list is in the page before the effect that listens for taps has run; on a busy machine a tap landed between.
    await act(async () => {})
    fireEvent.pointerDown(input)
    expect(screen.queryByRole('listbox')).not.toBeNull()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(input.getAttribute('aria-expanded')).toBe('false')
  })
})

describe('source rules that have no runtime to test', () => {
  it('the landing sign-up link and the no-JS form send callbackUrl, the name sign-up reads', () => {
    expect(read('components/core-app/screens/LandingV4.tsx')).toContain("'/signup?from=alerts&callbackUrl=%2Fcore%2Fplayers'")
    const check = read('components/core-app/screens/LandingPlayerCheck.tsx')
    expect(check).toContain('name="callbackUrl" value="/core/players"')
    expect(check).not.toMatch(/name="next"/)
  })

  it('buttons answer a hover and a press; a disabled one does neither', () => {
    const core = read('components/core-app/af-core.css')
    expect(core).toMatch(/@media \(hover: hover\) \{\n\s+\.af-core \.af-btn:hover:not\(:disabled\)/)
    expect(core).toMatch(/\n\.af-core \.af-btn:active:not\(:disabled\) \{/)
    const auth = read('components/core-app/af-auth.css')
    expect(auth).toMatch(/\.af-au-oauth-btn:active:not\(:disabled\) \{/)
    expect(auth).toMatch(/\.af-core \.af-au-linkbtn:active:not\(:disabled\)/)
  })

  it('the auth page’s Sign in / Sign up switch is 44px tall', () => {
    expect(read('components/core-app/af-auth.css')).toMatch(/\.af-core \.af-btn\.af-au-switch \{\n(?:\s+\/\*.*\*\/\n)?\s+min-height: 44px;/)
  })

  it('the example alert card has no fake button, and no sport chip looks selected', () => {
    const css = read('components/core-app/screens/landing-simplify.css')
    const btn = css.match(/\n\.af-lp-alert-btn \{([^}]*)\}/)?.[1] ?? ''
    expect(btn).not.toBe('')
    expect(btn).not.toMatch(/background/)
    expect(btn).not.toMatch(/padding/)
    expect(css).not.toMatch(/\.af-lp-sports-chips li\[data-first/)
  })
})
