/**
 * The league skin has its own card, first on League Setup (owner, 2026-12-24: "make the skin picker easier to find").
 *
 * It sat at the bottom of the General editor. A commissioner had to open General and scroll past every other field,
 * and an ordinary member could not reach "Show league skins" at all, because only commissioners can open an editor.
 */
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))
vi.mock('next/dynamic', () => ({ default: () => () => null }))
vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  const { translations: dict } = await import('@/lib/i18n/translations')
  return { ...actual, useLanguage: () => ({ language: 'en', t: (k: string) => dict.en[k] ?? k, setLanguage: () => {} }) }
})

import { LeagueSettingsHub } from '@/components/league-settings/hub/LeagueSettingsHub'
import { LeagueSettingsHubView, type HubCallbacks, type HubViewData } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { inlineSubPageFor } from '@/components/league-settings/hub/InlineSettingsEditor'
import { hubTabForSubPage } from '@/components/league-settings/hub/hubEditorRouting'
import { LeagueSettingsSubPageBody } from '@/components/league-settings/home/LeagueSettingsSubPageBody'
import { SUB_PAGE_TITLES } from '@/components/league-settings/home/LeagueSettingsSubPageTitles'
import { SettingsSaveScope } from '@/components/league-settings/home/SettingsSaveScope'
import { LEAGUE_SKINS_HIDDEN_STORAGE_KEY } from '@/hooks/useLeagueSkinsHidden'
import { buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildTypeRuleGroups, buildWaiverGroups } from '@/lib/league-settings-hub/hubModel'
import { resolveLegacySettingsPanel, SETTINGS_SUB_PAGE_IDS } from '@/lib/league-settings-home/settingsEntryRouting'
import { clearSavedLeagueOverrides, recordSavedLeagueOverrides } from '@/lib/league-settings/savedLeagueOverrides'

type Skin = HubViewData['leagueSkin']
const CYBERPUNK: Skin = { current: 'cyberpunk', art: '/league-art/hero/redraft.webp' }

function makeData(canEdit: boolean, leagueSkin: Skin, importedFrom: string | null = null): HubViewData {
  const p = {
    league: { teamCount: 12, tradeDeadlineWeek: 11, preventBenchDrops: false, waiverType: 'faab', waiverBudget: 100, playoffTeams: 6 },
    settings: { draftType: 'snake', rounds: 15 },
    settingsSnapshot: {},
  }
  return {
    leagueId: 'L1', kind: 'redraft', leagueSkin, leagueName: 'Kingdom North', leagueAvatarUrl: null, sport: 'NFL', season: 2026, teamCount: 12, leagueArt: null,
    canEdit, isHeadCommissioner: canEdit, importedFrom,
    myTeam: { name: 'Ghost Protocol', avatarUrl: null },
    notifications: { groups: buildNotificationGroups('redraft', canEdit), on: {}, leagueEnabled: true },
    general: buildGeneralGroups(p, 'redraft'), waivers: buildWaiverGroups(p, 'redraft'), typeRules: buildTypeRuleGroups(p, 'redraft'),
    commissionerNote: null, roster: [], scoring: null, draft: buildDraftGroups(p), draftOrder: [],
    members: [], coOwners: null, invite: null, draftHistory: null, seasons: [], standings: [], highScores: [],
    playerHighScores: null, correctionWeeks: null, commissionerTasks: { cards: [], overflow: [] },
  }
}
const cb = (): HubCallbacks => ({
  onToggleSetting: vi.fn(), onSaveTeamName: vi.fn(async () => null), onSaveNote: vi.fn(async () => null),
  onToggleNotification: vi.fn(), onToggleLeagueNotifications: vi.fn(), onToggleCoCommissioner: vi.fn(),
  onInviteCoOwner: vi.fn(async () => null), onOpenEditor: vi.fn(), onCopy: vi.fn(),
})
const editor = () => ({ canInline: () => true, render: (panel: string) => <div data-testid={`fake-editor-${panel}`} />, onClosed: vi.fn() })
const card = (c: HTMLElement) => c.querySelector('#af-lsh-skin') as HTMLElement

