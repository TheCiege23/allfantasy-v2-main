import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ManagersNeedYou } from '@/components/league-settings/hub/ManagersNeedYou'
import { HubWeekContext, type HubWeekReport } from '@/components/league-settings/hub/hubWeekContext'
import { LeagueSettingsHubView, type HubCallbacks, type HubViewData } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildTypeRuleGroups, buildWaiverGroups } from '@/lib/league-settings-hub/hubModel'

/**
 * "N managers need you" leads the Commissioner Hub (2026-12-04, Phase 3 of docs/simplify/PLAN.md): one card per
 * manager with its next step and a message to copy. Everything else is a closed door that opens when asked.
 */

let summary: Record<string, unknown>
let writeText: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => summary })))
  writeText = vi.fn(async () => undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const managers = [
  { rosterId: 'r1', name: 'Ghost Team', initials: 'GT', status: 'inactive', issues: ['No roster move in 40 days'], emptyStarters: 0, idleDays: 40 },
  { rosterId: 'r2', name: 'Taco Tuesday', initials: 'TT', status: 'inactive', issues: ['No roster move in 19 days'], emptyStarters: 0, idleDays: 19 },
  { rosterId: 'r3', name: 'Slow Joe', initials: 'SJ', status: 'at_risk', issues: ['2 empty starters'], emptyStarters: 2, idleDays: 3 },
]
const live = () => ({ source: { kind: 'native' }, score: { available: false, reason: '' }, managers, managersRead: true })

describe('one card per manager', () => {
  it('each with its step, its message, and one bright button on the screen', async () => {
    summary = live()
    render(<ManagersNeedYou leagueId="L1" />)
    await waitFor(() => expect(screen.getAllByTestId('hub-week-manager')).toHaveLength(3))
    expect(screen.getAllByTestId('hub-week-step').map((s) => s.textContent)).toEqual(['Find a replacement', 'Warn', 'Nudge'])
    expect(screen.getAllByTestId('hub-week-message')[2].textContent).toBe('Hey Slow Joe, you have 2 empty starters this week. Two minutes and you’re set!')
    expect(document.querySelectorAll('[data-variant=primary]')).toHaveLength(1)
  })

  it('Copy message puts that manager’s message on the clipboard and says so', async () => {
    summary = live()
    render(<ManagersNeedYou leagueId="L1" />)
    await waitFor(() => expect(screen.getAllByTestId('hub-week-copy')).toHaveLength(3))
    fireEvent.click(screen.getAllByTestId('hub-week-copy')[1])
    await waitFor(() => expect(screen.getAllByTestId('hub-week-copy')[1].textContent).toBe('Copied'))
    expect(writeText).toHaveBeenCalledWith(screen.getAllByTestId('hub-week-message')[1].textContent)
    expect(screen.getAllByTestId('hub-week-copy')[0].textContent).toBe('Copy message')
  })

  it('a clipboard that refuses says what to do instead', async () => {
    summary = live()
    writeText.mockRejectedValueOnce(new Error('denied'))
    render(<ManagersNeedYou leagueId="L1" />)
    fireEvent.click((await screen.findAllByTestId('hub-week-copy'))[0])
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Copy did not work here. Press and hold the message to copy it.'))
  })

  it('reports what it found to the headline above it', async () => {
    summary = live()
    const reports: HubWeekReport[] = []
    render(
      <HubWeekContext.Provider value={(r) => reports.push(r)}>
        <ManagersNeedYou leagueId="L1" />
      </HubWeekContext.Provider>,
    )
    await waitFor(() => expect(reports.at(-1)).toEqual({ managers: 3, alerts: 0, offseason: false }))
  })
})

function data(): HubViewData {
  const p = {
    league: { teamCount: 12, tradeDeadlineWeek: 11, preventBenchDrops: false, waiverType: 'faab', waiverBudget: 100, playoffTeams: 6 },
    settings: { draftType: 'snake', rounds: 15 },
    settingsSnapshot: {},
  }
  return {
    leagueId: 'L1', kind: 'redraft', leagueName: 'Kingdom North', leagueAvatarUrl: null, sport: 'NFL', season: 2026, teamCount: 12, leagueArt: null,
    canEdit: true, isHeadCommissioner: true, importedFrom: null,
    myTeam: { name: 'Ghost Protocol', avatarUrl: null },
    notifications: { groups: buildNotificationGroups('redraft', true), on: {}, leagueEnabled: true },
    general: buildGeneralGroups(p, 'redraft'), waivers: buildWaiverGroups(p, 'redraft'), typeRules: buildTypeRuleGroups(p, 'redraft'),
    commissionerNote: null, roster: [], scoring: null, draft: buildDraftGroups(p), draftOrder: [],
    members: [], coOwners: null, invite: null, draftHistory: null, seasons: [], standings: [], highScores: [],
    playerHighScores: null, correctionWeeks: null,
    commissionerTasks: { cards: [], overflow: [] },
  }
}
const cb = (): HubCallbacks => ({
  onToggleSetting: vi.fn(), onSaveTeamName: vi.fn(async () => null), onSaveNote: vi.fn(async () => null),
  onToggleNotification: vi.fn(), onToggleLeagueNotifications: vi.fn(), onToggleCoCommissioner: vi.fn(),
  onInviteCoOwner: vi.fn(async () => null), onOpenEditor: vi.fn(), onCopy: vi.fn(),
})

describe('on the Commissioner Hub', () => {
  it('leads the tab, and its headline counts the managers', async () => {
    summary = live()
    render(<LeagueSettingsHubView data={data()} cb={cb()} initialTab="hub" slots={{ managersNeedYou: <ManagersNeedYou leagueId="L1" /> }} />)
    await waitFor(() => expect(screen.getByTestId('hub-week-headline').textContent).toBe('3 managers need you'))
    const hub = screen.getByTestId('league-settings-hub-commissioner')
    expect(hub.querySelector('section.af-lsh-card')?.id).toBe('af-lsh-needs')
  })

  it('a door opens from a link to one of its parts', async () => {
    summary = live()
    window.location.hash = '#af-lsh-members'
    render(<LeagueSettingsHubView data={data()} cb={cb()} initialTab="hub" />)
    await waitFor(() => expect(screen.getByTestId('league-settings-fold-tools').hasAttribute('open')).toBe(true))
    expect(screen.getByTestId('league-settings-fold-danger').hasAttribute('open')).toBe(false)
    window.location.hash = ''
  })
})
