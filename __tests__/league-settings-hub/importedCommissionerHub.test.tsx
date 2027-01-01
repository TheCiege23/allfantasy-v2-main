import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  IMPORTED_TOOL_LINKS,
  LeagueSettingsHubView,
  showsCommissionerHub,
  type HubCallbacks,
  type HubViewData,
} from '@/components/league-settings/hub/LeagueSettingsHubView'
import { CommissionerOsRow, ImportedHostCard, ImportedLeagueHealth, ImportedSwitchSlot } from '@/components/league-settings/hub/CommissionerHubExtras'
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

  it('leads with Needs you and keeps league tabs that switch in place', () => {
    const onOpenTab = vi.fn()
    render(<LeagueSettingsHubView data={makeData('Sleeper')} cb={cb({ onOpenTab })} initialTab="hub" slots={{ importedCommish: <div data-testid="extras" /> }} />)
    const hub = screen.getByTestId('league-settings-hub-commissioner')
    expect(hub.getAttribute('data-layout')).toBe('imported')
    expect(hub.firstElementChild?.id).toBe('af-lsh-needs')
    expect(hub.contains(screen.getByTestId('extras'))).toBe(true)
    fireEvent.click(screen.getByTestId('hub-tool-trades'))
    expect(onOpenTab).toHaveBeenCalledWith('trades')
    // No native editors: nothing on the host's rules opens here.
    expect(screen.queryByTestId('hub-edit-lineups')).toBeNull()
  })

  it('has the League skin row a native league has, and it goes to the card that holds the picker', async () => {
    const scrolled: Element[] = []
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolled.push(this) }
    const c = cb()
    const onTabChange = vi.fn()
    const slots = { importedCommish: <div />, leagueSkin: <div data-testid="skin-picker" /> }
    render(<LeagueSettingsHubView data={{ ...makeData('Sleeper'), leagueSkin: { current: 'noir', art: '/a.webp' } }} cb={c} initialTab="hub" slots={slots} onTabChange={onTabChange} />)
    const row = screen.getByTestId('hub-league-skin')
    expect(row.textContent).toBe('League skinPick the look everyone in the league sees.')
    fireEvent.click(row)
    expect(onTabChange).toHaveBeenCalledWith('setup')
    await waitFor(() => {
      const card = document.getElementById('af-lsh-skin')!
      expect(scrolled).toContain(card)
      expect(document.activeElement).toBe(card.querySelector('h2'))
    })
    // The editor the native row opens would be blank here.
    expect(c.onOpenEditor).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Change skin' }))
    expect(screen.getByTestId('skin-picker')).toBeTruthy()
  })

  it('no League skin row until there is a picker for it to go to', () => {
    render(<LeagueSettingsHubView data={makeData('Sleeper')} cb={cb()} initialTab="hub" slots={{ importedCommish: <div />, commissionerOs: <div data-testid="os" /> }} />)
    expect(screen.getByTestId('os')).toBeTruthy()
    expect(screen.queryByTestId('hub-league-skin')).toBeNull()
  })

  it('a native league’s row still opens its editor', () => {
    const c = cb()
    render(<LeagueSettingsHubView data={makeData(null)} cb={c} initialTab="hub" />)
    fireEvent.click(screen.getByTestId('hub-league-skin'))
    expect(c.onOpenEditor).toHaveBeenCalledWith('skin')
  })

  it('without a tab switcher the rows are plain links to the same tabs', () => {
    render(<LeagueSettingsHubView data={makeData('Sleeper')} cb={cb()} initialTab="hub" slots={{ importedCommish: <div /> }} />)
    expect(screen.getByTestId('hub-tool-waivers').getAttribute('href')).toBe('/league/L%201?view=waivers')
    expect(IMPORTED_TOOL_LINKS('L 1').map((l) => l.testid)).toEqual([
      'hub-tool-trades', 'hub-tool-waivers', 'hub-tool-draft', 'hub-tool-standings', 'hub-tool-chat', 'hub-tool-intelligence',
    ])
  })

  it('🛑 an imported Guilly league is never told it has playoffs, seeds or a bracket', () => {
    const guilly = IMPORTED_TOOL_LINKS('L1', 'guillotine').find((l) => l.testid === 'hub-tool-standings')!
    expect(`${guilly.label} ${guilly.description}`).not.toMatch(/playoff|seed|bracket/i)
    expect(guilly.label).toBe('Standings')
    // [control] a league that does have a bracket keeps its wording.
    expect(IMPORTED_TOOL_LINKS('L1', 'redraft').find((l) => l.testid === 'hub-tool-standings')!.label).toBe('Standings & playoffs')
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

describe('the imported pieces (2026-12-02: each in the same place as a native league\u2019s)', () => {
  const props = { leagueName: 'AFC Dreaming!', platform: 'sleeper', sourceLeagueId: '1180000000000000000', season: 2026 }

  it('the switch to AllFantasy', () => {
    render(<ImportedSwitchSlot leagueId="L1" />)
    expect(screen.getByTestId('switch-card')).toBeTruthy()
  })

  it('the host league, in a new tab', () => {
    render(<ImportedHostCard {...props} />)
    const host = screen.getByTestId('hub-open-host')
    expect(host.getAttribute('href')).toBe(resolveSourceLink(props)!.href)
    expect(host.getAttribute('target')).toBe('_blank')
    expect(host.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('the same health meter as an AllFantasy league, in its imported mode; not the Sleeper-only pulse', () => {
    render(<ImportedLeagueHealth leagueId="L1" />)
    expect(screen.getByTestId('health-card').getAttribute('data-imported')).toBe('true')
  })

  it('Commissioner OS, as a row', () => {
    render(<CommissionerOsRow leagueId="L1" />)
    expect(screen.getByText('Commissioner OS')).toBeTruthy()
  })
})

describe('Needs you, for an imported league too (2026-12-02)', () => {
  const hub = readFileSync(resolve(__dirname, '../../components/league-settings/hub/LeagueSettingsHub.tsx'), 'utf8')
  it('asks for the queue for every commissioner, not only an AllFantasy league\u2019s', () => {
    // The queue (lib/core-app/commissioner/tasks.ts) was built for imported leagues all along — the stale-sync
    // re-sync, host issues, deadlines — and the hub never asked for it, so the card said it could not load.
    const at = hub.indexOf('/commissioner-hub?lang=')
    expect(at).toBeGreaterThan(0)
    const gate = hub.slice(hub.lastIndexOf('useEffect(() => {', at), at)
    expect(gate).toMatch(/if \(!canUseCommissionerHub\) \{/)
    expect(gate).not.toMatch(/payload|\bnative\b/)
  })
})

describe('the league page', () => {
  const src = readFileSync(resolve(__dirname, '../../app/league/[leagueId]/LeagueShell.tsx'), 'utf8')
  it('🛑 no longer draws the old imported-league Commissioner screen', () => {
    expect(src).not.toMatch(/<CommissionerOperationsWorkspace/)
  })
  it('gives a native league the undo card and league health, and an imported league its pieces', () => {
    expect(src).toMatch(/nativeUndo: <NativeCommissionerExtras leagueId=\{leagueId\} \/>,/)
    // This week's jobs are cards on the one to-do list (lib/core-app/commissioner/tasks.ts), not a list of their own.
    expect(src).not.toMatch(/WeeklyJobs/)
    expect(src).toMatch(/leagueHealth: \(\s*<NativeLeagueHealth\s+league=\{selectedLeague\}\s+leagueId=\{leagueId\}\s+onOpenTab=\{onSelectTab\}\s+onOpenSettings=/)
    expect(src).toMatch(/importedCommish: <ImportedSwitchSlot leagueId=\{leagueId\} \/>,/)
    expect(src).toMatch(/importedHost: \(\s*<ImportedHostCard/)
    expect(src).toMatch(/leagueHealth: \(\s*<ImportedLeagueHealth\s+leagueId=\{leagueId\}\s+onOpenTab=\{onSelectTab\}\s+platform=\{importedWhatsNext\.platform\}\s+sourceLeagueId=\{importedWhatsNext\.sourceLeagueId\}/)
    // Commissioner OS for the owner, native or imported.
    expect(src.match(/\.\.\.\(isOwner \? \{ commissionerOs: <CommissionerOsRow leagueId=\{leagueId\} \/> \} : \{\}\)/g)?.length).toBe(2)
  })
  it('native leagues show the undo card after Needs you', () => {
    render(<LeagueSettingsHubView data={makeData(null)} cb={cb()} initialTab="hub" slots={{ nativeUndo: <div data-testid="native-undo" /> }} />)
    const hub = screen.getByTestId('league-settings-hub-commissioner')
    expect(hub.firstElementChild?.id).toBe('af-lsh-needs')
    expect(hub.contains(screen.getByTestId('native-undo'))).toBe(true)
  })
})
