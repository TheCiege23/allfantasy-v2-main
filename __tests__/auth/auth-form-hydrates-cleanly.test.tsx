// @vitest-environment jsdom
/**
 * /login and /signup server-render the auth form (2026-12-11). Before, the whole server response was
 * a "Loading…" shell and the form appeared only after every script had run: a 6.2 s LCP on a phone.
 *
 * What makes that safe is that the server and the browser draw the SAME form. This renders it the
 * way the server does — with the providers' secret credentials in the environment, as on Railway —
 * then hydrates that HTML the way the browser does, where those secrets do not exist, and fails on
 * any mismatch React reports.
 */
import React, { act } from 'react'
import { renderToString } from 'react-dom/server'
import { hydrateRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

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

import { AuthV4 } from '@/components/core-app/screens/AuthV4'

/** Present on the server only: the browser bundle never sees them. */
const SERVER_ONLY = {
  GOOGLE_CLIENT_ID: 'server-only-id',
  GOOGLE_CLIENT_SECRET: 'server-only-secret',
  APPLE_CLIENT_ID: 'server-only-apple',
  APPLE_CLIENT_SECRET: 'server-only-apple-secret',
  DISCORD_CLIENT_ID: 'server-only-discord',
  DISCORD_CLIENT_SECRET: 'server-only-discord-secret',
}

afterEach(() => {
  for (const key of Object.keys(SERVER_ONLY)) delete process.env[key]
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

async function serverThenBrowser(mode: 'signin' | 'signup') {
  Object.assign(process.env, SERVER_ONLY)
  const html = renderToString(<AuthV4 mode={mode} />)
  for (const key of Object.keys(SERVER_ONLY)) delete process.env[key]

  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) })))
  const container = document.createElement('div')
  container.innerHTML = html
  document.body.appendChild(container)

  const recoverable: unknown[] = []
  const consoleErrors: string[] = []
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    consoleErrors.push(args.map(String).join(' '))
  })
  let root: ReturnType<typeof hydrateRoot> | null = null
  await act(async () => {
    root = hydrateRoot(container, <AuthV4 mode={mode} />, {
      onRecoverableError: (error) => recoverable.push(error),
    })
  })
  await act(async () => {
    root?.unmount()
  })
  const hydrationErrors = consoleErrors.filter((line) => /hydrat|did not match|server rendered/i.test(line))
  return { html, recoverable, hydrationErrors }
}

describe('the auth form is server-rendered and hydrates cleanly', () => {
  it.each(['signin', 'signup'] as const)('%s: the server HTML is the form, not a loading shell', async (mode) => {
    const { html } = await serverThenBrowser(mode)
    expect(html).toContain(mode === 'signin' ? 'name="login"' : 'type="email"')
    expect(html).not.toContain('Loading…')
  })

  it.each(['signin', 'signup'] as const)('%s: no hydration mismatch when the server can see provider secrets', async (mode) => {
    const { recoverable, hydrationErrors } = await serverThenBrowser(mode)
    expect(recoverable.map(String)).toEqual([])
    expect(hydrationErrors).toEqual([])
  })

  it('[control] the server draws the same provider buttons the browser does', async () => {
    const { html } = await serverThenBrowser('signup')
    // No NEXT_PUBLIC_ENABLE_* flag is set here, so the browser shows no provider: the server must not either.
    expect(html).not.toContain('data-provider="google"')
    expect(html).not.toContain('data-provider="discord"')
  })
})
