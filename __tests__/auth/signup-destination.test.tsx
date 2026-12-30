// @vitest-environment jsdom
/**
 * Where a new account goes next (owner's call, 2026-12-29): to the import when the person was not on
 * their way anywhere, and otherwise to where they were headed. Sign-in is unchanged.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const nav = vi.hoisted(() => ({ query: '' }))
const signIn = vi.fn(async (..._a: unknown[]) => ({ error: undefined as string | undefined }))
const replace = vi.fn()
vi.mock('next-auth/react', () => ({ signIn: (...a: unknown[]) => signIn(...a) }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace, prefetch: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.query),
}))
vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))
vi.mock('@/lib/auth/SocialProviderResolver', () => ({ isSocialProviderEnabled: (p: string) => p === 'google' }))

import { AuthV4 } from '@/components/core-app/screens/AuthV4'
import { FIRST_RUN_IMPORT_PATH, signupDestination } from '@/lib/auth/postSignupRedirectPolicy'

const fetchMock = vi.fn(async (url: unknown) => ({
  ok: true,
  status: 200,
  json: async () => ({ ok: true }),
  text: async () => JSON.stringify(url === '/api/auth/register' ? { ok: true, userId: 'u9' } : { ok: true }),
}))

beforeEach(() => {
  nav.query = ''
  signIn.mockClear()
  replace.mockClear()
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('signupDestination', () => {
  it.each([
    ['nothing in the address', null, null],
    ['the bare home, which the installed app carries', '/core', null],
    ['the bare home with a trailing slash', '/core/', null],
    ['the old name for the home', '/dashboard', null],
    ['the landing page', '/', null],
    ['a retired shell in `next`', null, '/app/home'],
    ['the sign-in page', '/login?callbackUrl=%2Fcore', null],
    ['another site', 'https://evil.example/x', '//evil.example/x'],
  ])('sends a new account to the import: %s', (_why, callbackUrl, next) => {
    expect(signupDestination(callbackUrl, next)).toBe(FIRST_RUN_IMPORT_PATH)
  })

  it.each([
    ['a league invite', '/join/TOK123'],
    ['an accepted invite', '/invite/accept?code=ABC'],
    ['a bracket pool', '/brackets/leagues/pool1'],
    ['the lineup alerts link', '/core/players'],
    ['one league', '/core?league=lg1'],
    ['a League Health report', '/league-health/save?then=team'],
    ['the import itself, with what it was given', '/import?provider=sleeper&username=guap'],
  ])('keeps %s', (_why, callbackUrl) => {
    expect(signupDestination(callbackUrl, null)).toBe(callbackUrl)
  })

  it('reads `next` only when there is no callbackUrl', () => {
    expect(signupDestination(null, '/brackets/leagues/new')).toBe('/brackets/leagues/new')
    expect(signupDestination('/core/players', '/brackets')).toBe('/core/players')
  })
})

describe('the sign-up screen', () => {
  const google = async () => {
    render(<AuthV4 mode="signup" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }))
    await waitFor(() => expect(signIn).toHaveBeenCalled())
    return (signIn.mock.calls[0][1] as { callbackUrl: string }).callbackUrl
  }

  it('Google: the main button lands on the import', async () => {
    expect(await google()).toBe('/import?from=signup')
  })

  it('Google: an invite still lands on its league', async () => {
    nav.query = `callbackUrl=${encodeURIComponent('/join/TOK123')}`
    expect(await google()).toBe('/join/TOK123')
  })

  it('Google: a link that only sends `next` is honoured', async () => {
    nav.query = `next=${encodeURIComponent('/brackets/leagues/new')}`
    expect(await google()).toBe('/brackets/leagues/new')
  })

  it('email: a new account lands on the import', async () => {
    render(<AuthV4 mode="signup" />)
    fireEvent.click(await screen.findByTestId('signup-use-email-open'))
    fireEvent.change(screen.getByPlaceholderText('you@email.com'), { target: { value: 'sam@example.com' } })
    fireEvent.change(screen.getByPlaceholderText('8+ characters'), { target: { value: 'longenough1' } })
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/import?from=signup'))
  })

  it('"Sign in" from here never carries the import, and keeps a real destination', () => {
    const { unmount } = render(<AuthV4 mode="signup" />)
    expect(screen.getByTestId('auth-switch').getAttribute('href')).toBe('/login')
    unmount()
    nav.query = 'next=%2Fbrackets'
    render(<AuthV4 mode="signup" />)
    expect(screen.getByTestId('auth-switch').getAttribute('href')).toBe('/login?callbackUrl=%2Fbrackets')
  })
})

describe('the sign-in screen is unchanged', () => {
  it('lands on the home by default', async () => {
    render(<AuthV4 mode="signin" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }))
    await waitFor(() => expect(signIn).toHaveBeenCalledWith('google', { callbackUrl: '/core' }))
  })
})
