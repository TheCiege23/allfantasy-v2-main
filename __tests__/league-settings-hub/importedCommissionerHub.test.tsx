import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  IMPORTED_TOOL_LINKS,
  LeagueSettingsHubView,
  showsCommissionerHub,
  type HubCallbacks,
  type HubViewData,
} from '@/components/league-settings/hub/LeagueSettingsHubView'
import { ImportedCommissionerExtras } from '@/components/league-settings/hub/CommissionerHubExtras'
import { resolveSourceLink } from '@/lib/league-links/sourceLinkResolver'
import { buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildTypeRuleGroups, buildWaiverGroups } from '@/lib/league-settings-hub/hubModel'

/**
 * Imported leagues' Commissioner tab is the Settings hub too (2026-12-02). It had its own Commissioner screen with a
 * different look; now it is the same hub, read-only for its rules, with what only an imported league needs.
 */

// The extras' cards fetch and decide for themselves; here they are stand-ins.
vi.mock('@/components/league-home/SwitchingLeagueCard', () => ({ ImportedLeagueSwitchCard: () => <div data-testid="switch-card" /> }))
vi.mock('@/components/league-home/NativeReadinessCard', () => ({ NativeReadinessCard: () => null }))
vi.mock('@/components/league-home/NativeUndoCard', () => ({ NativeUndoCard: () => <div data-testid="undo-card" /> }))
vi.mock('@/components/league-settings/hub/LeagueHealthCard', () => ({
  LeagueHealthCard: (p: { imported?: boolean }) => <div data-testid="health-card" data-imported={String(Boolean(p.imported))} />,
}))

afterEach(cleanup)

function makeData(importedFrom: string | null): HubViewData {
  const kind = 'redraft'
  const p = {
    league: { teamCount: 12, tradeDeadlineWeek: 11, preventBenchDrops: false, waiverType: 'faab', waiverBudget: 100, playoffTeams: 6 },
    settings: { draftType: 'snake', rounds: 15 },
    settingsSnapshot: {},
  }
  return {
    leagueId: 'L 1', kind, leagueName: 'AFC Dreaming!', leagueAvatarUrl: null, sport: 'NFL', season: 2026, teamCount: 12, leagueArt: null,
    canEdit: true, isHeadCommissioner: true, importedFrom,
    myTeam: { name: 'Ghost Protocol', avatarUrl: null },
    notifications: { groups: buildNotificationGroups(kind, true), on: {}, leagueEnabled: true },
    general: buildGeneralGroups(p, kind), waivers: buildWaiverGroups(p, kind), typeRules: buildTypeRuleGroups(p, kind),
    commissionerNote: null, roster: [], scoring: null, draft: buildDraftGroups(p), draftOrder: [],
    members: [], coOwners: null, invite: null, draftHistory: null, seasons: [], standings: [], highScores: [],
    playerHighScores: null, correctionWeeks: null, commissionerTasks: { cards: [], overflow: [] },
  }
}
function cb(extra: Partial<HubCallbacks> = {}): HubCallbacks {
  return {
    onToggleSetting: vi.fn(), onSaveTeamName: vi.fn(async () => null), onSaveNote: vi.fn(async () => null),
    onToggleNotification: vi.fn(), onToggleLeagueNotifications: vi.fn(), onToggleCoCommissioner: vi.fn(),
    onInviteCoOwner: vi.fn(async () => null), onOpenEditor: vi.fn(), onCopy: vi.fn(), ...extra,
  }
}

