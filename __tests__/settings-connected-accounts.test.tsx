// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

/*
 * Settings › Connected Accounts: what each control does when the easy path is not the one taken —
 * a sign-in provider whose email will not match, a list that cannot be read, a disconnect that
 * throws, and Spotify as the only way in.
 */

const params = vi.hoisted(() => ({ value: new URLSearchParams('tab=connected') }))
const accounts = vi.hoisted(() => ({
  getConnectedAccounts: vi.fn(),
  disconnectConnectedAccount: vi.fn(),
}))
const signIn = vi.hoisted(() => vi.fn(async () => undefined))

vi.mock('next/navigation', () => ({ useSearchParams: () => params.value }))
vi.mock('next-auth/react', () => ({ signIn }))
// The real English copy, so these assertions read what a person sees.
vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  return { ...actual, useLanguage: () => actual.defaultLanguageValue }
})
vi.mock('@/lib/connected-accounts', async () => {
  const view = await vi.importActual<typeof import('@/lib/connected-accounts/ProviderFallbackViewService')>(
    '@/lib/connected-accounts/ProviderFallbackViewService',
  )
  const resolver = await vi.importActual<typeof import('@/lib/connected-accounts/ProviderConnectionResolver')>(
    '@/lib/connected-accounts/ProviderConnectionResolver',
  )
  return {
    getConnectedAccounts: accounts.getConnectedAccounts,
    disconnectConnectedAccount: accounts.disconnectConnectedAccount,
    getProviderConnectAction: resolver.getProviderConnectAction,
    // The real rule: these tests are about what the screen does with its answer.
    canDisconnectProvider: view.canDisconnectProvider,
  }
})
vi.mock('@/components/settings/EspnCookieConnection', () => ({ EspnCookieConnection: () => null }))
vi.mock('@/components/settings/MflApiKeyConnection', () => ({ MflApiKeyConnection: () => null }))
vi.mock('@/components/core-app/import/ConnectedPlatforms', () => ({ ConnectedPlatforms: () => null }))

import { ConnectedAccountsSettingsSection } from '@/app/settings/components/sections/ConnectedAccountsSettingsSection'
import { connectedScreenMessages } from '@/app/settings/components/sections/settingsScreensMessages'
import { getConnectedAccounts as realGetConnectedAccounts } from '@/lib/connected-accounts/ConnectedAccountService'
import { missingMessages } from '@/lib/i18n/messages'

const provider = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: id === 'google' ? 'Google' : id === 'apple' ? 'Apple' : 'Spotify',
  configured: true,
  linked: false,
  ...over,
})

const PROFILE = { email: 'owner@example.test', hasPassword: true, discordUserId: null }

function show(providers: unknown[], profile: Record<string, unknown> = PROFILE, query = 'tab=connected') {
  params.value = new URLSearchParams(query)
  accounts.getConnectedAccounts.mockResolvedValue({ providers, ok: true })
  return render(<ConnectedAccountsSettingsSection profile={profile as never} onRefetchProfile={() => {}} />)
}
const row = (id: string) => screen.findByTestId(`settings-signin-${id}`)
const banner = () => screen.getByTestId('settings-connected-status').textContent ?? ''

beforeEach(() => {
  accounts.getConnectedAccounts.mockReset()
  accounts.disconnectConnectedAccount.mockReset()
  signIn.mockClear()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.style.overflow = ''
})

describe('linking a sign-in provider', () => {
  /*
   * Sign-in matches a provider to an account by email and never learns who pressed Connect, so a
   * Google account with another email signs the person in to a different account. The screen says
   * which email to pick BEFORE the redirect.
   */
  it('names the email to pick before it redirects, and does nothing on Cancel', async () => {
    show([provider('google')])
    fireEvent.click(within(await row('google')).getByRole('button', { name: 'Connect' }))
    const dialog = await screen.findByTestId('settings-confirm-dialog')
    expect(dialog.textContent).toMatch(/Link Google to this account\?/)
    expect(dialog.textContent).toMatch(/owner@example\.test/)
    expect(dialog.textContent).toMatch(/separate AllFantasy account/)
    fireEvent.click(screen.getByTestId('settings-confirm-cancel'))
    await waitFor(() => expect(screen.queryByTestId('settings-confirm-dialog')).toBeNull())
    expect(signIn).not.toHaveBeenCalled()
  })

  it('starts the provider sign-in, back to this tab, once confirmed', async () => {
    show([provider('google')])
    fireEvent.click(within(await row('google')).getByRole('button', { name: 'Connect' }))
    await screen.findByTestId('settings-confirm-dialog')
    fireEvent.click(screen.getByTestId('settings-confirm-accept'))
    await waitFor(() => expect(signIn).toHaveBeenCalledWith('google', { callbackUrl: '/settings?tab=connected' }))
  })

  it('does not start a link that cannot work: an account with no email has nothing to match', async () => {
    show([provider('google')], { ...PROFILE, email: null })
    fireEvent.click(within(await row('google')).getByRole('button', { name: 'Connect' }))
    await waitFor(() => expect(banner()).toMatch(/no email yet/))
    expect(screen.queryByTestId('settings-confirm-dialog')).toBeNull()
    expect(signIn).not.toHaveBeenCalled()
  })
})

