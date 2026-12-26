/**
 * The IDP roster page on League Settings.
 *
 * 🛑 No button on the league screen opened it (2026-12-26). It lived only in the older settings window, which an
 * AllFantasy league no longer opens, so a commissioner whose IDP league had no defensive spots had no way to the page that adds them.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'

import { translations } from '@/lib/i18n/translations'

const reader = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  const value = () => ({ t: (key: string) => translations[reader.language]?.[key] ?? key, language: reader.language, setLanguage: () => {}, tInterpolate: (key: string) => key })
  return { ...actual, useLanguage: value, useOptionalLanguage: value }
})

import { LeagueSettingsHubView, rulesEditorFor, type HubCallbacks, type HubViewData } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { InlineSettingsEditor, inlineSubPageFor } from '@/components/league-settings/hub/InlineSettingsEditor'
import { hubTabForSubPage } from '@/components/league-settings/hub/hubEditorRouting'
import { SUB_PAGE_TITLES } from '@/components/league-settings/home/LeagueSettingsSubPageTitles'
import { newIdpLeagueSlots } from '@/lib/idp/idpLineup'
import { buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildRosterItems, buildTypeRuleGroups, buildWaiverGroups, type HubKind } from '@/lib/league-settings-hub/hubModel'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  reader.language = 'en'
})

const IDP_SLOTS = newIdpLeagueSlots('NFL', { bench: 6, ir: 2 })
const NO_DEFENDERS = { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DEF: 1, BN: 6 }

function makeData(kind: HubKind, slots: Record<string, number>, extra: Partial<HubViewData> = {}): HubViewData {
  const p = { league: { teamCount: 12, waiverType: 'faab', waiverBudget: 100 }, settings: { draftType: 'snake', rounds: 15 }, settingsSnapshot: {} }
  return {
    leagueId: 'L1', kind, leagueName: 'Trench Warfare', leagueAvatarUrl: null, sport: 'NFL', season: 2026, teamCount: 12, leagueArt: null,
    canEdit: true, isHeadCommissioner: true, importedFrom: null, idpRoster: true, myTeam: null,
    notifications: { groups: buildNotificationGroups(kind, true), on: {}, leagueEnabled: true },
    general: buildGeneralGroups(p, kind), waivers: buildWaiverGroups(p, kind), typeRules: buildTypeRuleGroups(p, kind), commissionerNote: null,
    roster: buildRosterItems({ rosterConfig: { sections: [{ key: 'pro', label: 'Roster', slots }] } }, [], 'NFL'),
    scoring: null, draft: buildDraftGroups(p), draftOrder: [], members: [], coOwners: null, invite: null, draftHistory: null, seasons: [],
    standings: [], highScores: [], playerHighScores: null, correctionWeeks: null, commissionerTasks: { cards: [], overflow: [] },
    ...extra,
  }
}

const cb = (): HubCallbacks => ({
  onToggleSetting: vi.fn(), onSaveTeamName: vi.fn(async () => null), onSaveNote: vi.fn(async () => null),
  onToggleNotification: vi.fn(), onToggleLeagueNotifications: vi.fn(), onToggleCoCommissioner: vi.fn(),
  onInviteCoOwner: vi.fn(async () => null), onOpenEditor: vi.fn(), onCopy: vi.fn(),
})
const inlineEditor = () => ({ canInline: () => true, render: (panel: string) => <div data-testid={`fake-editor-${panel}`} />, onClosed: vi.fn() })

const text = (el: HTMLElement) => el.textContent ?? ''

function show(data: HubViewData, language: 'en' | 'es' = 'en') {
  reader.language = language
  const { container } = render(<LeagueSettingsHubView data={data} cb={cb()} inlineEditor={inlineEditor()} initialTab="setup" />)
  return container.querySelector('#af-lsh-idproster') as HTMLElement | null
}

describe('the IDP Roster card on League Settings', () => {
  it.each(['idp', 'dynasty'] as const)('🛑 an IDP league stored as %s shows its defensive starters, and Edit opens the page in the card', (kind) => {
    const card = show(makeData(kind, IDP_SLOTS))!
    expect(text(within(card).getByTestId('hub-idp-roster'))).toBe('Defensive startersDL\u00a02 · LB\u00a02 · DB\u00a02 · IDP\u00a0flex\u00a02')
    fireEvent.click(within(card).getByRole('button', { name: 'Edit' }))
    expect(within(card).getByTestId('fake-editor-idp-roster')).toBeTruthy()
  })

  it('says so when the league has no defensive spots', () => {
    const card = show(makeData('idp', NO_DEFENDERS))!
    expect(within(card).getByTestId('hub-idp-roster-none').textContent).toMatch(/nobody can start a defender/)
    expect(within(card).getByRole('button', { name: 'Edit' })).toBeTruthy()
  })

  it('a member sees the spots and has no Edit', () => {
    const card = show(makeData('idp', IDP_SLOTS, { canEdit: false, isHeadCommissioner: false }))!
    expect(within(card).getByTestId('hub-idp-roster')).toBeTruthy()
    expect(within(card).queryByRole('button', { name: 'Edit' })).toBeNull()
  })

  it('a league that is not IDP has no such card', () => {
    expect(show(makeData('redraft', NO_DEFENDERS, { idpRoster: false }))).toBeNull()
  })

  it('is in Spanish for someone using the app in Spanish', () => {
    expect(text(show(makeData('idp', IDP_SLOTS), 'es')!).replace(/\u00a0/g, ' ')).toBe(
      'Plantilla IDPTitulares defensivos de cada alineaciónEditarTitulares defensivosDL 2 · LB 2 · DB 2 · Flex IDP 2',
    )
    cleanup()
    expect(show(makeData('idp', NO_DEFENDERS), 'es')!.textContent).toContain('Aún no hay puestos defensivos, así que nadie puede alinear a un defensor.')
  })
})

describe('the page behind it', () => {
  const ctx = (isCommissioner: boolean) =>
    ({ league: { id: 'L1', sport: 'NFL', settings: {}, teams: [] }, displayLeague: { name: 'Trench Warfare' }, userId: 'u', userTeam: null, isCommissioner }) as never

  it('is a real settings page: it opens in place on League Setup, has a title, and the IDP Rules card opens it too', () => {
    expect(inlineSubPageFor('idp-roster')).toBe('idp-roster')
    expect(inlineSubPageFor('idp_roster')).toBe('idp-roster')
    expect(hubTabForSubPage('idp-roster')).toBe('setup')
    expect(SUB_PAGE_TITLES['idp-roster']).toBe('IDP Roster')
    expect(rulesEditorFor('idp')).toBe('idp-roster')
  })

  it('draws the IDP roster page for a commissioner, and nothing for a member', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
      String(url).includes('/idp/config')
        ? { config: { positionMode: 'standard', rosterPreset: 'standard', settingsLockedAt: null }, rosterPreview: { starterSlots: IDP_SLOTS, matchesPreset: true } }
        : {},
    ), { status: 200 })))
    render(<InlineSettingsEditor ctx={ctx(true)} panel="idp-roster" />)
    expect((await screen.findByTestId('idp-roster-preview')).textContent?.replace(/\u00a0/g, ' ')).toContain('IDP flex 2')
    cleanup()
    const { container } = render(<InlineSettingsEditor ctx={ctx(false)} panel="idp-roster" />)
    expect(container.innerHTML).toBe('')
  })
})