beforeEach(() => {
  window.localStorage.clear()
  clearSavedLeagueOverrides()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the League skin card on League Setup', () => {
  it('🛑 is the first card on the tab, open, and names the skin the league has', () => {
    const { container } = render(<LeagueSettingsHubView data={makeData(true, CYBERPUNK)} cb={cb()} inlineEditor={editor()} />)
    const ids = [...container.querySelectorAll('#af-lsh-panel section.af-lsh-card')].map((s) => s.id)
    expect(ids.slice(0, 2)).toEqual(['af-lsh-skin', 'af-lsh-general'])
    expect(card(container).querySelector('details')).toBeNull()
    expect(within(card(container)).getByRole('heading', { name: 'League skin' })).toBeTruthy()
    expect(screen.getByTestId('league-settings-skin-now').textContent).toBe('CyberpunkEveryone in the league sees this look.')
  })

  it('a league with no skin says Standard', () => {
    render(<LeagueSettingsHubView data={makeData(true, { current: null, art: '/a.webp' })} cb={cb()} inlineEditor={editor()} />)
    expect(screen.getByTestId('league-settings-skin-now').textContent).toBe('StandardThe look your league type comes with.')
  })

  it('🛑 Change skin opens the picker inside the card, in place of the summary, and Done brings the summary back', () => {
    const c = cb()
    const e = editor()
    const { container } = render(<LeagueSettingsHubView data={makeData(true, CYBERPUNK)} cb={c} inlineEditor={e} />)
    fireEvent.click(within(card(container)).getByRole('button', { name: 'Change skin' }))
    expect(c.onOpenEditor).not.toHaveBeenCalled()
    expect(within(card(container)).getByTestId('fake-editor-skin')).toBeTruthy()
    // The picker has its own "Show league skins" switch, so there are never two on screen.
    expect(within(card(container)).queryByRole('switch')).toBeNull()
    expect(screen.queryByTestId('league-settings-skin-now')).toBeNull()

    fireEvent.click(screen.getByTestId('league-settings-inline-done'))
    expect(screen.getByTestId('league-settings-skin-now')).toBeTruthy()
    expect(e.onClosed).toHaveBeenCalledTimes(1)
  })

  it('🛑 a member has no Change skin, but can turn skins off for themselves', () => {
    const { container } = render(<LeagueSettingsHubView data={makeData(false, CYBERPUNK)} cb={cb()} inlineEditor={editor()} />)
    expect(within(card(container)).queryByRole('button', { name: 'Change skin' })).toBeNull()
    const sw = within(card(container)).getByRole('switch', { name: 'Show league skins' }) as HTMLButtonElement
    expect(sw.disabled).toBe(false)
    expect(sw.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(sw)
    expect(window.localStorage.getItem(LEAGUE_SKINS_HIDDEN_STORAGE_KEY)).toBe('1')
    expect(sw.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(sw)
    expect(window.localStorage.getItem(LEAGUE_SKINS_HIDDEN_STORAGE_KEY)).toBeNull()
  })

  it('🛑 an imported league has the same card, and its picker opens there: it has no editor to open', () => {
    const c = cb()
    const { container } = render(
      <LeagueSettingsHubView data={makeData(true, CYBERPUNK, 'Sleeper')} cb={c} slots={{ leagueSkin: <div data-testid="fake-picker" /> }} />,
    )
    expect(container.querySelector('#af-lsh-panel section.af-lsh-card')?.id).toBe('af-lsh-skin')
    expect(screen.getByTestId('league-settings-skin-now').textContent).toBe('CyberpunkEveryone in the league sees this look.')
    expect(screen.queryByTestId('fake-picker')).toBeNull()
    fireEvent.click(within(card(container)).getByRole('button', { name: 'Change skin' }))
    expect(within(card(container)).getByTestId('fake-picker')).toBeTruthy()
    expect(screen.queryByTestId('league-settings-skin-now')).toBeNull()
    expect(c.onOpenEditor).not.toHaveBeenCalled()
    fireEvent.click(within(card(container)).getByRole('button', { name: 'Done' }))
    expect(screen.getByTestId('league-settings-skin-now')).toBeTruthy()
  })

  it('a member of an imported league cannot change it, and can turn skins off for themselves', () => {
    const { container } = render(<LeagueSettingsHubView data={makeData(false, CYBERPUNK, 'Sleeper')} cb={cb()} />)
    expect(within(card(container)).queryByRole('button', { name: 'Change skin' })).toBeNull()
    fireEvent.click(within(card(container)).getByRole('switch', { name: 'Show league skins' }))
    expect(window.localStorage.getItem(LEAGUE_SKINS_HIDDEN_STORAGE_KEY)).toBe('1')
  })

  it('a league whose look could not be read has no card', () => {
    const unknown = render(<LeagueSettingsHubView data={makeData(true, null)} cb={cb()} />)
    expect(card(unknown.container)).toBeNull()
  })
})

describe('other ways to the picker', () => {
  it('🛑 the Commissioner Hub has a League skin row that opens the picker where it was tapped', () => {
    const { container } = render(<LeagueSettingsHubView data={makeData(true, CYBERPUNK)} cb={cb()} inlineEditor={editor()} initialTab="hub" />)
    fireEvent.click(screen.getByTestId('hub-league-skin'))
    expect(within(container.querySelector('#af-lsh-afcommish') as HTMLElement).getByTestId('fake-editor-skin')).toBeTruthy()
  })

  it('🛑 searching the Commissioner Hub for "skin" finds the row and opens the section it is in', () => {
    const { container } = render(<LeagueSettingsHubView data={makeData(true, CYBERPUNK)} cb={cb()} inlineEditor={editor()} initialTab="hub" />)
    const row = screen.getByTestId('hub-league-skin')
    const section = row.closest('details') as HTMLDetailsElement
    expect(section.open).toBe(false)
    fireEvent.change(screen.getByRole('textbox', { name: 'Find a commissioner tool' }), { target: { value: 'skin' } })
    fireEvent.click(within(container.querySelector('.league-find-results') as HTMLElement).getByRole('button', { name: /^League skin/ }))
    expect(section.open).toBe(true)
  })

  it('🛑 a link to the picker opens it in the skin card, not in a second card above it', () => {
    const direct = { panel: 'skin', title: SUB_PAGE_TITLES.skin, tab: hubTabForSubPage('skin'), nonce: 1 }
    const { container } = render(<LeagueSettingsHubView data={makeData(true, CYBERPUNK)} cb={cb()} inlineEditor={editor()} initialTab="my" directEditor={direct} />)
    expect(screen.getByRole('tab', { name: 'League Setup' }).getAttribute('aria-selected')).toBe('true')
    expect(within(card(container)).getByTestId('fake-editor-skin')).toBeTruthy()
    expect(container.querySelector('#af-lsh-direct-editor')).toBeNull()
    // Leaving the tab closes it, as for every other editor.
    fireEvent.click(screen.getByRole('tab', { name: 'Members' }))
    fireEvent.click(screen.getByRole('tab', { name: 'League Setup' }))
    expect(screen.queryByTestId('fake-editor-skin')).toBeNull()
  })

  it('every other linked editor still gets its own card', () => {
    const { container } = render(
      <LeagueSettingsHubView data={makeData(true, CYBERPUNK)} cb={cb()} inlineEditor={editor()} directEditor={{ panel: 'waivers', title: 'Waivers', tab: 'setup', nonce: 1 }} />,
    )
    expect(within(container.querySelector('#af-lsh-direct-editor') as HTMLElement).getByTestId('fake-editor-waivers')).toBeTruthy()
  })

  it('it is a real settings page: an id, a title, a tab, and a link by either name', () => {
    expect(SETTINGS_SUB_PAGE_IDS).toContain('skin')
    expect(inlineSubPageFor('skin')).toBe('skin')
    expect(hubTabForSubPage('skin')).toBe('setup')
    expect(SUB_PAGE_TITLES.skin).toBe('League skin')
    expect(resolveLegacySettingsPanel('league-skin')).toBe('skin')
  })
})

describe('the picker page', () => {
  const ctx = (settings: Record<string, unknown> = {}) => ({
    league: { id: 'L1', name: 'Kingdom North', leagueType: 'redraft', platform: 'manual', settings },
    displayLeague: { id: 'L1', name: 'Kingdom North', teamCount: 12 }, isCommissioner: true, isHeadCommissioner: true, userId: 'u1',
  }) as never
  const checked = () => screen.getAllByRole('radio').filter((r) => r.getAttribute('aria-checked') === 'true').map((r) => r.dataset.testid)

  it('🛑 the picker is on its own page and no longer on General', () => {
    const general = render(<LeagueSettingsSubPageBody id="general" ctx={ctx()} hasAfCommissionerSub />)
    expect(screen.getByTestId('league-settings-general-name')).toBeTruthy()
    expect(screen.queryByTestId('league-settings-skin')).toBeNull()
    general.unmount()
    render(<LeagueSettingsSubPageBody id="skin" ctx={ctx({ af_league_skin: 'noir' })} hasAfCommissionerSub />)
    expect(screen.getByTestId('league-settings-skin')).toBeTruthy()
    expect(checked()).toEqual(['league-skin-option-noir'])
    // The picked tile carries a check, and only that one: a tint alone was hard to see.
    expect(within(screen.getByTestId('league-skin-option-noir')).getByTestId('league-skin-picked')).toBeTruthy()
    expect(screen.getAllByTestId('league-skin-picked')).toHaveLength(1)
  })

  it('🛑 a pick is held for Save changes, then sent as the league skin', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response('{"updatedFields":[]}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    render(<SettingsSaveScope><LeagueSettingsSubPageBody id="skin" ctx={ctx()} hasAfCommissionerSub /></SettingsSaveScope>)
    fireEvent.click(screen.getByTestId('league-skin-option-retro-arcade'))
    expect(fetchMock).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: /save changes/i }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/leagues/L1/settings')
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]!.body))).toEqual({ section: 'general', updates: { leagueSkin: 'retro-arcade' } })
  })

  it('reopened before the page refreshes, it shows what was just saved, Standard included', () => {
    recordSavedLeagueOverrides('L1', { leagueSkin: 'wild-west' })
    const first = render(<LeagueSettingsSubPageBody id="skin" ctx={ctx({ af_league_skin: 'noir' })} hasAfCommissionerSub />)
    expect(checked()).toEqual(['league-skin-option-wild-west'])
    first.unmount()
    recordSavedLeagueOverrides('L1', { leagueSkin: 'standard' })
    render(<LeagueSettingsSubPageBody id="skin" ctx={ctx({ af_league_skin: 'noir' })} hasAfCommissionerSub />)
    expect(checked()).toEqual(['league-skin-option-standard'])
  })

  it('without AF Commissioner the skins stay visible and locked, with the way to unlock them', () => {
    render(<LeagueSettingsSubPageBody id="skin" ctx={ctx()} hasAfCommissionerSub={false} />)
    expect((screen.getByTestId('league-skin-option-cyberpunk') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByTestId('league-skin-upgrade').textContent).toBe('Unlock with AF Commissioner')
  })
})

