import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'

/**
 * The signed-in home sends a new account to /demo ("See a sample league first"). The demo was built for
 * strangers: every way out of it was a sign-up form. Someone with an account gets home and the import.
 */
const h = vi.hoisted(() => ({ status: 'unauthenticated' as string }))
vi.mock('next-auth/react', () => ({ useSession: () => ({ status: h.status, data: null }) }))
vi.mock('next/navigation', () => ({ usePathname: () => '/demo', useRouter: () => ({ push: vi.fn() }) }))

import { DemoCoreShell } from '@/components/demo-league/DemoCoreShell'
import { demoHrefFor } from '@/lib/demo-league/demoLinks'

const RAIL = [{ href: '/demo', name: 'AllFantasy Demo League', image: null, mark: 'AF', theme: 'dynasty' as const }]
const shell = (href = '/core/portfolio?league=x') => (
  <DemoCoreShell rail={RAIL}>
    <a href={href}>Portfolio</a>
    <a href="/core/trades?league=x">Trades link</a>
  </DemoCoreShell>
)
const hrefOf = (name: string) => screen.getByRole('link', { name }).getAttribute('href')

beforeEach(() => {
  h.status = 'unauthenticated'
})
afterEach(cleanup)

describe('ways out of the demo', () => {
  it('a visitor is offered sign-up', async () => {
    render(shell())
    expect(hrefOf('Sign up free')).toBe('/signup')
    expect(screen.queryByRole('link', { name: 'Back to home' })).toBeNull()
    await waitFor(() => expect(hrefOf('Portfolio')).toBe('/signup'))
    expect(hrefOf('Trades link')).toBe('/demo/trades')
  })

  it('someone signed in gets their home and the import, never a sign-up form', async () => {
    h.status = 'authenticated'
    const { container } = render(shell())
    expect(hrefOf('Back to home')).toBe('/core')
    await waitFor(() => expect(hrefOf('Portfolio')).toBe('/import'))
    expect(hrefOf('Trades link')).toBe('/demo/trades')
    expect(container.querySelector('a[href="/signup"]')).toBeNull()
  })

  it('corrects links it already rewrote when the session arrives late, and follows a link the screen changes', async () => {
    h.status = 'loading'
    const view = render(shell())
    await waitFor(() => expect(hrefOf('Portfolio')).toBe('/signup'))
    h.status = 'authenticated'
    view.rerender(shell())
    await waitFor(() => expect(hrefOf('Portfolio')).toBe('/import'))
    view.rerender(shell('/core/standings?league=x'))
    await waitFor(() => expect(hrefOf('Portfolio')).toBe('/demo/standings'))
  })

  it('only the signed-in destinations change', () => {
    expect(demoHrefFor('/settings', '/demo')).toBe('/signup')
    expect(demoHrefFor('/settings', '/demo', '/import')).toBe('/import')
    expect(demoHrefFor('/core/standings', '/demo', '/import')).toBe('/demo/standings')
    expect(demoHrefFor('/pricing', '/demo', '/import')).toBeNull()
  })
})