describe('the sign-in list', () => {
  it('says it could not be read — an unreadable list is not "nothing to link"', async () => {
    params.value = new URLSearchParams('tab=connected')
    accounts.getConnectedAccounts.mockResolvedValue({ providers: [], ok: false })
    render(<ConnectedAccountsSettingsSection profile={PROFILE as never} onRefetchProfile={() => {}} />)
    expect((await screen.findByTestId('settings-signin-load-error')).textContent).toMatch(/couldn’t load/)
    expect(screen.queryByText(/No other sign-in methods/)).toBeNull()
  })

  it('reports a non-OK response as a failure rather than an empty list', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
    expect(await realGetConnectedAccounts()).toEqual({ providers: [], ok: false })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    expect(await realGetConnectedAccounts()).toEqual({ providers: [], ok: false })
  })

  it('keeps Spotify out of it — Spotify is one connection, under Apps', async () => {
    show([provider('google', { linked: true }), provider('spotify', { linked: true })])
    await row('google')
    expect(screen.queryByTestId('settings-signin-spotify')).toBeNull()
    expect(screen.getByTestId('settings-connected-spotify').textContent).toMatch(/Connected/)
  })

  it('marks the only sign-in method as protected when there is no password', async () => {
    show([provider('google', { linked: true })], { ...PROFILE, hasPassword: false })
    const google = await row('google')
    expect(google.textContent).toMatch(/Your only sign-in method/)
    expect(within(google).queryByRole('button')).toBeNull()
  })
})

describe('disconnecting', () => {
  it('warns what is left when the last provider goes', async () => {
    show([provider('google', { linked: true })])
    fireEvent.click(within(await row('google')).getByRole('button', { name: 'Disconnect' }))
    const dialog = await screen.findByTestId('settings-confirm-dialog')
    expect(dialog.textContent).toMatch(/you sign in with your email and password/)
    expect(dialog.textContent).toMatch(/never set a password/)
  })

  it('frees the row and says so when the request throws', async () => {
    accounts.disconnectConnectedAccount.mockRejectedValue(new Error('offline'))
    show([provider('google', { linked: true }), provider('apple', { linked: true })])
    fireEvent.click(within(await row('google')).getByRole('button', { name: 'Disconnect' }))
    await screen.findByTestId('settings-confirm-dialog')
    fireEvent.click(screen.getByTestId('settings-confirm-accept'))
    await waitFor(() => expect(banner()).toMatch(/Could not disconnect/))
    // It used to stay on "Disconnecting…", disabled, for good.
    const button = within(await row('google')).getByRole('button', { name: 'Disconnect' }) as HTMLButtonElement
    expect(button.disabled).toBe(false)
  })

  it('will not remove Spotify when it is the only way in — and sends nothing', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    show([provider('spotify', { linked: true })], { ...PROFILE, hasPassword: false, spotifyConnectedAt: '2026-09-01T00:00:00Z' })
    await waitFor(() => expect(accounts.getConnectedAccounts).toHaveBeenCalled())
    fireEvent.click(await screen.findByTestId('settings-disconnect-spotify'))
    await waitFor(() => expect(banner()).toMatch(/only way you sign in/))
    expect(screen.queryByTestId('settings-confirm-dialog')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows the server’s refusal for Spotify as the lockout it is', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"LOCKOUT_RISK"}', { status: 409 })))
    show([], { ...PROFILE, spotifyConnectedAt: '2026-09-01T00:00:00Z' })
    fireEvent.click(await screen.findByTestId('settings-disconnect-spotify'))
    await screen.findByTestId('settings-confirm-dialog')
    fireEvent.click(screen.getByTestId('settings-confirm-accept'))
    await waitFor(() => expect(banner()).toMatch(/only way you sign in/))
  })
})

describe('a connect result in the address', () => {
  it('is shown once and then taken out of the address', async () => {
    const replace = vi.spyOn(window.history, 'replaceState')
    window.history.pushState(null, '', '/settings?tab=connected&yahoo_error=token_failed')
    show([], PROFILE, 'tab=connected&yahoo_error=token_failed')
    await waitFor(() => expect(banner()).toMatch(/Yahoo couldn’t be connected/))
    expect(screen.getByTestId('settings-connected-status').getAttribute('role')).toBe('alert')
    expect(replace).toHaveBeenCalledWith(null, '', '/settings?tab=connected')
  })

  it('leaves the address alone when there is nothing to report (control)', async () => {
    const replace = vi.spyOn(window.history, 'replaceState')
    show([])
    await waitFor(() => expect(accounts.getConnectedAccounts).toHaveBeenCalled())
    expect(replace).not.toHaveBeenCalled()
    expect(screen.queryByTestId('settings-connected-status')).toBeNull()
  })
})

describe('Connected Accounts copy', () => {
  it('has every string in Spanish too', () => {
    expect(missingMessages(connectedScreenMessages, 'es')).toEqual([])
  })
})
