// @vitest-environment jsdom
/**
 * /login inside the iOS app: Google sign-in is hidden there (App Store 4.8, and Google refuses
 * OAuth in an embedded WebView), and a Google-created account carries a random password nobody
 * knows. So the sign-in screen tells those people how to get in: set a password via
 * /forgot-password, which works for Google-created accounts (2026-12-02, a user report).
 *
 * The line is rendered for everyone and HIDDEN outside the app by globals.css — jsdom does not
 * apply that stylesheet, so the rule is asserted on the CSS source as well.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('next-auth/react', () => ({ signIn: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))
vi.mock('@/lib/auth/SocialProviderResolver', () => ({ isSocialProviderEnabled: () => false }))

import { AuthV4 } from '@/components/core-app/screens/AuthV4'

afterEach(() => cleanup())

describe('sign-in hint for Google accounts in the iOS app', () => {
  it('points Google-created accounts at setting a password, marked iOS-app-only', async () => {
    render(<AuthV4 mode="signin" />)
    const hint = await screen.findByTestId('signin-google-ios-hint')
    expect(hint.hasAttribute('data-only-in-ios-app')).toBe(true)
    expect(hint.textContent).toBe('Signed up with Google? Set a password with the same email, then sign in here.')
    expect(hint.querySelector('a')?.getAttribute('href')).toBe('/forgot-password')
  })

  it('stays when the person switches to a text code', async () => {
    render(<AuthV4 mode="signin" />)
    fireEvent.click(await screen.findByTestId('signin-use-code'))
    expect(screen.getByTestId('signin-google-ios-hint')).toBeTruthy()
  })

  it('is not on the sign-up screen', () => {
    render(<AuthV4 mode="signup" />)
    expect(screen.queryByTestId('signin-google-ios-hint')).toBeNull()
  })

  it('is hidden outside the app by the global stylesheet', () => {
    const css = readFileSync(path.join(process.cwd(), 'app/globals.css'), 'utf8')
    expect(css).toMatch(/html:not\(\[data-ios-app\]\)\s+\[data-only-in-ios-app\]\s*\{[^}]*display:\s*none/)
  })
})
