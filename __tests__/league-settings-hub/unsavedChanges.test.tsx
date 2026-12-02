import React, { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LeagueSettingsHubView, type HubCallbacks, type HubInlineEditor, type HubViewData } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { useSaveScopeParticipant } from '@/components/league-settings/home/SettingsSaveScope'
import { HubSetupDecisions } from '@/components/league-settings/home/HubSetupDecisions'
import { buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildTypeRuleGroups, buildWaiverGroups, type HubKind } from '@/lib/league-settings-hub/hubModel'

/**
 * Unsaved changes in the Settings hub (2026-12-02). The old settings page wrapped every editor in a save scope:
 * one "Unsaved changes · Discard · Save changes" bar, and a question before leaving with edits. The hub's in-card
 * editors had neither, so Done, another Edit or a tab switch dropped edits without a word.
 */

const saves = vi.hoisted(() => ({ count: 0 }))

// The 5-decisions card reads league settings and draws the real editor; here both are stand-ins.
vi.mock('@/components/league-settings/home/useLeagueSettingsHomeSections', () => ({
  useLeagueSettingsHomeSections: () => ({
    sections: [{ id: 'general', title: 'General', rows: [{ id: 'teams', label: 'Teams', value: '12', target: 'general' }] }],
    reload: () => {},
  }),
}))
vi.mock('@/components/league-settings/hub/InlineSettingsEditor', () => ({
  InlineSettingsEditor: ({ panel }: { panel: string }) => <TestEditor panel={panel} />,
}))

/** An editor that joins the page's save bar, as the Playoffs and Pirate editors do. */
function TestEditor({ panel }: { panel: string }) {
  const [value, setValue] = useState('')
  useSaveScopeParticipant(value !== '', async () => {
    saves.count += 1
    setValue('')
    return true
  })
  return <input aria-label={`field ${panel}`} value={value} onChange={(e) => setValue(e.target.value)} />
}
const editor: HubInlineEditor = { canInline: () => true, render: (panel) => <TestEditor panel={panel} /> }

function makeData(kind: HubKind): HubViewData {
  const p = {
    league: { teamCount: 12, tradeDeadlineWeek: 11, preventBenchDrops: false, waiverType: 'faab', waiverBudget: 100, playoffTeams: 6 },
    settings: { draftType: 'snake', rounds: 15 },
    settingsSnapshot: {},
  }
  return {
    leagueId: 'L1', kind, leagueName: 'Kingdom North', leagueAvatarUrl: null, sport: 'NFL', season: 2026, teamCount: 12, leagueArt: null,
    canEdit: true, isHeadCommissioner: true, importedFrom: null,
    myTeam: { name: 'Ghost Protocol', avatarUrl: null },
    notifications: { groups: buildNotificationGroups(kind, true), on: {}, leagueEnabled: true },
    general: buildGeneralGroups(p, kind), waivers: buildWaiverGroups(p, kind), typeRules: buildTypeRuleGroups(p, kind),
    commissionerNote: null, roster: [], scoring: null, draft: buildDraftGroups(p), draftOrder: [],
    members: [], coOwners: null, invite: null, draftHistory: null, seasons: [], standings: [], highScores: [],
    playerHighScores: null, correctionWeeks: null, commissionerTasks: { cards: [], overflow: [] },
  }
}
function cb(): HubCallbacks {
  return {
    onToggleSetting: vi.fn(), onSaveTeamName: vi.fn(async () => null), onSaveNote: vi.fn(async () => null),
    onToggleNotification: vi.fn(), onToggleLeagueNotifications: vi.fn(), onToggleCoCommissioner: vi.fn(),
    onInviteCoOwner: vi.fn(async () => null), onOpenEditor: vi.fn(), onCopy: vi.fn(),
  }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  saves.count = 0
})

const editButton = (card: string) => document.querySelector<HTMLButtonElement>(`#af-lsh-${card} .af-lsh-card-head button`)!

