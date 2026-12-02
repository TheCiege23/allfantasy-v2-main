import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LeagueSettingsHubView,
  activityLink,
  dynastyToolLinks,
  type HubCallbacks,
  type HubViewData,
} from '@/components/league-settings/hub/LeagueSettingsHubView'
import { buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildTypeRuleGroups, buildWaiverGroups, type HubKind } from '@/lib/league-settings-hub/hubModel'

/**
 * "Advanced settings" is gone from the league page (2026-12-01). It opened the full settings list, and a few
 * things were reachable only there; each now has a place in the hub. These tests pin those places.
 */

afterEach(cleanup)

function makeData(kind: HubKind, canEdit: boolean, extra: Partial<HubViewData> = {}): HubViewData {
  const p = {
    league: { teamCount: 12, tradeDeadlineWeek: 11, preventBenchDrops: false, waiverType: 'faab', waiverBudget: 100, playoffTeams: 6 },
    settings: { draftType: 'snake', rounds: 15 },
    settingsSnapshot: {},
  }
  return {
    leagueId: 'L 1', kind, leagueName: 'Kingdom North', leagueAvatarUrl: null, sport: 'NFL', season: 2026, teamCount: 12, leagueArt: null,
    canEdit, isHeadCommissioner: canEdit, importedFrom: null,
    myTeam: { name: 'Ghost Protocol', avatarUrl: null },
    notifications: { groups: buildNotificationGroups(kind, canEdit), on: {}, leagueEnabled: true },
    general: buildGeneralGroups(p, kind), waivers: buildWaiverGroups(p, kind), typeRules: buildTypeRuleGroups(p, kind),
    commissionerNote: null, roster: [], scoring: null, draft: buildDraftGroups(p), draftOrder: [],
    members: [], coOwners: null, invite: null, draftHistory: null, seasons: [], standings: [], highScores: [],
    playerHighScores: null, correctionWeeks: null,
    commissionerTasks: { cards: [], overflow: [] },
    ...extra,
  }
}

function cb(): HubCallbacks {
  return {
    onToggleSetting: vi.fn(), onSaveTeamName: vi.fn(async () => null), onSaveNote: vi.fn(async () => null),
    onToggleNotification: vi.fn(), onToggleLeagueNotifications: vi.fn(), onToggleCoCommissioner: vi.fn(),
    onInviteCoOwner: vi.fn(async () => null), onOpenEditor: vi.fn(), onCopy: vi.fn(),
  }
}

describe('editors only "Advanced settings" reached now open from the hub', () => {
  it.each([
    ['setup', 'hub-more-trade-rules', 'trades'],
    ['members', 'hub-team-settings', 'team-settings'],
    ['record', 'hub-previous-leagues', 'previous-leagues'],
  ] as const)('%s › %s opens %s', (tab, testid, panel) => {
    const c = cb()
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={c} initialTab={tab} />)
    fireEvent.click(screen.getByTestId(testid))
    expect(c.onOpenEditor).toHaveBeenCalledWith(panel)
  })

  it('a manager gets Previous Leagues, but not the commissioner-only editors', () => {
    const { unmount } = render(<LeagueSettingsHubView data={makeData('redraft', false)} cb={cb()} initialTab="record" />)
    expect(screen.getByTestId('hub-previous-leagues')).toBeTruthy()
    unmount()
    const { unmount: u2 } = render(<LeagueSettingsHubView data={makeData('redraft', false)} cb={cb()} initialTab="setup" />)
    expect(screen.queryByTestId('hub-more-trade-rules')).toBeNull()
    u2()
    render(<LeagueSettingsHubView data={makeData('redraft', false)} cb={cb()} initialTab="members" />)
    expect(screen.queryByTestId('hub-team-settings')).toBeNull()
  })

  it('an imported league has no Previous Leagues link: its history lives on its host', () => {
    render(<LeagueSettingsHubView data={makeData('redraft', false, { importedFrom: 'Sleeper' })} cb={cb()} initialTab="record" />)
    expect(screen.queryByTestId('hub-previous-leagues')).toBeNull()
  })

  it('the league page no longer offers "Advanced settings" (no `advanced` prop)', () => {
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} initialTab="setup" />)
    expect(screen.queryByTestId('league-settings-hub-advanced')).toBeNull()
  })
})

describe('the Commissioner Hub carries the full list’s extras', () => {
  it('shows the pre-draft setup card first, when the page supplies it', () => {
    const { container } = render(
      <LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} initialTab="hub" slots={{ setupDecisions: <div data-testid="setup-card" /> }} />,
    )
    const hub = screen.getByTestId('league-settings-hub-commissioner')
    expect(hub.firstElementChild?.getAttribute('data-testid')).toBe('setup-card')
    expect(container.querySelectorAll('[data-testid="setup-card"]')).toHaveLength(1)
  })

  it('links activity and league reports', () => {
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} initialTab="hub" />)
    expect(screen.getByTestId('hub-activity').getAttribute('href')).toBe(activityLink('L 1').href)
    expect(activityLink('L 1').href).toBe('/core/commissioner?league=L%201&workspace=activity')
  })

  it('lists Dynasty tools only for a dynasty-family league', () => {
    const { unmount } = render(<LeagueSettingsHubView data={makeData('dynasty', true, { dynastyTools: true })} cb={cb()} initialTab="hub" />)
    for (const l of dynastyToolLinks('L 1')) expect(screen.getByTestId(l.testid).getAttribute('href')).toBe(l.href)
    expect(dynastyToolLinks('L 1').map((l) => l.href)).toEqual([
      '/league/L%201/supplemental-draft/setup',
      '/league/L%201/dispersal-draft/setup',
      '/league/L%201?view=war_room',
      '/core/commissioner?league=L%201&workspace=activity#ch-health',
    ])
    unmount()
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} initialTab="hub" />)
    expect(screen.queryByTestId('hub-dynasty-dispersal')).toBeNull()
  })
})

describe('Record Book: Export league', () => {
  it('shows the CSV download the page supplies, for any member', () => {
    render(<LeagueSettingsHubView data={makeData('redraft', false)} cb={cb()} initialTab="record" slots={{ exportCsv: <button type="button">Download player CSV</button> }} />)
    expect(document.getElementById('af-lsh-export')).toBeTruthy()
    expect(screen.getByText('Download player CSV')).toBeTruthy()
  })
})

describe('the league page reopens the hub on the tab an editor was opened from', () => {
  it('reports each tab the viewer picks', () => {
    const onTabChange = vi.fn()
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} onTabChange={onTabChange} />)
    fireEvent.click(screen.getByTestId('league-settings-hub-tab-record'))
    expect(onTabChange).toHaveBeenLastCalledWith('record')
    fireEvent.click(screen.getByTestId('league-settings-hub-tab-hub'))
    expect(onTabChange).toHaveBeenLastCalledWith('hub')
  })
})
