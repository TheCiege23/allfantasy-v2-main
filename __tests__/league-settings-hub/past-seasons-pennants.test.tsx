/**
 * Record Book › League History › Past seasons: a champion's season hangs a pennant, and the season
 * being played is not listed as a past one (lib/league-settings-hub/recordBookModel.ts `pastSeasonsFor`).
 */
import React from 'react'
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LeagueSettingsHubView, type HubCallbacks, type HubViewData } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildTypeRuleGroups, buildWaiverGroups, type HubKind } from '@/lib/league-settings-hub/hubModel'
import { pastSeasonsFor } from '@/lib/league-settings-hub/recordBookModel'

afterEach(cleanup)

describe('pastSeasonsFor', () => {
  const row = (season: unknown, championName: unknown = null, over: Record<string, unknown> = {}) => ({ season, championName, runnerUpName: null, championAvatar: null, status: 'complete', ...over })

  it('lists seasons newest first, with the champion and runner-up as stored', () => {
    expect(pastSeasonsFor([
      row(2023, 'Aces', { runnerUpName: 'Bears' }),
      row(2025, 'Cats'),
      row(2024, 'Dogs', { runnerUpName: 'Eels' }),
    ])).toEqual([
      { year: 2025, champion: 'Cats', championAvatar: null, runnerUp: null },
      { year: 2024, champion: 'Dogs', championAvatar: null, runnerUp: 'Eels' },
      { year: 2023, champion: 'Aces', championAvatar: null, runnerUp: 'Bears' },
    ])
  })

  it.each(['active', 'setup', 'in_season', 'drafting', 'ACTIVE'])('🛑 leaves out the season being played (status %s, no champion)', (status) => {
    const out = pastSeasonsFor([row(2026, null, { status }), row(2025, 'Cats')])!
    expect(out.map((s) => s.year)).toEqual([2025])
  })

  it('a league in its first season has no past season at all', () => {
    expect(pastSeasonsFor([row(2026, null, { status: 'active' })])).toEqual([])
  })

  it('keeps the newest season once it is finished, champion recorded or not', () => {
    expect(pastSeasonsFor([row(2026, null, { status: 'complete' }), row(2025, 'Cats')])!.map((s) => s.year)).toEqual([2026, 2025])
    expect(pastSeasonsFor([row(2026, null, { status: 'completed' })])!.map((s) => s.year)).toEqual([2026])
    // No status at all is not a claim that it is still going.
    expect(pastSeasonsFor([row(2026, null, { status: null })])!.map((s) => s.year)).toEqual([2026])
  })

  it('keeps the newest season when it has a champion, whatever the status says', () => {
    expect(pastSeasonsFor([row(2026, 'Aces', { status: 'active' })])).toEqual([{ year: 2026, champion: 'Aces', championAvatar: null, runnerUp: null }])
  })

  it('an OLDER season with no champion stays, even with a status that never got finished', () => {
    const out = pastSeasonsFor([row(2026, 'Aces'), row(2024, null, { status: 'in_season' })])!
    expect(out).toEqual([
      { year: 2026, champion: 'Aces', championAvatar: null, runnerUp: null },
      { year: 2024, champion: null, championAvatar: null, runnerUp: null },
    ])
  })

  it('passes a champion picture on only when the browser can load it as it is', () => {
    const avatar = (championAvatar: unknown) => pastSeasonsFor([row(2025, 'Cats', { championAvatar })])![0]!.championAvatar
    expect(avatar('https://sleepercdn.com/avatars/abc')).toBe('https://sleepercdn.com/avatars/abc')
    expect(avatar('http://example.test/a.png')).toBe('http://example.test/a.png')
    expect(avatar('/avatars/a.png')).toBe('/avatars/a.png')
    // A bare platform id, a protocol-relative URL, a script URL, blank, or not a string: initials instead.
    for (const bad of ['a1b2c3d4e5', '//evil.test/a.png', 'javascript:alert(1)', 'data:image/png;base64,AAAA', '  ', 42, null, undefined]) expect(avatar(bad)).toBeNull()
  })

  it('a picture with no champion to go with it is dropped', () => {
    expect(pastSeasonsFor([row(2025, null, { championAvatar: 'https://sleepercdn.com/avatars/abc' })])![0]!.championAvatar).toBeNull()
  })

  it('blank names are no name, and a row with no usable year is skipped', () => {
    expect(pastSeasonsFor([row(2025, '   ', { runnerUpName: '' }), row('not a year', 'Aces'), row(null, 'Bears'), row('', 'Dogs'), row(2024.5, 'Cats')])).toEqual([
      { year: 2025, champion: null, championAvatar: null, runnerUp: null },
    ])
  })

  it('tells "no list yet" from "an empty list"', () => {
    expect(pastSeasonsFor(undefined)).toBeUndefined()
    expect(pastSeasonsFor(null)).toBeUndefined()
    expect(pastSeasonsFor([])).toEqual([])
  })
})

