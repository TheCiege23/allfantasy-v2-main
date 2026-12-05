import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LeagueSettingsHubView, type HubCallbacks, type HubViewData } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { JoinRequestsSlot } from '@/components/league-settings/hub/JoinRequestsSlot'
import { buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildTypeRuleGroups, buildWaiverGroups } from '@/lib/league-settings-hub/hubModel'

/**
 * "Waiting to join" (2026-12-02). An invite-link join from a manager outside the league's Career Level range is held
 * for the commissioner, and the notification said "Review the request in league settings" — but no screen a native
 * league opens listed those requests, so commissioners could not let anyone in. The card lists them (and Find a
 * League requests) at the top of Members and of the Commissioner Hub, and the links point at the Commissioner Hub.
 */

// The Sleeper layout's Commissioner Hub mounts tools that read the language provider.
vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  return { ...actual, useLanguage: () => actual.defaultLanguageValue }
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function makeData(): HubViewData {
  const kind = 'redraft'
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

const cb = (): HubCallbacks => ({
  onToggleSetting: vi.fn(), onSaveTeamName: vi.fn(async () => null), onSaveNote: vi.fn(async () => null),
  onToggleNotification: vi.fn(), onToggleLeagueNotifications: vi.fn(), onToggleCoCommissioner: vi.fn(),
  onInviteCoOwner: vi.fn(async () => null), onOpenEditor: vi.fn(), onCopy: vi.fn(),
})

const slot = { joinRequests: <div data-testid="jr-slot" /> }

describe('where "Waiting to join" sits', () => {
  it('first on League Setup, where every link sent before the fix lands (`/league/:id/settings`)', () => {
    render(<LeagueSettingsHubView data={makeData()} cb={cb()} slots={slot} initialTab="setup" />)
    const card = screen.getByTestId('jr-slot')
    const panel = document.getElementById('af-lsh-panel')!
    const firstCard = panel.querySelector('section, [data-testid="jr-slot"]')
    expect(firstCard).toBe(card)
  })

  it('first on Members', () => {
    render(<LeagueSettingsHubView data={makeData()} cb={cb()} slots={slot} initialTab="members" />)
    const card = screen.getByTestId('jr-slot')
    const invite = document.getElementById('invite') ?? screen.getByText('Invite to League')
    // Before the invite card (and everything else on the tab).
    expect(card.compareDocumentPosition(invite) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('on the Commissioner Hub, before the "this week" list, in both layouts', () => {
    for (const sleeperLayout of [false, true]) {
      const { unmount } = render(<LeagueSettingsHubView data={makeData()} cb={cb()} slots={slot} initialTab="hub" sleeperLayout={sleeperLayout} />)
      const card = screen.getByTestId('jr-slot')
      const needs = screen.getByText(/^(This week|\d+ things? this week)$/)
      expect(card.compareDocumentPosition(needs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      unmount()
    }
  })
})

type Call = { url: string; init?: RequestInit }

function stubFetch(classRequests: unknown[], finderRequests: unknown[]) {
  const calls: Call[] = []
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    const body = url.includes('/invite')
      ? { managerClass: { band: [2, 8], requests: classRequests } }
      : { listed: true, hidden: false, requests: finderRequests }
    return { ok: true, json: async () => body } as Response
  })
  vi.stubGlobal('fetch', fetchMock)
  return calls
}

describe('JoinRequestsSlot', () => {
  beforeEach(() => vi.unstubAllGlobals())

  it('draws nothing when nobody is waiting', async () => {
    const calls = stubFetch([], [{ id: 'r0', status: 'accepted', message: null, createdAt: '2026-12-01T00:00:00Z', name: 'Done', username: null }])
    const { container } = render(<JoinRequestsSlot leagueId="L1" />)
    await waitFor(() => expect(calls.length).toBe(2))
    expect(container.innerHTML).toBe('')
  })

  it('lists both kinds, and each answer goes to its own endpoint', async () => {
    const calls = stubFetch(
      [{ userId: 'u9', username: 'rookie', displayName: null, careerLevel: 12, history: 'No verified results on file.', requestedAt: '2026-12-01T00:00:00Z' }],
      [{ id: 'req7', status: 'pending', message: 'Saw it on Find a League', createdAt: '2026-12-01T00:00:00Z', name: 'Pat', username: 'pat' }],
    )
    render(<JoinRequestsSlot leagueId="L1" />)
    await screen.findByText('Waiting to join · 2')
    expect(screen.getByText('@rookie')).toBeTruthy()
    expect(screen.getByText('@pat')).toBeTruthy()
    expect(screen.getByText(/levels 2–8/)).toBeTruthy()

    const approve = screen.getAllByTestId('hub-join-request-approve')
    fireEvent.click(approve[0])
    await waitFor(() => expect(calls.some((c) => c.init?.method === 'PATCH')).toBe(true))
    const levelPatch = calls.find((c) => c.init?.method === 'PATCH')!
    expect(levelPatch.url).toBe('/api/commissioner/leagues/L1/invite')
    expect(JSON.parse(String(levelPatch.init?.body))).toEqual({ action: 'approve', userId: 'u9' })
    await screen.findByText(/can join now/)

    fireEvent.click(screen.getAllByTestId('hub-join-request-decline')[1])
    await waitFor(() => expect(calls.filter((c) => c.init?.method === 'PATCH').length).toBe(2))
    const finderPatch = calls.filter((c) => c.init?.method === 'PATCH')[1]
    expect(finderPatch.url).toBe('/api/find-league/leagues/L1/request')
    expect(JSON.parse(String(finderPatch.init?.body))).toEqual({ action: 'decline', requestId: 'req7' })
  })
})

describe('the links that announce a request open the Commissioner Hub', () => {
  const src = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8')
  it('the Career Level request notification and the "Needs you" task', () => {
    expect(src('lib/league-join/classRequests.ts')).toMatch(/actionHref: `\/league\/\$\{input\.leagueId\}\?view=commissioner`/)
    expect(src('lib/league-join/classRequests.ts')).not.toMatch(/^\s*actionHref: `\/league\/\$\{input\.leagueId\}\/settings`/m)
    expect(src('lib/commissioner-workspace/inboxTasks.ts')).toMatch(/'operational:join-requests:v1'.*`\/league\/\$\{id\}\?view=commissioner`\)/)
    expect(src('app/api/find-league/leagues/[leagueId]/request/route.ts')).toMatch(/actionHref: `\/league\/\$\{leagueId\}\?view=commissioner`, requestId/)
  })
})

/*
 * Superseded 2026-12-05 (simplify plan Phase 3, the approved mockup; the user chose it over the 2026-12-02 "League
 * health first"): the "this week" list leads, and League health folds into its "N managers need you" row and opens
 * under "Managers and who can run the league".
 */
describe('League health sits under Managers, behind the "this week" list, in every layout', () => {
  it('redraft (Sleeper layout) and every other format', () => {
    for (const sleeperLayout of [true, false]) {
      const { unmount } = render(
        <LeagueSettingsHubView data={makeData()} cb={cb()} initialTab="hub" sleeperLayout={sleeperLayout} slots={{ leagueHealth: <div data-testid="health-slot" /> }} />,
      )
      const health = screen.getByTestId('health-slot')
      const needs = screen.getByText(/^(This week|\d+ things? this week)$/)
      expect(needs.compareDocumentPosition(health) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(health.closest('[data-door]')?.getAttribute('data-door')).toBe('managers')
      unmount()
    }
  })
})
