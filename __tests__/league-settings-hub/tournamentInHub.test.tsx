import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LeagueSettingsHubView, type HubCallbacks, type HubViewData } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { TournamentRulesEditor } from '@/components/league-settings/hub/TournamentRulesEditor'
import { hubTabForSubPage } from '@/components/league-settings/hub/hubEditorRouting'
import { SETTINGS_SUB_PAGE_IDS } from '@/lib/league-settings-home/settingsEntryRouting'
import { SUB_PAGE_TITLES } from '@/components/league-settings/home/LeagueSettingsSubPageTitles'
import { buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildTypeRuleGroups, buildWaiverGroups } from '@/lib/league-settings-hub/hubModel'

/**
 * Tournament on the shared Settings page (2026-12-02). A tournament's rules — who advances, the bubble, conference names —
 * belong to the tournament and were only editable on the tournament hub's own board, in its own look. A league of a
 * tournament now has a Tournament card on its Commissioner Hub that opens them in place, in the hub's style.
 */

afterEach(cleanup)

function makeData(over: Partial<HubViewData> = {}): HubViewData {
  const kind = 'tournament'
  const p = { league: { teamCount: 12, tradeDeadlineWeek: 11, waiverType: 'faab', waiverBudget: 100, playoffTeams: 6 }, settings: { draftType: 'snake', rounds: 15 }, settingsSnapshot: {} }
  return {
    leagueId: 'L1', kind, leagueName: 'Group A', leagueAvatarUrl: null, sport: 'NFL', season: 2026, teamCount: 12, leagueArt: null,
    canEdit: true, isHeadCommissioner: true, importedFrom: null, myTeam: { name: 'Mine', avatarUrl: null },
    notifications: { groups: buildNotificationGroups(kind, true), on: {}, leagueEnabled: true },
    general: buildGeneralGroups(p, kind), waivers: buildWaiverGroups(p, kind), typeRules: buildTypeRuleGroups(p, kind),
    commissionerNote: null, roster: [], scoring: null, draft: buildDraftGroups(p), draftOrder: [], members: [], coOwners: null, invite: null,
    draftHistory: null, seasons: [], standings: [], highScores: [], playerHighScores: null, correctionWeeks: null,
    commissionerTasks: { cards: [], overflow: [] },
    connected: { kind: 'tournament', name: 'Fall Classic', hubHref: '/tournament-hub/T1', isGroupOwner: true, leagues: [], draftSchedule: null },
    ...over,
  }
}
const cb = (): HubCallbacks => ({
  onToggleSetting: vi.fn(), onSaveTeamName: vi.fn(async () => null), onSaveNote: vi.fn(async () => null), onToggleNotification: vi.fn(),
  onToggleLeagueNotifications: vi.fn(), onToggleCoCommissioner: vi.fn(), onInviteCoOwner: vi.fn(async () => null), onOpenEditor: vi.fn(), onCopy: vi.fn(),
})

describe('the Tournament card', () => {
  it('opens the tournament rules in place and links the board, for a league of a tournament', () => {
    const c = cb()
    render(<LeagueSettingsHubView data={makeData()} cb={c} initialTab="hub" />)
    expect(document.getElementById('af-lsh-tournament')).toBeTruthy()
    fireEvent.click(screen.getByTestId('hub-tournament-rules'))
    expect(c.onOpenEditor).toHaveBeenCalledWith('tournament-rules')
    expect(screen.getByTestId('hub-tournament-board').getAttribute('href')).toBe('/tournament-hub/T1')
  })

  it('no card for a league that is not in a tournament, or one imported from another site', () => {
    const { unmount } = render(<LeagueSettingsHubView data={makeData({ connected: null })} cb={cb()} initialTab="hub" />)
    expect(document.getElementById('af-lsh-tournament')).toBeNull()
    unmount()
    render(<LeagueSettingsHubView data={makeData({ importedFrom: 'Sleeper' })} cb={cb()} initialTab="hub" slots={{ importedCommish: <div /> }} />)
    expect(document.getElementById('af-lsh-tournament')).toBeNull()
  })

  it('is a registered sub-page that opens on the Commissioner Hub', () => {
    expect(SETTINGS_SUB_PAGE_IDS).toContain('tournament-rules')
    expect(SUB_PAGE_TITLES['tournament-rules']).toBe('Tournament rules')
    expect(hubTabForSubPage('tournament-rules')).toBe('hub')
  })
})

describe('the tournament rules editor', () => {
  let calls: Array<{ url: string; init?: RequestInit }>
  let read: unknown
  beforeEach(() => {
    calls = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init })
      if (init?.method === 'PATCH') return { ok: true, json: async () => ({ note: 'Saved.' }) }
      return { ok: true, json: async () => read }
    }))
  })
  afterEach(() => vi.unstubAllGlobals())

  const owner = (over: Record<string, unknown> = {}) => ({
    inTournament: true, tournamentId: 'T1', name: 'Fall Classic', hubHref: '/tournament-hub/T1', owner: true,
    rules: { name: 'Fall Classic', advancersPerLeague: 2, wildcardCount: 4, bubbleEnabled: true, bubbleSize: 3, conferences: [{ id: 'c1', name: 'East' }] },
    ...over,
  })

  it('the commissioner edits the cut and saves only the fields the tournament takes', async () => {
    read = owner()
    render(<TournamentRulesEditor leagueId="L1" />)
    await waitFor(() => expect(screen.getByTestId('tournament-rules-editor')).toBeTruthy())
    expect((screen.getByTestId('tournament-rules-advancersPerLeague') as HTMLInputElement).value).toBe('2')
    fireEvent.change(screen.getByTestId('tournament-rules-wildcardCount'), { target: { value: '6' } })
    fireEvent.click(screen.getByTestId('tournament-rules-save'))
    await waitFor(() => expect(calls.some((c) => c.init?.method === 'PATCH')).toBe(true))
    const patch = calls.find((c) => c.init?.method === 'PATCH')!
    expect(patch.url).toBe('/api/tournament/T1/settings')
    expect(JSON.parse(String(patch.init!.body))).toEqual({
      name: 'Fall Classic', advancersPerLeague: 2, wildcardCount: 6, bubbleEnabled: true, bubbleSize: 3, conferenceNames: [{ id: 'c1', name: 'East' }],
    })
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Saved.'))
  })

  it('anyone else is told who sets the rules, and sees no values', async () => {
    read = { inTournament: true, tournamentId: 'T1', name: 'Fall Classic', hubHref: '/tournament-hub/T1', owner: false }
    render(<TournamentRulesEditor leagueId="L1" />)
    await waitFor(() => expect(screen.getByTestId('tournament-rules-not-owner').textContent).toMatch(/set by the tournament’s commissioner/))
    expect(screen.queryByTestId('tournament-rules-save')).toBeNull()
  })

  it('published rules are frozen, and say where to change them', async () => {
    read = owner({ frozen: true })
    render(<TournamentRulesEditor leagueId="L1" />)
    await waitFor(() => expect(screen.getByTestId('tournament-rules-frozen')).toBeTruthy())
    expect((screen.getByTestId('tournament-rules-save') as HTMLButtonElement).disabled).toBe(true)
  })
})
