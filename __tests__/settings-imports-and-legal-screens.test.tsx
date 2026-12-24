// @vitest-environment jsdom
import React from 'react'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LegacyImportSettingsSection } from '@/app/settings/components/sections/LegacyImportSettingsSection'
import { LegalSettingsSection } from '@/app/settings/components/sections/LegalSettingsSection'
import {
  briefScreenMessages,
  importsScreenMessages,
  legalScreenMessages,
} from '@/app/settings/components/sections/moreScreensMessages'
import { referralMessages } from '@/components/referral/referralMessages'
import { avatarCropMessages } from '@/components/identity/avatarCropMessages'
import { LanguageProviderClient } from '@/components/i18n/LanguageProviderClient'
import { IMPORT_PROVIDER_UI_OPTIONS } from '@/lib/league-import/provider-ui-config'
import { missingMessages } from '@/lib/i18n/messages'

/** What /api/user/legacy-import-status really answers: Sleeper described, the rest `available: false`. */
const status = (sleeper: Record<string, unknown>, username: string | null) => ({
  sleeperUsername: username,
  providers: {
    sleeper: { linked: Boolean(username), importStatus: null, available: true, ...sleeper },
    ...Object.fromEntries(
      ['yahoo', 'espn', 'mfl', 'fleaflicker', 'fantrax'].map((id) => [id, { linked: false, importStatus: null, available: false }]),
    ),
  },
})

function stub(importStatus: unknown, leagues: unknown[] = []) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/league/list')) return new Response(JSON.stringify({ leagues }))
      if (importStatus instanceof Error) return new Response('{}', { status: 500 })
      return new Response(JSON.stringify(importStatus))
    }),
  )
}

const league = (n: number, platform: string) => ({
  id: `${platform}-${n}`, name: `${platform} league ${n}`, platform, platformLeagueId: String(n), navigationLeagueId: `${platform}-${n}`,
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

const imports = () => render(<LanguageProviderClient><LegacyImportSettingsSection /></LanguageProviderClient>)

describe('Settings › Import past seasons', () => {
  it('offers every platform the importer takes, and calls none of them "coming soon"', async () => {
    stub(status({}, null))
    imports()
    await screen.findByTestId('legacy-last-updated')
    const open = IMPORT_PROVIDER_UI_OPTIONS.filter((o) => o.available)
    expect(open.length).toBeGreaterThan(1)
    for (const { provider } of open) {
      const row = screen.getByTestId(`import-platform-${provider}`)
      expect(within(row).queryByText(/coming soon/i), provider).toBeNull()
      expect(row.hasAttribute('data-hide-in-ios-app'), provider).toBe(false)
      if (provider !== 'sleeper') {
        expect(within(row).getByRole('link').getAttribute('href')).toBe(`/import?provider=${provider}`)
      }
    }
  })

  it('still offers the other platforms when Sleeper’s status cannot be read', async () => {
    stub(new Error('down'))
    imports()
    expect(await screen.findByTestId('legacy-status-retry')).toBeTruthy()
    expect(within(screen.getByTestId('import-platform-espn')).getByRole('link')).toBeTruthy()
  })

  it('shows why a Sleeper import failed, with a way to retry it', async () => {
    stub(status({ importStatus: 'failed', error: 'Provider timeout' }, '@me'))
    imports()
    const row = await screen.findByTestId('import-platform-sleeper')
    expect((await within(row).findByRole('alert')).textContent).toContain('Provider timeout')
    expect(within(row).getByRole('link', { name: 'Retry import' }).getAttribute('href')).toContain('retry=1')
  })

  it('says how many leagues came from each platform', async () => {
    stub(status({}, null), [league(1, 'espn'), league(2, 'espn'), league(1, 'yahoo')])
    imports()
    await waitFor(() =>
      expect(screen.getByTestId('import-platform-espn').textContent).toContain('2 leagues imported'),
    )
    expect(screen.getByTestId('import-platform-yahoo').textContent).toContain('1 league imported')
    expect(screen.getByTestId('import-platform-mfl').textContent).not.toContain('imported')
  })

  it('lists the first screenful of a long account, then all of it on request', async () => {
    stub(status({}, null), Array.from({ length: 30 }, (_, i) => league(i + 1, 'espn')))
    imports()
    const more = await screen.findByTestId('imported-leagues-show-all')
    expect(screen.queryByText('espn league 30')).toBeNull()
    more.click()
    expect(await screen.findByText('espn league 30')).toBeTruthy()
    expect(screen.queryByTestId('imported-leagues-show-all')).toBeNull()
  })
})

describe('Settings › Legal', () => {
  const legal = (state: Record<string, unknown>) =>
    render(
      <LanguageProviderClient>
        <LegalSettingsSection profile={{ settings: { legalAcceptanceState: state } } as never} />
      </LanguageProviderClient>,
    )

  it('marks only the documents that were agreed to', () => {
    legal({ ageVerified: true, termsAccepted: true, disclaimerAccepted: true, acceptedAt: '2026-08-10T12:00:00Z' })
    expect(within(screen.getByTestId('legal-terms')).getByText('Agreed at sign-up')).toBeTruthy()
    expect(within(screen.getByTestId('legal-privacy')).queryByText('Agreed at sign-up')).toBeNull()
    expect(screen.getByTestId('legal-age').textContent).toContain('Confirmed')
    expect(screen.getByText(/You agreed on August 10, 2026/)).toBeTruthy()
  })

  it('a missing record reads as missing, never as a refusal', () => {
    legal({ ageVerified: false, termsAccepted: false, disclaimerAccepted: false, acceptedAt: null })
    expect(screen.queryByText('Agreed at sign-up')).toBeNull()
    expect(screen.getByTestId('legal-age').textContent).toContain('Not recorded')
    expect(screen.queryByText('No')).toBeNull()
  })
})

it('every new string exists in Spanish', () => {
  for (const catalog of [importsScreenMessages, legalScreenMessages, briefScreenMessages, referralMessages, avatarCropMessages]) {
    expect(missingMessages(catalog as never, 'es')).toEqual([])
  }
})
