// @vitest-environment jsdom
/**
 * Sign-up opened inside YouTube, Reddit or another app (2027-01-02). Google refuses to sign anyone in
 * there, and sign-up led with Google, so most people who tapped an ad met a button that could only fail.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const state = vi.hoisted(() => ({ search: '', enabled: ['google', 'discord'] as string[] }))
vi.mock('next-auth/react', () => ({ signIn: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(state.search),
}))
vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))
vi.mock('@/lib/auth/SocialProviderResolver', () => ({ isSocialProviderEnabled: (id: string) => state.enabled.includes(id) }))
vi.mock('@/lib/platform/isTrustedWebActivity', () => ({ isTrustedWebActivity: () => false }))

import { AuthV4 } from '@/components/core-app/screens/AuthV4'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  state.search = ''
  state.enabled = ['google', 'discord']
  delete (navigator as { standalone?: boolean }).standalone
})

const google = () => screen.queryByRole('button', { name: /Google$/ })
const emailField = () => document.querySelector('input[type="email"]')
const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

describe('inside another app', () => {
  it('opens on the email form, offers no Google button, and puts the way out below it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true })))
    render(<AuthV4 mode="signup" inApp="ios" />)
    await screen.findByTestId('signup-title')
    expect(emailField()).not.toBeNull()
    expect(google()).toBeNull()
    expect(screen.queryByTestId('signup-use-email')).toBeNull()
    expect(follows(emailField()!, screen.getByTestId('open-in-browser'))).toBe(true)
    // Another provider that does work there is still one tap away.
    expect(screen.getByTestId('signup-oauth-more').textContent).toMatch(/Discord/)
  })

  it('says nothing about Google when Google is switched off', async () => {
    state.enabled = []
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true })))
    render(<AuthV4 mode="signup" inApp="ios" />)
    await screen.findByTestId('signup-title')
    expect(emailField()).not.toBeNull()
    expect(screen.queryByTestId('open-in-browser')).toBeNull()
    expect(screen.queryByTestId('signup-oauth-lead')).toBeNull()
  })

  it('a page saved to the home screen keeps Google: it works there', async () => {
    Object.defineProperty(navigator, 'standalone', { value: true, configurable: true })
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true })))
    render(<AuthV4 mode="signup" inApp="ios" />)
    await waitFor(() => expect(google()).not.toBeNull())
    expect(screen.queryByTestId('open-in-browser')).toBeNull()
  })
})

describe('in a real browser nothing moved', () => {
  it('leads with Google and folds the email form away', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true })))
    render(<AuthV4 mode="signup" />)
    await screen.findByTestId('signup-title')
    expect(google()).not.toBeNull()
    expect(emailField()).toBeNull()
    expect(screen.queryByTestId('open-in-browser')).toBeNull()
  })
})

describe('the way out', () => {
  it('opens the browser with the ad it came from, and shows how to do it by hand', async () => {
    const assign = vi.fn()
    const sent = vi.fn(async (..._args: unknown[]) => Response.json({ ok: true }))
    vi.stubGlobal('fetch', sent)
    const real = window.location
    vi.stubGlobal('location', { ...real, href: 'https://allfantasy.ai/signup?from=alerts#top', pathname: '/signup', search: '?from=alerts', assign })
    render(<AuthV4 mode="signup" inApp="ios" campaign="utm_source=reddit&utm_campaign=alerts_jan" />)
    await screen.findByTestId('signup-title')
    expect(screen.queryByTestId('open-in-browser-help')).toBeNull()
    fireEvent.click(screen.getByTestId('open-in-browser-go'))

    expect(assign).toHaveBeenCalledWith('x-safari-https://allfantasy.ai/signup?from=alerts&utm_source=reddit&utm_campaign=alerts_jan')
    expect(screen.getByTestId('open-in-browser-help').textContent).toMatch(/Copy the link/)
    expect(sent.mock.calls.some(([, init]) => String((init as RequestInit | undefined)?.body).includes('open_browser'))).toBe(true)
  })

  it('shows the link to copy by hand when the app blocks copying', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true })))
    const real = window.location
    vi.stubGlobal('location', { ...real, href: 'https://allfantasy.ai/signup', pathname: '/signup', search: '', assign: vi.fn() })
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('blocked')) }, configurable: true })
    render(<AuthV4 mode="signup" inApp="android" campaign="utm_source=reddit" />)
    await screen.findByTestId('signup-title')
    fireEvent.click(screen.getByTestId('open-in-browser-go'))
    fireEvent.click(screen.getByTestId('open-in-browser-copy'))
    const field = (await screen.findByTestId('open-in-browser-link')) as HTMLInputElement
    expect(field.value).toBe('https://allfantasy.ai/signup?utm_source=reddit')
  })
})

describe('the import buttons land on a screen about importing', () => {
  it('matches its headline to the button that was pressed', async () => {
    state.search = 'callbackUrl=%2Fimport&from=import-hero'
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true })))
    render(<AuthV4 mode="signup" />)
    expect((await screen.findByTestId('signup-title')).textContent).toBe('Bring in your league')
  })
})