function makeData(kind: HubKind, seasons: HubViewData['seasons']): HubViewData {
  const p = {
    league: { teamCount: 12, tradeDeadlineWeek: 11, preventBenchDrops: false, waiverType: 'faab', waiverBudget: 100, playoffTeams: 6 },
    settings: { draftType: 'snake', rounds: 15, autostart: true, cpuAutoPick: true },
    settingsSnapshot: {},
  }
  return {
    leagueId: 'L1', kind, leagueName: 'Kingdom North', leagueAvatarUrl: null, sport: 'NFL', season: 2026, teamCount: 12, leagueArt: null,
    canEdit: false, isHeadCommissioner: false, importedFrom: null,
    myTeam: { name: 'Ghost Protocol', avatarUrl: null },
    notifications: { groups: buildNotificationGroups(kind, false), on: {}, leagueEnabled: true },
    general: buildGeneralGroups(p, kind), waivers: buildWaiverGroups(p, kind), typeRules: buildTypeRuleGroups(p, kind),
    commissionerNote: null, roster: [], scoring: null, draft: buildDraftGroups(p), draftOrder: [],
    members: [{ id: 't1', name: 'Head', teamName: 'A', avatarUrl: null, isCommissioner: true, isCoCommissioner: false, isYou: true }],
    coOwners: null, invite: { link: null, filled: 12, capacity: 12 }, draftHistory: null, seasons, standings: [], highScores: [],
    playerHighScores: null, correctionWeeks: null,
  }
}

const cb = (): HubCallbacks => ({
  onToggleSetting: vi.fn(), onSaveTeamName: vi.fn(async () => null), onSaveNote: vi.fn(async () => null),
  onToggleNotification: vi.fn(), onToggleLeagueNotifications: vi.fn(), onToggleCoCommissioner: vi.fn(),
  onInviteCoOwner: vi.fn(async () => null), onOpenEditor: vi.fn(), onCopy: vi.fn(),
})

const show = (seasons: HubViewData['seasons'], kind: HubKind = 'redraft') =>
  render(<LeagueSettingsHubView data={makeData(kind, seasons)} cb={cb()} initialTab="record" />)

describe('Record Book › Past seasons', () => {
  it('a champion’s season hangs a pennant with the year, beside the champion’s name', () => {
    show([{ year: 2025, champion: 'BlitzKing22', runnerUp: 'LateRoundQB', championAvatar: null }])
    const row = screen.getByTestId('record-book-past-season')
    expect(row.getAttribute('data-pennant')).toBe('true')
    expect(within(row).getByTestId('record-book-pennant').textContent).toBe('2025')
    expect(within(row).getByText('BlitzKing22').tagName).toBe('STRONG')
    expect(row.textContent).toContain('Champion · Runner-up LateRoundQB')
    // The year is said once, on the pennant.
    expect(row.textContent!.match(/2025/g)).toHaveLength(1)
  })

  it('shows the champion’s picture when there is one, initials when there is not', () => {
    show([
      { year: 2025, champion: 'BlitzKing22', runnerUp: null, championAvatar: 'https://sleepercdn.com/avatars/abc' },
      { year: 2024, champion: 'Late Round', runnerUp: null, championAvatar: null },
    ])
    const [withPic, without] = screen.getAllByTestId('record-book-past-season')
    expect(withPic!.querySelector('.af-lsh-face img')!.getAttribute('src')).toBe('https://sleepercdn.com/avatars/abc')
    expect(without!.querySelector('.af-lsh-face img')).toBeNull()
    expect(without!.querySelector('.af-lsh-face')!.textContent).toBe('LR')
  })

  it('🛑 a season with no champion on record gets no pennant and no picture, and says so', () => {
    show([{ year: 2021, champion: null, runnerUp: null }])
    const row = screen.getByTestId('record-book-past-season')
    expect(row.getAttribute('data-pennant')).toBeNull()
    expect(within(row).queryByTestId('record-book-pennant')).toBeNull()
    expect(row.querySelector('.af-lsh-face')).toBeNull()
    expect(within(row).getByText('2021 Season').tagName).toBe('STRONG')
    expect(row.textContent).toContain('Champion not recorded')
  })

  it('one pennant per title: a row each, in the order given', () => {
    show([
      { year: 2025, champion: 'Aces', runnerUp: null },
      { year: 2024, champion: null, runnerUp: null },
      { year: 2023, champion: 'Bears', runnerUp: 'Cats' },
    ])
    expect(screen.getAllByTestId('record-book-past-season')).toHaveLength(3)
    expect(screen.getAllByTestId('record-book-pennant').map((p) => p.textContent)).toEqual(['2025', '2023'])
  })

  it('uses the format’s own word for its winner', () => {
    show([{ year: 2025, champion: 'Aces', runnerUp: null }], 'guillotine')
    const row = screen.getByTestId('record-book-past-season')
    expect(row.textContent).toContain('Last team standing')
    expect(row.textContent).not.toContain('Champion')
  })

  it('no past season yet keeps the plain note, with no pennant', () => {
    show([])
    expect(screen.getByText('Past seasons appear here once one is complete.')).toBeTruthy()
    expect(screen.queryByTestId('record-book-pennant')).toBeNull()
  })

  it('end to end: the season being played never reaches the list as "Champion not recorded"', () => {
    show(pastSeasonsFor([
      { season: 2026, championName: null, runnerUpName: null, status: 'active' },
      { season: 2025, championName: 'Aces', runnerUpName: 'Bears', status: 'complete' },
    ]))
    expect(screen.getAllByTestId('record-book-past-season')).toHaveLength(1)
    expect(screen.queryByText('Champion not recorded')).toBeNull()
    expect(screen.queryByText('2026 Season')).toBeNull()
  })
})