describe('the live settings page', () => {
  let skin: string | undefined
  let picked: string | null
  const league = { id: 'L1', name: 'Kingdom North', platform: 'allfantasy', sport: 'NFL', season: 2026, leagueSize: 12, leagueType: 'redraft', settings: { af_league_skin: 'noir' } }
  const show = (extra: Record<string, unknown> = {}) =>
    render(<LeagueSettingsHub league={{ ...league, ...extra } as never} userId="u1" isHeadCommissioner initialTab="setup" onOpenEditor={() => {}} inlineEditor={editor()} />)

  beforeEach(() => {
    skin = 'cyberpunk'
    picked = null
    vi.stubGlobal('fetch', vi.fn(async (input: string) =>
      String(input).startsWith('/api/league/settings?')
        ? new Response(JSON.stringify({ canEdit: true, pickedLeagueSkin: picked, settingsSnapshot: skin ? { af_league_skin: skin } : {}, league: { id: 'L1', name: 'Kingdom North', sport: 'NFL', season: 2026, teamCount: 12, teams: [] }, settings: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } })
        : new Response('{}', { status: 404 })))
  })

  it('🛑 shows the saved skin, and the new one as soon as an editor saves', async () => {
    show()
    await waitFor(() => expect(screen.getByTestId('league-settings-skin-now').textContent).toContain('Cyberpunk'))
    skin = 'synthwave-sunset'
    act(() => { window.dispatchEvent(new CustomEvent('af:league-settings-saved', { detail: { leagueId: 'another-league' } })) })
    act(() => { window.dispatchEvent(new CustomEvent('af:league-settings-saved', { detail: { leagueId: 'L1' } })) })
    await waitFor(() => expect(screen.getByTestId('league-settings-skin-now').textContent).toContain('Synthwave sunset'))
  })

  it('🛑 an imported league shows the skin it wears, even one picked on the commissioner’s own copy of it', async () => {
    skin = undefined
    picked = 'deep-space'
    show({ platform: 'sleeper', settings: {} })
    await waitFor(() => expect(screen.getByTestId('league-settings-skin-now').textContent).toContain('Deep space'))
  })
})
