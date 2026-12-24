// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { missingMessages } from '@/lib/i18n/messages'

/*
 * Security, Preferences and Account in Spanish. The passkey card was English on every line, and the
 * device's name for its unlock ("a passkey", "your fingerprint") came from a helper that only speaks
 * English — the sign-in page already translates it, so the card uses that.
 */

const h = vi.hoisted(() => ({ unlock: 'a passkey' }))
vi.mock('@/lib/pwa/signOutAndPurge', () => ({ signOutAndPurge: vi.fn() }))
vi.mock('@/lib/auth/passkey-client', () => ({
  addPasskey: async () => ({ ok: true }),
  canUsePasskeys: async () => true,
  deviceUnlockName: () => h.unlock,
}))
vi.mock('@/hooks/useEntitlements', () => ({
  useEntitlements: () => ({ loading: false, error: null, hasAnyPaid: false, isAdminBypassAccount: false }),
}))
vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a>,
}))
vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  const { translations } = await import('@/lib/i18n/translations')
  const t = (key: string) => translations.es[key] ?? key
  const es = {
    ...actual.defaultLanguageValue,
    language: 'es' as const,
    t,
    tInterpolate: (key: string, vars: Record<string, string | number>) =>
      t(key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars[name] ?? '')),
  }
  return { ...actual, useLanguage: () => es, useOptionalLanguage: () => es }
})

import PasskeysCard from '@/app/settings/components/sections/PasskeysCard'
import { AccountSettingsSection } from '@/app/settings/components/sections/AccountSettingsSection'
import {
  accountScreenMessages,
  passkeyMessages,
  preferencesScreenMessages,
  securityScreenMessages,
} from '@/app/settings/components/sections/accountScreensMessages'

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ passkeys: [{ id: 'p', label: null, createdAt: '2026-01-02T12:00:00Z', lastUsedAt: null }] }))),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it.each([
  ['security', securityScreenMessages],
  ['passkeys', passkeyMessages],
  ['preferences', preferencesScreenMessages],
  ['account', accountScreenMessages],
] as const)('%s has every string in Spanish', (_name, catalog) => {
  expect(missingMessages(catalog as never, 'es')).toEqual([])
})

describe('the passkey card in Spanish', () => {
  it.each([
    ['a passkey', 'Iniciar sesión con una clave de acceso'],
    ['your fingerprint', 'Iniciar sesión con huella digital'],
    ['Face ID', 'Iniciar sesión con Face ID'],
  ])('names %s in Spanish', async (unlock, title) => {
    h.unlock = unlock
    render(<PasskeysCard />)
    expect(await screen.findByText(title)).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/passkey|fingerprint|Remove|Added/)
  })

  it('after setting one up, quotes the sign-in page button exactly', async () => {
    h.unlock = 'your fingerprint'
    render(<PasskeysCard />)
    fireEvent.click(await screen.findByTestId('settings-passkey-add'))
    expect((await screen.findByRole('status')).textContent).toContain('«Inicia sesión con tu huella digital»')
  })
})

it('Account writes the join date in the chosen language', () => {
  render(<AccountSettingsSection accountCreatedAt="2025-09-04T12:00:00Z" planLabel={null} />)
  expect(document.body.textContent).toMatch(/4 de septiembre de 2025/)
  expect(screen.getByTestId('settings-account-billing-link').getAttribute('href')).toBe('/settings?tab=billing')
})
