/**
 * Copy-paste import is open to everyone (2026-12-23), which changes what the public sees on /import.
 *
 *   - The panel's first line said "Yahoo hasn't opened its data to us yet". True while Yahoo was coming
 *     soon; false for every user now that Yahoo's own connection is live.
 *   - The panel sat under EVERY platform's form. That was invisible while only allowlisted accounts got
 *     it; open to everyone, it put a Yahoo link under the Sleeper and ESPN forms.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { IMPORT_PROVIDER_UI_OPTIONS } from '@/lib/league-import/provider-ui-config'

vi.mock('@/components/core-app/import/yahooCopyPaste', () => ({
  OPEN_YAHOO_COPY_PASTE_EVENT: 'af:test-open-yahoo',
  openYahooCopyPaste: () => {},
  useYahooCopyPasteEnabled: () => true,
}))
vi.mock('@/lib/league-import/LeagueCreationImportSubmissionService', () => ({
  discoverProviderLeagues: async () => ({ ok: false, error: 'needs an identifier' }),
  submitImportCreation: vi.fn(),
  fetchImportPreview: vi.fn(),
}))
vi.mock('posthog-js', () => ({ default: { capture: vi.fn() } }))
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}))

import ImportV4 from '@/components/core-app/screens/ImportV4'
import { YahooSnapshotImport } from '@/components/core-app/import/YahooSnapshotImport'

const PANEL_LINK = /Yahoo league\? Import it by copy-paste/
const yahoo = IMPORT_PROVIDER_UI_OPTIONS.find((o) => o.provider === 'yahoo')!
const wasAvailable = yahoo.available

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) =>
      String(input).includes('/api/league/auth')
        ? { ok: true, json: async () => ({ auths: [] }) }
        : { ok: false, status: 404, json: async () => ({}) },
    ) as unknown as typeof fetch,
  )
})
afterEach(() => {
  cleanup()
  yahoo.available = wasAvailable
  vi.unstubAllGlobals()
})

describe('the copy-paste panel, open to everyone', () => {
  it('does not claim Yahoo is closed while Yahoo is live', () => {
    yahoo.available = true
    render(<YahooSnapshotImport />)
    expect(screen.getByText(/Can't connect your Yahoo account, or would rather not\?/)).toBeTruthy()
    expect(screen.queryByText(/hasn't opened its data/)).toBeNull()
  })

  it('still says Yahoo is not open when it is switched back to coming soon', () => {
    yahoo.available = false
    render(<YahooSnapshotImport />)
    expect(screen.getByText(/Yahoo hasn't opened its data to us yet/)).toBeTruthy()
    expect(screen.queryByText(/Can't connect your Yahoo account/)).toBeNull()
  })

  it('is on the Yahoo screen', () => {
    yahoo.available = true
    render(<ImportV4 defaultProvider="yahoo" />)
    expect(screen.getByText(PANEL_LINK)).toBeTruthy()
  })

  it.each(['sleeper', 'espn', 'mfl'] as const)('is not under the %s form', (provider) => {
    yahoo.available = true
    render(<ImportV4 defaultProvider={provider} />)
    expect(document.querySelector('[data-testid="import-discovery-account"]')).toBeTruthy()
    expect(screen.queryByText(PANEL_LINK)).toBeNull()
  })

  it('is reachable from the Yahoo screen while Yahoo is coming soon, through its own button', () => {
    yahoo.available = false
    render(<ImportV4 defaultProvider="yahoo" />)
    expect(screen.getByRole('button', { name: /Import by copy-paste/ })).toBeTruthy()
    expect(screen.getByText(PANEL_LINK)).toBeTruthy()
  })
})
