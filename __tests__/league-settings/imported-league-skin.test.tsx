import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Picking a league skin on an IMPORTED league (Sleeper, Yahoo, ESPN…). Both places its settings open are
 * rendered for real, with only the network stubbed: /core/league-settings, and the league page's window.
 */
const h = vi.hoisted(() => ({ refresh: vi.fn(), toastError: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {}, refresh: h.refresh }),
  usePathname: () => '/core/league-settings',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: h.toastError } }))
vi.mock('next/dynamic', async () => {
  const { lazy, Suspense, createElement } = await import('react')
  return {
    default: (load: () => Promise<any>) => {
      if (!String(load).includes('ImportedLeagueSkin')) return () => null
      const C = lazy(() => load().then((m) => ({ default: m.default ?? m })))
      return (props: any) => createElement(Suspense, { fallback: null }, createElement(C, props))
    },
  }
})
vi.mock('@/components/i18n/LanguageProviderClient', async () => {
  const { translations: dict } = await import('@/lib/i18n/translations')
  const t = (k: string) => dict.en[k] ?? k
  return { useLanguage: () => ({ language: 'en', t, setLanguage: () => {} }), useOptionalLanguage: () => ({ language: 'en', t }) }
})
vi.mock('@/app/league/[leagueId]/components/LeagueSettingsSubPanels', () => ({ SettingsSubPanelBody: () => null }))
vi.mock('@/app/league/[leagueId]/components/CommissionerLeagueSettingsShell', () => ({ CommissionerLeagueSettingsShell: () => null }))
vi.mock('@/components/i18n/LanguageToggle', () => ({ default: () => null }))
vi.mock('@/components/theme/ThemeModeSelect', () => ({ ThemeModeSelect: () => null }))
vi.mock('@/hooks/useSubscriptionGate', () => ({ SubscriptionGateProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }))

import { LeagueSettingsModal } from '@/app/league/[leagueId]/components/LeagueSettingsModal'
import { LeagueSettingsScreen } from '@/components/core-app/screens/LeagueSettingsScreen'
import { LEAGUE_SKINS_HIDDEN_STORAGE_KEY } from '@/hooks/useLeagueSkinsHidden'
import { clearSavedLeagueOverrides } from '@/lib/league-settings/savedLeagueOverrides'
import { LEAGUE_CUSTOM_SKIN_SETTINGS_KEY as KEY, LEAGUE_CUSTOM_SKINS } from '@/lib/league/leagueCustomSkin'

type Call = { url: string; body: any }
let patches: Call[]
let server: { canEdit: boolean; plan: boolean; settings: Record<string, unknown>; refuse: boolean }

beforeEach(() => {
  patches = []
  server = { canEdit: true, plan: true, settings: {}, refuse: false }
  h.refresh.mockReset()
  h.toastError.mockReset()
  clearSavedLeagueOverrides()
  window.localStorage.clear()
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} })))
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    const reply = (json: unknown, status = 200) => new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } })
    if (init?.method === 'PATCH') {
      patches.push({ url, body: JSON.parse(String(init.body)) })
      return server.refuse ? reply({ error: 'League skins need AF Commissioner.' }, 403) : reply({ ok: true })
    }
    if (!url.startsWith('/api/league/settings?')) return reply({}, 404)
    return reply({
      canEdit: server.canEdit, hasAfCommissionerSub: server.plan, settingsSnapshot: server.settings,
      league: { id: 'L1', name: 'Kingdom North', platform: 'sleeper', sport: 'NFL', season: 2026, teamCount: 12, leagueType: 'pirate', teams: [] },
      settings: null,
    })
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const PLACES = {
  '/core/league-settings': async () => {
    render(<LeagueSettingsScreen league={{ id: 'L1', name: 'Kingdom North', platform: 'sleeper', sport: 'NFL', isCommissioner: true }} userId="u1" />)
    // My Settings opens first; the skin is with the league's rules.
    fireEvent.click(await screen.findByRole('tab', { name: /League Setup/ }))
    await screen.findByTestId('league-settings-skin-now', {}, { timeout: 30_000 })
    const change = screen.queryByRole('button', { name: 'Change skin' })
    if (change) fireEvent.click(change)
  },
  'the league page’s settings window': async () => {
    render(
      <LeagueSettingsModal
        open onClose={() => {}} userId="u1" userTeam={null} sleeperLeagueId="s1" isCommissioner isHeadCommissioner sleeperMemberMap={{} as never} onGoToDraftTab={() => {}}
        league={{ id: 'L1', platform: 'sleeper', platformLeagueId: 's1', leagueSize: 12, isDynasty: false, leagueType: 'pirate', scoring: 'PPR', status: 'in_season', settings: server.settings } as never}
        displayLeague={{ id: 'L1', name: 'Kingdom North', season: 2026, teamCount: 12, format: 'Redraft', scoring: 'PPR', status: 'in_season' } as never}
      />,
    )
  },
}
// The hub loads the card on demand, which can take seconds the first time on a busy machine.
vi.setConfig({ testTimeout: 60_000 })
const option = (skin: string) => screen.findByTestId(`league-skin-option-${skin}`, {}, { timeout: 30_000 })

