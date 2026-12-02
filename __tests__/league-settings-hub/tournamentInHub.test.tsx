import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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

describe('a Create League → Tournament tournament (LegacyTournament, 2026-12-02: its leagues use the shared Settings page)', () => {
  let calls: Array<{ url: string; init?: RequestInit }>
  let read: unknown
  beforeEach(() => {
    calls = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init })
      if (init?.method === 'PATCH') return { ok: true, json: async () => ({ changed: ['advancementPerLeague'] }) }
      return { ok: true, json: async () => read }
    }))
  })
  afterEach(() => vi.unstubAllGlobals())

  const legacy = (over: Record<string, unknown> = {}) => ({
    inTournament: true, system: 'legacy', tournamentId: 'LT1', name: 'Old Cup', hubHref: '/tournament/LT1', owner: true, locked: false, live: false,
    rules: { name: 'Old Cup', description: 'Fall fun', advancementPerLeague: 4, benchSpotsElimination: 2, faabBudgetDefault: 100, faabResetByRound: true, bubbleEnabled: false, bubbleSize: 0, draftType: 'snake' },
    ...over,
  })

  it('its creator edits the tournament rules in place, and only what changed is sent', async () => {
    read = legacy()
    render(<TournamentRulesEditor leagueId="L1" />)
    await waitFor(() => expect(screen.getByTestId('tournament-rules-editor').getAttribute('data-system')).toBe('legacy'))
    fireEvent.change(screen.getByTestId('tournament-rules-advancementPerLeague'), { target: { value: '6' } })
    fireEvent.click(screen.getByTestId('tournament-rules-save'))
    await waitFor(() => expect(calls.some((c) => c.init?.method === 'PATCH')).toBe(true))
    const patch = calls.find((c) => c.init?.method === 'PATCH')!
    expect(patch.url).toBe('/api/tournament/LT1/settings/update')
    // The route refuses ANY draft type or bubble field once elimination is live, so unchanged ones are never sent.
    expect(JSON.parse(String(patch.init!.body))).toEqual({ advancementPerLeague: 6 })
  })

  it('once elimination is live, the draft type and bubble are shown but cannot change; locked, the name cannot', async () => {
    read = legacy({ live: true, locked: true })
    render(<TournamentRulesEditor leagueId="L1" />)
    await waitFor(() => expect(screen.getByTestId('tournament-rules-live')).toBeTruthy())
    expect((screen.getByTestId('tournament-rules-draftType') as HTMLSelectElement).disabled).toBe(true)
    expect((screen.getByTestId('tournament-rules-bubbleEnabled') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByTestId('tournament-rules-name') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByTestId('tournament-rules-advancementPerLeague') as HTMLInputElement).disabled).toBe(false)
  })

  it('the read answers for both systems, and only a legacy tournament\u2019s creator sees its values', () => {
    const route = readFileSync(resolve(process.cwd(), 'app/api/leagues/[leagueId]/tournament-settings/route.ts'), 'utf8')
    expect(route).toMatch(/prisma\.legacyTournamentLeague\.findUnique/)
    expect(route).toMatch(/if \(t\.creatorId !== userId\) return \{ \.\.\.base, owner: false \}/)
    expect(route).toMatch(/system: 'shell' as const/)
  })

  it('its leagues open their own league page; only the tournament\u2019s hub row opens the tournament home', () => {
    const page = readFileSync(resolve(process.cwd(), 'app/league/[leagueId]/page.tsx'), 'utf8')
    expect(page).toMatch(/if \(tournamentHref && String\(leagueSettings\.league_type \?\? ''\)\.trim\(\)\.toLowerCase\(\) === 'tournament_hub' && !createdFromLeagueCreate\) \{\s*redirect\(tournamentHref\)/)
  })

  it('its pop-up no longer edits a league\u2019s scoring, roster, waivers or trades; it links each league\u2019s Settings page', () => {
    const modal = readFileSync(resolve(process.cwd(), 'app/tournament/[tournamentId]/components/TournamentSettingsModalEditable.tsx'), 'utf8')
    for (const tab of ['scoring', 'roster', 'waivers', 'trades']) expect(modal).not.toMatch(new RegExp(`id: '${tab}'`))
    expect(modal).not.toMatch(/feeder-league\/settings/)
    expect(modal).toMatch(/href=\{`\/league\/\$\{encodeURIComponent\(league\.leagueId\)\}\?view=settings`\}/)
  })
})
