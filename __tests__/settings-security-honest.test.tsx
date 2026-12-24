// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

/*
 * Settings › Security says what actually happened. Each case here is an answer the server already
 * gave that the screen dropped, or printed as a code.
 */

const h = vi.hoisted(() => ({
  canAdd: false,
  addPasskey: vi.fn(async () => ({ ok: true }) as { ok: boolean; cancelled?: boolean; error?: string }),
}))
vi.mock('@/lib/pwa/signOutAndPurge', () => ({ signOutAndPurge: vi.fn() }))
vi.mock('@/lib/auth/passkey-client', () => ({
  addPasskey: h.addPasskey,
  canUsePasskeys: async () => h.canAdd,
  deviceUnlockName: () => 'Face ID',
}))
vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a>,
}))
vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  return { ...actual, useLanguage: () => actual.defaultLanguageValue }
})

import { SecuritySettingsSection } from '@/app/settings/components/sections/SecuritySettingsSection'

const PROFILE = {
  email: 'manager@example.test',
  emailVerifiedAt: '2026-01-01T00:00:00Z',
  phone: '+15555550100',
  phoneVerifiedAt: '2026-02-01T00:00:00Z',
  hasPassword: true,
}

type Reply = { status?: number; body?: unknown } | 'offline'
let replies: Record<string, Reply>
const calls: string[] = []

function json(reply: Reply) {
  if (reply === 'offline') return Promise.reject(new TypeError('Failed to fetch'))
  return Promise.resolve(new Response(JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200 }))
}

beforeEach(() => {
  h.canAdd = false
  h.addPasskey.mockClear()
  calls.length = 0
  replies = { 'GET /api/user/passkeys': { body: { passkeys: [] } } }
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const key = `${init?.method ?? 'GET'} ${url}`
      calls.push(key)
      return json(replies[key] ?? { status: 404 })
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  document.body.style.overflow = ''
})

const show = (over: Record<string, unknown> = {}) =>
  render(<SecuritySettingsSection profile={{ ...PROFILE, ...over } as never} onRefetch={vi.fn()} />)
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const typeInto = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

async function changePassword(reply: Reply) {
  replies['POST /api/user/password/change'] = reply
  show()
  fireEvent.click(button('Change password'))
  typeInto('Current password', 'OldPassword1')
  typeInto('New password', 'NewPassword1')
  typeInto('Confirm new password', 'NewPassword1')
  fireEvent.click(button('Save new password'))
}

describe('changing the password', () => {
  it('warns when the other devices could NOT be signed out', async () => {
    await changePassword({ body: { ok: true, otherSessionsSignedOut: false } })
    const message = await screen.findByTestId('settings-password-message')
    expect(message.textContent).toMatch(/couldn’t sign out your other devices/i)
    expect(message.textContent).toMatch(/Sign out everywhere/)
  })

  it('says the other devices were signed out when they were', async () => {
    await changePassword({ body: { ok: true, otherSessionsSignedOut: true } })
    expect((await screen.findByTestId('settings-password-message')).textContent).toMatch(/other devices were signed out/i)
    // The form closes on success; the message outlives it.
    expect(screen.queryByLabelText('New password')).toBeNull()
  })

  it.each([
    ['WRONG_PASSWORD', /Current password is incorrect/],
    ['BREACHED_PASSWORD', /known data breach/],
    ['TOO_MANY_ATTEMPTS', /15 minutes/],
  ])('explains %s and keeps the form open', async (error, text) => {
    await changePassword({ status: 400, body: { error, message: 'server words' } })
    expect((await screen.findByTestId('settings-password-message')).textContent).toMatch(text)
    expect(screen.getByLabelText('New password')).toBeTruthy()
  })

  it('says so when the network failed', async () => {
    await changePassword('offline')
    expect((await screen.findByTestId('settings-password-message')).textContent).toMatch(/Couldn't reach AllFantasy/)
  })
})

describe('phone and email errors', () => {
  it('never prints a server code: a number on another account is said in words', async () => {
    replies['POST /api/verify/phone/start'] = { status: 409, body: { error: 'PHONE_ALREADY_IN_USE' } }
    show()
    fireEvent.click(button('Update phone'))
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(button('Send verification code'))
    const message = await screen.findByTestId('settings-phone-message')
    expect(message.textContent).toMatch(/already linked to another account/i)
    expect(document.body.textContent).not.toMatch(/PHONE_ALREADY_IN_USE/)
  })

  it('an unknown code falls back to a sentence', async () => {
    replies['POST /api/verify/phone/start'] = { status: 500, body: { error: 'SOMETHING_NEW' } }
    show()
    fireEvent.click(button('Update phone'))
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(button('Send verification code'))
    expect((await screen.findByTestId('settings-phone-message')).textContent).toBe('Verification failed. Try again.')
  })

  /*
   * A Google or Apple member holds a placeholder password nobody knows, so the server asks for one they
   * cannot give. "Current password is required" sent them looking for a field that is not on the screen.
   */
  it('tells a member with no password to set one first, and does not ask for one', async () => {
    replies['POST /api/user/contact/email'] = { status: 400, body: { error: 'CURRENT_PASSWORD_REQUIRED' } }
    show({ hasPassword: false })
    fireEvent.click(button('Edit email'))
    expect(screen.queryByLabelText('Current password')).toBeNull()
    typeInto('New email', 'next@example.test')
    fireEvent.click(button('Save email'))
    expect((await screen.findByTestId('settings-email-message')).textContent).toMatch(/Set a password first/)
    expect(screen.getByTestId('settings-set-password-link').getAttribute('href')).toBe('/forgot-password')
  })

  it('does not tell a locked-out member to just try again', async () => {
    replies['POST /api/user/contact/email'] = { status: 429, body: { error: 'TOO_MANY_ATTEMPTS' } }
    show()
    fireEvent.click(button('Edit email'))
    typeInto('New email', 'next@example.test')
    typeInto('Current password', 'WrongAgain1')
    fireEvent.click(button('Save email'))
    expect((await screen.findByTestId('settings-email-message')).textContent).toMatch(/15 minutes/)
  })
})

describe('passkeys', () => {
  it('says the list could not be loaded, instead of showing none', async () => {
    replies['GET /api/user/passkeys'] = { status: 503 }
    show()
    const error = await screen.findByTestId('settings-passkeys-error')
    replies['GET /api/user/passkeys'] = { body: { passkeys: [{ id: 'p1', label: 'iPhone', createdAt: '2026-01-02T00:00:00Z', lastUsedAt: null }] } }
    fireEvent.click(within(error).getByRole('button'))
    expect(await screen.findByText('iPhone')).toBeTruthy()
    expect(screen.queryByTestId('settings-passkeys-error')).toBeNull()
  })

  it('asks before removing one', async () => {
    replies['GET /api/user/passkeys'] = { body: { passkeys: [{ id: 'p1', label: 'iPhone', createdAt: '2026-01-02T00:00:00Z', lastUsedAt: null }] } }
    replies['DELETE /api/user/passkeys/p1'] = {}
    show()
    fireEvent.click(await screen.findByTestId('settings-passkey-remove'))
    expect((await screen.findByTestId('settings-confirm-dialog')).textContent).toMatch(/iPhone/)
    expect(calls).not.toContain('DELETE /api/user/passkeys/p1')
    fireEvent.click(screen.getByTestId('settings-confirm-accept'))
    await waitFor(() => expect(calls).toContain('DELETE /api/user/passkeys/p1'))
  })
})