describe.each(Object.entries(PLACES))('the league skin on an imported league: %s', (_place, open) => {
  it('its commissioner sees all eight and picks one, through the save a native league uses', async () => {
    await open()
    for (const skin of LEAGUE_CUSTOM_SKINS) expect(((await option(skin)) as HTMLButtonElement).disabled, skin).toBe(false)
    expect(screen.queryByTestId('league-skin-upgrade')).toBeNull()
    fireEvent.click(await option('cyberpunk'))
    await waitFor(() => expect(patches).toEqual([{ url: '/api/leagues/L1/settings', body: { section: 'general', updates: { leagueSkin: 'cyberpunk' } } }]), { timeout: 3000 })
    expect((await option('cyberpunk')).getAttribute('aria-checked')).toBe('true')
  })

  it('shows the skin that is on, and turning it off is free without the plan', async () => {
    server.settings = { [KEY]: 'noir' }
    server.plan = false
    await open()
    expect((await option('noir')).getAttribute('aria-checked')).toBe('true')
    // Locked, still visible, with the way to unlock it.
    expect(((await option('cyberpunk')) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByTestId('league-skin-upgrade').getAttribute('href')).toContain('plan=commissioner')
    fireEvent.click(await option('standard'))
    await waitFor(() => expect(patches.at(-1)?.body.updates).toEqual({ leagueSkin: 'standard' }), { timeout: 3000 })
  })

  it('a refused save goes back to the skin the league still has', async () => {
    server.settings = { [KEY]: 'noir' }
    server.refuse = true
    await open()
    fireEvent.click(await option('cyberpunk'))
    await waitFor(() => expect(h.toastError).toHaveBeenCalledWith('League skins need AF Commissioner.'), { timeout: 3000 })
    await waitFor(async () => expect((await option('noir')).getAttribute('aria-checked')).toBe('true'))
    expect((await option('cyberpunk')).getAttribute('aria-checked')).toBe('false')
  })

  it('a member cannot pick, and can still turn skins off for themselves', async () => {
    server.canEdit = false
    server.settings = { [KEY]: 'noir' }
    await open()
    const show = await screen.findByRole('switch', { name: 'Show league skins' }, { timeout: 30_000 })
    // /core tells a member the look and stops there; the window lists the skins, none of them theirs to press.
    for (const tile of screen.queryAllByRole('radio')) expect((tile as HTMLButtonElement).disabled, tile.dataset.testid).toBe(true)
    expect(screen.queryByRole('button', { name: 'Change skin' })).toBeNull()
    fireEvent.click(show)
    expect(window.localStorage.getItem(LEAGUE_SKINS_HIDDEN_STORAGE_KEY)).toBe('1')
    expect(patches).toEqual([])
  })
})

describe('after a save on /core', () => {
  it('reads the page again, so the league wears the new skin at once', async () => {
    await PLACES['/core/league-settings']()
    fireEvent.click(await option('synthwave-sunset'))
    await waitFor(() => expect(h.refresh).toHaveBeenCalled(), { timeout: 3000 })
  })
})
