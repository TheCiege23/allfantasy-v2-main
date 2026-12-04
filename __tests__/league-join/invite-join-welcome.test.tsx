// @vitest-environment jsdom
/**
 * The signed-out league invite (docs/simplify/PLAN.md, Phase 1): who invited you, the league, how many
 * teams are open, and one tap to join — with Google and Apple behaving exactly as on /signup.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const signIn = vi.fn(async (..._a: unknown[]) => undefined)
vi.mock('next-auth/react', () => ({ signIn: (...a: unknown[]) => signIn(...a) }))
vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))
const providers = vi.hoisted(() => ({ on: ['google', 'apple'] as string[] }))
vi.mock('@/lib/auth/SocialProviderResolver', () => ({ isSocialProviderEnabled: (p: string) => providers.on.includes(p) }))

import { InviteJoinWelcome } from '@/components/league-join/InviteJoinWelcome'

const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }))
beforeEach(() => {
  signIn.mockClear()
  fetchMock.mockClear()
  providers.on = ['google', 'apple']
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

const base = { leagueName: 'Hoops Night League', sportLabel: 'NBA', teamCount: 10, callbackUrl: '/join/tok123' }

describe('signed-out league invite', () => {
  it('names the inviter, the league and the open teams', () => {
    render(<InviteJoinWelcome {...base} openTeams={1} inviterName="Mike" />)
    expect(screen.getByTestId('invite-inviter').textContent).toBe('Mike invited you to join')
    expect(screen.getByRole('heading', { name: 'Hoops Night League' })).toBeTruthy()
    expect(screen.getByTestId('invite-open-teams').textContent).toContain('1 team is open.')
  })

  it('says nothing about open teams when there are none, and has a neutral line without an inviter', () => {
    render(<InviteJoinWelcome {...base} openTeams={0} inviterName={null} />)
    expect(screen.queryByTestId('invite-open-teams')).toBeNull()
    expect(screen.getByTestId('invite-inviter').textContent).toBe('You’re invited to join')
  })

  it('Join with Google signs in straight back to the invite', async () => {
    render(<InviteJoinWelcome {...base} openTeams={1} inviterName="Mike" />)
    fireEvent.click(screen.getByRole('button', { name: 'Join with Google' }))
    await waitFor(() => expect(signIn).toHaveBeenCalledWith('google', { callbackUrl: '/join/tok123' }))
  })

  it('the social buttons are hidden inside the iOS app; there, email is the filled button', () => {
    render(<InviteJoinWelcome {...base} openTeams={1} inviterName="Mike" />)
    expect(screen.getByRole('button', { name: 'Join with Google' }).closest('[data-hide-in-ios-app]')).not.toBeNull()
    // On the website the providers lead and email is a text link; in the app (no providers) the CSS
    // swaps them, so "Use email instead" never sits under buttons nobody can see.
    expect(screen.getByTestId('invite-use-email').closest('[data-hide-in-ios-app]')).not.toBeNull()
    const primary = screen.getByTestId('invite-email-primary')
    expect(primary.hasAttribute('data-only-in-ios-app')).toBe(true)
    expect(primary.closest('[data-hide-in-ios-app]')).toBeNull()
  })

  it('only working providers show; with none, email and sign-in remain', () => {
    providers.on = []
    render(<InviteJoinWelcome {...base} openTeams={1} inviterName="Mike" />)
    expect(screen.queryByRole('button', { name: /Join with/ })).toBeNull()
    // With no provider, email IS the way in: the filled button everywhere, and no "instead" link.
    const primary = screen.getByTestId('invite-email-primary')
    expect(primary.getAttribute('href')).toBe('/signup?callbackUrl=%2Fjoin%2Ftok123')
    expect(primary.hasAttribute('data-only-in-ios-app')).toBe(false)
    expect(screen.queryByTestId('invite-use-email')).toBeNull()
    expect(screen.getByTestId('invite-sign-in').getAttribute('href')).toBe('/login?callbackUrl=%2Fjoin%2Ftok123')
  })

  it("a leaguemate's ?ref= code is recorded on arrival and carried to sign-up and sign-in", async () => {
    window.history.replaceState(null, '', '/join/tok123?ref=ABCD2345XY')
    render(<InviteJoinWelcome {...base} openTeams={1} inviterName="Mike" />)
    await waitFor(() => expect(screen.getByTestId('invite-use-email').getAttribute('href')).toContain('ref=ABCD2345XY'))
    const click = fetchMock.mock.calls.find((c) => (c as unknown[])[0] === '/api/referral/track-click')
    expect(JSON.parse(((click as unknown[])[1] as { body: string }).body)).toEqual({ ref: 'ABCD2345XY' })
    expect(screen.getByTestId('invite-sign-in').getAttribute('href')).toContain('ref=ABCD2345XY')
  })

  it('a malformed code is ignored and never echoed', async () => {
    window.history.replaceState(null, '', '/join/tok123?ref=%22%3E%3Cscript%3E')
    render(<InviteJoinWelcome {...base} openTeams={1} inviterName="Mike" />)
    await waitFor(() => expect(screen.getByTestId('invite-use-email')).toBeTruthy())
    expect(screen.getByTestId('invite-use-email').getAttribute('href')).not.toContain('ref=')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