function openWaiversWithAnEdit() {
  render(<LeagueSettingsHubView data={makeData('redraft')} cb={cb()} inlineEditor={editor} sleeperLayout initialTab="setup" />)
  fireEvent.click(editButton('waivers'))
  fireEvent.change(screen.getByLabelText('field waivers'), { target: { value: 'changed' } })
}

describe('an in-card editor with unsaved edits', () => {
  it('shows the shared Save bar, and Save changes saves', async () => {
    openWaiversWithAnEdit()
    expect(screen.getByTestId('lsh-savebar').textContent).toContain('Unsaved changes')
    fireEvent.click(screen.getByTestId('lsh-save-changes'))
    await waitFor(() => expect(saves.count).toBe(1))
  })

  it('Done asks first; "stay" keeps the editor and the edit, "leave" closes it', () => {
    openWaiversWithAnEdit()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    fireEvent.click(screen.getByTestId('league-settings-inline-done'))
    expect(confirm).toHaveBeenCalledWith('You have unsaved changes. Leave without saving?')
    expect((screen.getByLabelText('field waivers') as HTMLInputElement).value).toBe('changed')
    confirm.mockReturnValue(true)
    fireEvent.click(screen.getByTestId('league-settings-inline-done'))
    expect(screen.queryByLabelText('field waivers')).toBeNull()
    expect(saves.count).toBe(0)
  })

  it('another card’s Edit asks before replacing it', () => {
    openWaiversWithAnEdit()
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    fireEvent.click(editButton('general'))
    expect(screen.getByLabelText('field waivers')).toBeTruthy()
    expect(screen.queryByLabelText('field general')).toBeNull()
  })

  it('a tab switch asks before closing it', () => {
    openWaiversWithAnEdit()
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    fireEvent.click(screen.getByTestId('league-settings-hub-tab-members'))
    expect(screen.getByTestId('league-settings-hub-tab-setup').getAttribute('aria-selected')).toBe('true')
    expect(screen.getByLabelText('field waivers')).toBeTruthy()
  })
})

describe('an in-card editor with nothing unsaved', () => {
  it('closes, switches and changes tab without asking', () => {
    render(<LeagueSettingsHubView data={makeData('redraft')} cb={cb()} inlineEditor={editor} sleeperLayout initialTab="setup" />)
    const confirm = vi.spyOn(window, 'confirm')
    fireEvent.click(editButton('waivers'))
    fireEvent.click(editButton('general'))
    expect(screen.getByLabelText('field general')).toBeTruthy()
    fireEvent.click(screen.getByTestId('league-settings-inline-done'))
    expect(screen.queryByLabelText('field general')).toBeNull()
    fireEvent.click(editButton('waivers'))
    fireEvent.click(screen.getByTestId('league-settings-hub-tab-members'))
    expect(screen.getByTestId('league-settings-hub-tab-members').getAttribute('aria-selected')).toBe('true')
    expect(confirm).not.toHaveBeenCalled()
    expect(screen.queryByTestId('lsh-savebar')).toBeNull()
  })
})

describe('the 5-decisions card’s editor', () => {
  it('asks before Done drops an unsaved edit', () => {
    window.localStorage.clear()
    render(<HubSetupDecisions ctx={{ league: { id: 'L1' } } as never} />)
    fireEvent.click(screen.getByTestId('lsh-setup-change'))
    fireEvent.change(screen.getByLabelText('field general'), { target: { value: '14' } })
    expect(screen.getByTestId('lsh-savebar')).toBeTruthy()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    fireEvent.click(screen.getByTestId('hub-setup-editor-done'))
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText('field general')).toBeTruthy()
    confirm.mockReturnValue(true)
    fireEvent.click(screen.getByTestId('hub-setup-editor-done'))
    expect(screen.queryByTestId('hub-setup-editor')).toBeNull()
  })
})
