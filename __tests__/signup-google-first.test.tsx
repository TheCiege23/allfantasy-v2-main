/**
 * Sign-up leads with the social buttons (2026-10-11).
 *
 * Measured in production over 60 days: Google sign-ups confirmed their email 32 of 32;
 * email-and-password sign-ups 33 of 71, and the 30 still stuck on 09-26 never came back. The buttons
 * sat below the whole form behind "Or continue with". Now Google leads, the 18+ / not-in-WA facts go
 * with the buttons that skip the form, and the choice is counted. Sign-in is unchanged.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const signIn = vi.fn(async () => undefined)
const nav = vi.hoisted(() => ({ query: '' }))
vi.mock('next-auth/react', () => ({ signIn: (...a: unknown[]) => signIn(...(a as [])) }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.query),
}))
vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))
vi.mock('@/lib/auth/SocialProviderResolver', () => ({
  isSocialProviderEnabled: (p: string) => p === 'google' || p === 'discord',
}))

import { AuthV4 } from '@/components/core-app/screens/AuthV4'

const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }))
const allTracked = () =>
  fetchMock.mock.calls
    .filter((c) => (c as unknown[])[0] === '/api/analytics/track')
    .map((c) => JSON.parse(((c as unknown[])[1] as { body: string }).body))
/** The method choices; the screen's own `acquisition.signup_started` is asserted on its own below. */
const tracked = () => allTracked().filter((e) => e.event !== 'acquisition.signup_started')
const started = () => allTracked().filter((e) => e.event === 'acquisition.signup_started')

beforeEach(() => {
  nav.query = ''
  signIn.mockClear()
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe('sign-up', () => {
  it('Google comes BEFORE the form, full-labelled, and the email form waits behind "Use email instead"', async () => {
    render(<AuthV4 mode="signup" />)
    const google = await screen.findByRole('button', { name: 'Continue with Google' })
    // 2026-12-03 (docs/simplify/PLAN.md, Phase 1): with a working provider the form is folded.
    expect(screen.queryByRole('button', { name: 'Create account' })).toBeNull()
    fireEvent.click(screen.getByTestId('signup-use-email-open'))
    const createAccount = screen.getByRole('button', { name: 'Create account' })
    // DOCUMENT_POSITION_FOLLOWING: the submit button comes after Google in the page.
    expect(google.compareDocumentPosition(createAccount) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByText('Or continue with')).toBeNull()
  })

  it('leading the page, only providers that work are shown — no "soon" tiles in front of the form', async () => {
    render(<AuthV4 mode="signup" />)
    const lead = await screen.findByTestId('signup-oauth-lead')
    const names = [...lead.querySelectorAll('button')].map((b) => b.getAttribute('data-provider'))
    expect(names).toEqual(['google', 'discord'])
    expect(lead.querySelector("[data-provider='google']")).toBe(lead.querySelector('button'))
    // Google (and Apple) lead full-width; every other working provider is one tap away, folded.
    expect(screen.getByTestId('signup-oauth-more').querySelector("[data-provider='discord']")).not.toBeNull()
    expect(screen.getByTestId('signup-oauth-more').querySelector("[data-provider='google']")).toBeNull()
  })

  it('the 18+ / not-in-WA facts sit with the buttons that skip the form', async () => {
    render(<AuthV4 mode="signup" />)
    const lead = await screen.findByTestId('signup-oauth-lead')
    expect(lead.textContent).toContain('adults 18+')
    expect(lead.textContent).toContain('Not available in WA')
    const hrefs = [...lead.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(hrefs).toEqual(expect.arrayContaining(['/terms', '/privacy', '/disclaimer?from=signup']))
  })

  it('counts the choice: a social button, or the email form', async () => {
    render(<AuthV4 mode="signup" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }))
    await waitFor(() => expect(signIn).toHaveBeenCalledWith('google', expect.anything()))
    expect(tracked()).toEqual([expect.objectContaining({ event: 'signup_method_chosen', meta: { method: 'google' } })])
  })

  it('the email form still works on its own, and is counted as email', async () => {
    render(<AuthV4 mode="signup" />)
    fireEvent.click(await screen.findByTestId('signup-use-email-open'))
    // No name field since 2026-12-03: the server generates a handle and onboarding asks for the name.
    expect(screen.queryByPlaceholderText('Your name')).toBeNull()
    fireEvent.change(screen.getByPlaceholderText('you@email.com'), { target: { value: 'sam@example.com' } })
    fireEvent.change(screen.getByPlaceholderText('8+ characters'), { target: { value: 'longenough1' } })
    // ONE box carries age, disclaimer and terms.
    expect(screen.getAllByRole('checkbox')).toHaveLength(1)
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => (c as unknown[])[0] === '/api/auth/register')).toBe(true))
    expect(tracked().map((e) => e.meta.method)).toEqual(['email'])
  })
})

describe('sign-up started (2026-12-03)', () => {
  it('the screen counts itself once, with the ad tag and whether it is on the way into a league', async () => {
    nav.query = `from=tiktok_a&callbackUrl=${encodeURIComponent('/join/TOK123')}`
    render(<AuthV4 mode="signup" />)
    await screen.findByRole('button', { name: 'Continue with Google' })
    await waitFor(() => expect(started()).toHaveLength(1))
    expect(started()[0].meta).toMatchObject({ from: 'tiktok_a', invite: '1' })
    expect(started()[0].meta.signup_path).toBeTruthy()
  })

  it('a plain visit is not marked as an invite', async () => {
    render(<AuthV4 mode="signup" />)
    await waitFor(() => expect(started()).toHaveLength(1))
    expect(started()[0].meta.invite).toBeUndefined()
    expect(started()[0].meta.from).toBeNull()
  })

  it('sign-in never counts as a sign-up start', async () => {
    render(<AuthV4 mode="signin" />)
    await screen.findByRole('button', { name: 'Sign in' })
    expect(started()).toEqual([])
  })
})

describe('sign-in leads the same way (2026-12-03)', () => {
  it('Google first, the rest folded, no "soon" tiles, then "Or use your email" over the fields', async () => {
    render(<AuthV4 mode="signin" />)
    const google = await screen.findByRole('button', { name: 'Continue with Google' })
    const submit = screen.getByRole('button', { name: 'Sign in' })
    // DOCUMENT_POSITION_FOLLOWING: the form comes after Google now.
    expect(google.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByText('Or use your email')).toBeTruthy()
    expect(screen.queryByText('Or continue with')).toBeNull()
    // Only working providers: Google leads, Discord waits under "More ways to sign in".
    const lead = screen.getByTestId('signin-oauth-lead')
    expect([...lead.querySelectorAll('button')].map((b) => b.getAttribute('data-provider'))).toEqual(['google', 'discord'])
    expect(screen.getByTestId('signin-oauth-more').textContent).toContain('More ways to sign in')
    expect(document.querySelector('.af-au-soon')).toBeNull()
    // Sign-in carries no sign-up notice and counts no sign-up choice.
    expect(lead.textContent).not.toContain('adults 18+')
    fireEvent.click(google)
    await waitFor(() => expect(signIn).toHaveBeenCalledWith('google', expect.anything()))
    expect(tracked()).toEqual([])
  })
})