describe('an imported league gets a Commissioner Hub tab when the league page brings its extras', () => {
  it('the rule', () => {
    expect(showsCommissionerHub({ canEdit: true, importedFrom: 'Sleeper' })).toBe(false)
    expect(showsCommissionerHub({ canEdit: true, importedFrom: 'Sleeper' }, true)).toBe(true)
    expect(showsCommissionerHub({ canEdit: false, importedFrom: 'Sleeper' }, true)).toBe(false)
    expect(showsCommissionerHub({ canEdit: true, importedFrom: null })).toBe(true)
  })

  it('without the extras (/core) the tab stays hidden, as before', () => {
    render(<LeagueSettingsHubView data={makeData('Sleeper')} cb={cb()} initialTab="hub" />)
    expect(screen.queryByTestId('league-settings-hub-tab-hub')).toBeNull()
  })

  it('with them: the extras, then the league’s tabs as rows that switch tabs in place', () => {
    const onOpenTab = vi.fn()
    render(<LeagueSettingsHubView data={makeData('Sleeper')} cb={cb({ onOpenTab })} initialTab="hub" slots={{ importedCommish: <div data-testid="extras" /> }} />)
    const hub = screen.getByTestId('league-settings-hub-commissioner')
    expect(hub.getAttribute('data-layout')).toBe('imported')
    expect(hub.firstElementChild?.getAttribute('data-testid')).toBe('extras')
    fireEvent.click(screen.getByTestId('hub-tool-trades'))
    expect(onOpenTab).toHaveBeenCalledWith('trades')
    // No native editors: nothing on the host's rules opens here.
    expect(screen.queryByTestId('hub-edit-lineups')).toBeNull()
  })

  it('without a tab switcher the rows are plain links to the same tabs', () => {
    render(<LeagueSettingsHubView data={makeData('Sleeper')} cb={cb()} initialTab="hub" slots={{ importedCommish: <div /> }} />)
    expect(screen.getByTestId('hub-tool-waivers').getAttribute('href')).toBe('/league/L%201?view=waivers')
    expect(IMPORTED_TOOL_LINKS('L 1').map((l) => l.testid)).toEqual([
      'hub-tool-trades', 'hub-tool-waivers', 'hub-tool-draft', 'hub-tool-standings', 'hub-tool-chat', 'hub-tool-intelligence',
    ])
  })

  it('"All settings" says what the imported league’s settings modal holds', () => {
    const onOpen = vi.fn()
    render(
      <LeagueSettingsHubView
        data={makeData('Sleeper')}
        cb={cb()}
        initialTab="setup"
        advanced={{ label: 'All settings', description: 'Discord, dues and the rest.', onOpen }}
      />,
    )
    const row = screen.getByTestId('league-settings-hub-advanced')
    expect(row.textContent).toContain('Discord, dues and the rest.')
    fireEvent.click(row)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })
})

describe('the imported extras', () => {
  const props = { leagueId: 'L1', leagueName: 'AFC Dreaming!', platform: 'sleeper', sourceLeagueId: '1180000000000000000', season: 2026 }

  it('the switch to AllFantasy, the host league in a new tab, and league health', () => {
    render(<ImportedCommissionerExtras {...props} isOwner={false} />)
    expect(screen.getByTestId('switch-card')).toBeTruthy()
    const host = screen.getByTestId('hub-open-host')
    expect(host.getAttribute('href')).toBe(resolveSourceLink(props)!.href)
    expect(host.getAttribute('target')).toBe('_blank')
    expect(host.getAttribute('rel')).toBe('noopener noreferrer')
    // The same health meter as an AllFantasy league, in its imported mode (2026-12-02); not the Sleeper-only pulse.
    expect(screen.getByTestId('health-card').getAttribute('data-imported')).toBe('true')
    expect(screen.queryByText('Commissioner OS')).toBeNull()
  })

  it('Commissioner OS for the owner', () => {
    render(<ImportedCommissionerExtras {...props} isOwner />)
    expect(screen.getByText('Commissioner OS')).toBeTruthy()
  })
})

describe('the league page', () => {
  const src = readFileSync(resolve(__dirname, '../../app/league/[leagueId]/LeagueShell.tsx'), 'utf8')
  it('🛑 no longer draws the old imported-league Commissioner screen', () => {
    expect(src).not.toMatch(/<CommissionerOperationsWorkspace/)
  })
  it('gives a native league the undo card and league health, and an imported league its extras', () => {
    expect(src).toMatch(/nativeUndo: <NativeCommissionerExtras leagueId=\{leagueId\} \/>,/)
    expect(src).toMatch(/leagueHealth: \(\s*<NativeLeagueHealth\s+league=\{selectedLeague\}\s+leagueId=\{leagueId\}\s+onOpenTab=\{onSelectTab\}\s+onOpenSettings=/)
    expect(src).toMatch(/importedCommish: \(\s*<ImportedCommissionerExtras/)
  })
  it('native leagues show the undo card first on the Commissioner Hub', () => {
    render(<LeagueSettingsHubView data={makeData(null)} cb={cb()} initialTab="hub" slots={{ nativeUndo: <div data-testid="native-undo" /> }} />)
    expect(screen.getByTestId('league-settings-hub-commissioner').firstElementChild?.getAttribute('data-testid')).toBe('native-undo')
  })
})
