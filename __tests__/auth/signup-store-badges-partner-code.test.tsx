// @vitest-environment jsdom
/**
 * /signup hides the App Store / Google Play badges for a friend who came through a commissioner's
 * Partner Code link (/with/CODE → /signup?code=CODE). The code attaches only at a web signup, so a
 * badge that moved the signup into the app would cost the commissioner the referral.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

let search = new URLSearchParams()
vi.mock('next-auth/react', () => ({ signIn: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => search,
}))
vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))
vi.mock('@/lib/auth/SocialProviderResolver', () => ({ isSocialProviderEnabled: () => false }))
vi.mock('@/lib/platform/isTrustedWebActivity', () => ({ isTrustedWebActivity: () => false }))

import { AuthV4 } from '@/components/core-app/screens/AuthV4'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  search = new URLSearchParams()
})

describe('sign-up via a team invitation', () => {
  it('names the league from its public preview without sharing seat or auto-join parameters', async () => {
    search = new URLSearchParams({ callbackUrl: '/join?code=TEAM42&go=1&team=roster-01234' })
    const preview = vi.fn(async (_url: string) => Response.json({ leagueId: 'L1', name: 'Pirate Bowl' }))
    vi.stubGlobal('fetch', preview)
    render(<AuthV4 mode="signup" />)
    await screen.findByText(/Pirate Bowl/)
    expect(screen.getByTestId('signup-title').textContent).toContain('Pirate Bowl')
    expect(preview.mock.calls.some(([url]) => url === '/api/leagues/join/preview?code=TEAM42')).toBe(true)
  })
})

describe('sign-up store badges and Partner Codes', () => {
  it('shows the badges on a plain /signup', async () => {
    render(<AuthV4 mode="signup" />)
    expect(await screen.findByTestId('signup-store-badges')).toBeTruthy()
  })

  it('hides them when the friend arrived with a partner code', async () => {
    search = new URLSearchParams('code=TheCiege')
    render(<AuthV4 mode="signup" />)
    await screen.findByTestId('signup-title') // the sign-up card has rendered
    expect(screen.queryByTestId('signup-store-badges')).toBeNull()
  })
})
