import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LeagueSettingsHubView, type HubCallbacks, type HubViewData } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildTypeRuleGroups, buildWaiverGroups } from '@/lib/league-settings-hub/hubModel'

/**
 * The Commissioner Hub keys its blocks by league, so a block starts fresh when the league changes. Two neighbours with
 * the same key make React lose the first: every redraw left another copy on the page, and each copy read its data again.
 * Seen live on 2026-12-25 with 38 copies of the three summary cards. A block must be on the page once, however often
 * the hub redraws.
 */

const { mounts, stand } = vi.hoisted(() => ({
  mounts: {} as Record<string, number>,
  stand: { in: null as unknown as (name: string) => React.ReactElement },
}))
/** Stands in for a block that reads its own data, and counts how often it was started. */
function Block({ name }: { name: string }) {
  React.useEffect(() => {
    mounts[name] = (mounts[name] ?? 0) + 1
  }, [name])
  return <div data-testid={`block-${name}`} />
}
stand.in = (name) => <Block name={name} />

vi.mock('@/components/core-app/commissioner/CommissionerSnapshot', () => ({ CommissionerSnapshot: () => stand.in('snapshot') }))
vi.mock('@/components/core-app/LeagueFinder', () => ({ LeagueFinder: () => stand.in('finder') }))
vi.mock('@/components/core-app/commissioner/HubOperations', () => ({ HubOperations: ({ panel }: { panel: string }) => stand.in(panel) }))
vi.mock('@/components/league-settings/hub/RunsItself', () => ({
  useRunsItself: () => ({ view: undefined, reload: async () => undefined }),
  RunsItselfDone: () => stand.in('done'),
  RunsItselfChores: () => stand.in('chores'),
}))
vi.mock('@/components/core-app/commissioner/HubFoldOpener', () => ({ HubFoldOpener: () => null }))
vi.mock('@/components/league-settings/hub/MyLeaguePreferences', async (original) => ({
  ...(await original<typeof import('@/components/league-settings/hub/MyLeaguePreferences')>()),
  CommissionerLineupPolicy: () => stand.in('policy'),
}))

let errors: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  for (const name of Object.keys(mounts)) delete mounts[name]
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })))
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  errors.mockRestore()
  vi.unstubAllGlobals()
})

function makeData(over: Partial<HubViewData> = {}): HubViewData {
  const kind = over.kind ?? 'redraft'
  const p = {
    league: { teamCount: 12, waiverType: 'faab', waiverBudget: 100, playoffTeams: 6 },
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
    commissionerSnapshot: {} as HubViewData['commissionerSnapshot'],
    ...over,
  }
}

const CONNECTED = { kind: 'tournament', name: 'Kingdom Cup', hubHref: '/x', leagues: [] } as unknown as HubViewData['connected']
const cb = { onOpenEditor: vi.fn(), onRefreshCommissionerQueue: vi.fn() } as unknown as HubCallbacks
const view = (data: HubViewData) => <LeagueSettingsHubView data={data} cb={cb} initialTab="hub" slots={{ importedCommish: <i /> }} />

const EVERY_LEAGUE = ['snapshot', 'finder', 'parity', 'done', 'chores', 'activity', 'integrity', 'connected']
const times = (names: string[], n: number) => Object.fromEntries(names.map((name) => [name, n]))
const copies = (names: string[]) => Object.fromEntries(names.map((name) => [name, screen.queryAllByTestId(`block-${name}`).length]))
const sameKeyWarnings = () => errors.mock.calls.filter((call) => /same key/.test(String(call[0])))

describe('every Commissioner Hub block is on the page once, however often it redraws', () => {
  it.each([
    ['an imported league', makeData({ importedFrom: 'Sleeper' })],
    ['an AllFantasy league', makeData()],
    ['a dynasty league', makeData({ kind: 'dynasty' })],
    ['a league in a connected group', makeData({ connected: CONNECTED })],
  ])('%s', async (_name, data) => {
    const { rerender } = render(view(data))
    for (let i = 0; i < 6; i++) await act(async () => rerender(view({ ...data })))
    expect(copies(EVERY_LEAGUE)).toEqual(times(EVERY_LEAGUE, 1))
    expect(sameKeyWarnings()).toEqual([])
  })

  it('a Pirate league with its What runs itself section open', async () => {
    const data = makeData({ kind: 'pirate' })
    const { rerender } = render(view(data))
    const door = screen.getByTestId('hub-door-automations') as HTMLDetailsElement
    await act(async () => {
      door.open = true
      fireEvent(door, new Event('toggle'))
    })
    for (let i = 0; i < 6; i++) await act(async () => rerender(view({ ...data })))
    const names = [...EVERY_LEAGUE, 'policy']
    expect(copies(names)).toEqual(times(names, 1))
    expect(sameKeyWarnings()).toEqual([])
  })

  it('a redraw keeps each block, so none of them reads its data again', async () => {
    const data = makeData({ importedFrom: 'Sleeper' })
    const { rerender } = render(view(data))
    for (let i = 0; i < 6; i++) await act(async () => rerender(view({ ...data })))
    expect(mounts).toEqual(times(EVERY_LEAGUE, 1))
  })

  it('another league still starts every block fresh', async () => {
    const data = makeData({ importedFrom: 'Sleeper' })
    const { rerender } = render(view(data))
    await act(async () => rerender(view({ ...data, leagueId: 'L2' })))
    expect(copies(EVERY_LEAGUE)).toEqual(times(EVERY_LEAGUE, 1))
    expect(mounts).toEqual(times(EVERY_LEAGUE, 2))
  })
})
