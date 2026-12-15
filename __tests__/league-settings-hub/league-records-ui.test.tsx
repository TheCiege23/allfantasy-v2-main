import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ language: 'en', share: vi.fn(async () => 'downloaded' as const) }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => ({ language: h.language }) }))
vi.mock('@/components/decide/shareCard', () => ({ shareCardImage: h.share }))

import { LeagueRecords, LeagueRivalries, resetLeagueH2HRequests } from '@/components/league-settings/hub/LeagueRecordsRivalries'
import { LeagueSettingsHubView, type HubCallbacks, type HubViewData } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildTypeRuleGroups, buildWaiverGroups } from '@/lib/league-settings-hub/hubModel'
import type { LeagueH2HPayload } from '@/lib/league-history/sleeperH2HService'
import type { LeagueH2HResponse } from '@/lib/league-settings-hub/leagueRecords'

/*
 * Record Book › League Records and Rivalries, as drawn. The payload is the one the model test adds
 * up by hand (__tests__/league-settings-hub/league-records.test.ts), written out here as the route
 * would send it: Ana 2-0 Ben, Ana 1-1 Cy, Ben 0-2 Cy.
 */
const opp = (opponentOwnerId: string, wins: number, losses: number, avgMargin: number, closest: { season: string; week: number; margin: number }) => ({ opponentOwnerId, wins, losses, ties: 0, avgMargin, closest })
const mgr = (ownerId: string, name: string, byOpponent: ReturnType<typeof opp>[]) => ({ ownerId, name, avatar: null, teamName: null, games: 4, avgPoints: 100, high: 140, low: 80, stdev: 10, topHalfPct: 50, trend: null, byOpponent })

const H2H: LeagueH2HPayload = {
  version: 2, fetchedAt: 'x', staleAsOf: null, sleeperLeagueId: 'L', source: 'sleeper', seasons: ['2024', '2025'], totalGames: 6, latestWeekAwards: null, missing: [],
  managers: [
    mgr('c', 'Cy', [opp('a', 1, 1, 24, { season: '2025', week: 3, margin: -2 }), opp('b', 2, 0, 22.8, { season: '2024', week: 2, margin: 5.5 })]),
    mgr('a', 'Ana', [opp('b', 2, 0, 10.2, { season: '2025', week: 1, margin: 0.4 }), opp('c', 1, 1, -24, { season: '2025', week: 3, margin: 2 })]),
    mgr('b', 'Ben', [opp('a', 0, 2, -10.2, { season: '2025', week: 1, margin: -0.4 }), opp('c', 0, 2, -22.8, { season: '2024', week: 2, margin: -5.5 })]),
  ],
  records: {
    highestWeek: { ownerId: 'c', points: 140, season: '2025', week: 2 },
    lowestWeek: { ownerId: 'a', points: 80, season: '2024', week: 3 },
    biggestBlowout: { winnerOwnerId: 'c', loserOwnerId: 'a', margin: 50, season: '2024', week: 3 },
    closestGame: { winnerOwnerId: 'a', loserOwnerId: 'b', margin: 0.4, season: '2025', week: 1 },
    longestWinStreak: { ownerId: 'c', length: 3, fromSeason: '2024', fromWeek: 2, toSeason: '2025', toWeek: 2, active: false },
    longestLossStreak: { ownerId: 'b', length: 4, fromSeason: '2024', fromWeek: 1, toSeason: '2025', toWeek: 2, active: true },
    bestSeasonAvg: { ownerId: 'c', season: '2024', avg: 112.2, games: 3 },
    mostSeasonPoints: { ownerId: 'c', season: '2024', points: 336.5, games: 3 },
  },
}
const asAna: LeagueH2HResponse = { supported: true, viewerSleeperUserId: 'a', h2h: H2H }
const asNobody: LeagueH2HResponse = { supported: true, viewerSleeperUserId: null, h2h: H2H }

/** Text as a reader sees it: the non-breaking spaces in "2025 Wk 1" read as spaces. */
const text = (el: Element | null) => (el?.textContent ?? '').replace(/ /g, ' ')
const recordRow = (key: string) => document.querySelector(`[data-record="${key}"]`)
const answer = () => text(screen.getByTestId('hub-rivalry-answer'))
const selects = () => screen.getAllByRole('combobox') as HTMLSelectElement[]

beforeEach(() => {
  h.language = 'en'
  h.share.mockClear()
  resetLeagueH2HRequests()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('League Records', () => {
  it('draws each record with its manager, when it happened and the number', () => {
    render(<LeagueRecords leagueId="L" preload={asNobody} />)
    expect(text(recordRow('highestWeek'))).toBe('Highest weekCy2025 Wk 2140.0')
    expect(text(recordRow('lowestWeek'))).toBe('Lowest weekAna2024 Wk 380.0')
    expect(text(recordRow('biggestBlowout'))).toBe('Biggest blowoutCyover Ana · 2024 Wk 3by 50.0')
    expect(text(recordRow('closestGame'))).toBe('Closest gameAnaover Ben · 2025 Wk 1by 0.4')
    expect(text(recordRow('longestWinStreak'))).toBe('Longest win streakCy2024 Wk 2 to 2025 Wk 23 in a row')
    expect(text(recordRow('longestLossStreak'))).toBe('Longest losing streakBen2024 Wk 1 to 2025 Wk 2 · still going4 in a row')
    expect(text(recordRow('mostSeasonPoints'))).toBe('Most points in a seasonCy2024 · 3 weeks336.5')
    expect(text(recordRow('bestSeasonAvg'))).toBe('Best season averageCy2024 · 3 weeks112.2')
    // The total sits directly above the average.
    expect([...document.querySelectorAll('[data-record]')].map((el) => el.getAttribute('data-record')).slice(-2)).toEqual(['mostSeasonPoints', 'bestSeasonAvg'])
    expect(screen.getByText('From 6 games across 2 seasons.')).toBeTruthy()
  })

  it('prints a four-figure season total in full, and one week as “1 week”', () => {
    const big = { ...H2H, records: { ...H2H.records, mostSeasonPoints: { ownerId: 'a', season: '2023', points: 1650.45, games: 1 } } }
    render(<LeagueRecords leagueId="L" preload={{ supported: true, viewerSleeperUserId: null, h2h: big }} />)
    expect(text(recordRow('mostSeasonPoints'))).toBe('Most points in a seasonAna2023 · 1 week1650.45')
  })

  it('leaves the row out, and draws the rest, for a payload cached before the record existed', () => {
    const { mostSeasonPoints: _gone, ...older } = H2H.records
    render(<LeagueRecords leagueId="L" preload={{ supported: true, viewerSleeperUserId: null, h2h: { ...H2H, records: older } }} />)
    expect(recordRow('mostSeasonPoints')).toBeNull()
    expect(document.querySelectorAll('[data-record]')).toHaveLength(7)
  })

  it('marks the viewer’s own records', () => {
    render(<LeagueRecords leagueId="L" preload={asAna} />)
    expect(recordRow('lowestWeek')?.getAttribute('data-you')).toBe('true')
    expect(text(recordRow('lowestWeek'))).toContain('Ana (you)')
    expect(recordRow('highestWeek')?.getAttribute('data-you')).toBeNull()
  })

  it('says how many weeks or seasons could not be read', () => {
    render(<LeagueRecords leagueId="L" preload={{ supported: true, viewerSleeperUserId: null, h2h: { ...H2H, missing: ['2021', '2022 wk 4'] } }} />)
    expect(screen.getByText('From 6 games across 2 seasons. 2 weeks or seasons could not be read and are left out.')).toBeTruthy()
  })

  it('says so when the league has no saved games, on a platform with none or with an empty history', () => {
    const { unmount } = render(<LeagueRecords leagueId="L" preload={{ supported: false, platform: 'espn' }} />)
    expect(screen.getByText('No head-to-head games are saved for this league yet.')).toBeTruthy()
    expect(document.querySelector('[data-record]')).toBeNull()
    unmount()
    render(<LeagueRecords leagueId="L" preload={{ supported: true, viewerSleeperUserId: null, h2h: { ...H2H, totalGames: 0 } }} />)
    expect(screen.getByText('No head-to-head games are saved for this league yet.')).toBeTruthy()
  })

  it('reads in Spanish', () => {
    h.language = 'es'
    render(<LeagueRecords leagueId="L" preload={asAna} />)
    expect(text(recordRow('biggestBlowout'))).toBe('Mayor palizaCya Ana · 2024 Sem 3por 50.0')
    expect(text(recordRow('longestLossStreak'))).toBe('Racha de derrotas más largaBen2024 Sem 1 a 2025 Sem 2 · sigue viva4 seguidas')
    expect(text(recordRow('lowestWeek'))).toContain('Ana (tú)')
    expect(text(recordRow('mostSeasonPoints'))).toBe('Más puntos en una temporadaCy2024 · 3 semanas336.5')
    expect(text(recordRow('bestSeasonAvg'))).toBe('Mejor promedio de temporadaCy2024 · 3 semanas112.2')
    expect(screen.getByText('De 6 partidos en 2 temporadas.')).toBeTruthy()
  })
})

describe('Rivalries', () => {
  it('opens on the viewer against the opponent they have played most, closest record first', () => {
    render(<LeagueRivalries leagueId="L" preload={asAna} />)
    const [a, b] = selects()
    expect(a.value).toBe('a')
    expect(b.value).toBe('c')
    expect(answer()).toBe('Ana and Cy are tied 1-1.')
    expect(Array.from(a.options).map((o) => o.textContent)).toEqual(['Ana (you)', 'Ben', 'Cy'])
    // The other side never offers the manager already picked.
    expect(Array.from(b.options).map((o) => o.textContent)).toEqual(['Ben', 'Cy'])
  })

  it('answers for the pair picked, with games, average margin and the closest game', () => {
    render(<LeagueRivalries leagueId="L" preload={asAna} />)
    fireEvent.change(selects()[1], { target: { value: 'b' } })
    expect(answer()).toBe('Ana leads Ben 2-0.')
    expect(text(document.querySelector('[data-rivalry="games"]'))).toBe('Games played2')
    expect(text(document.querySelector('[data-rivalry="margin"]'))).toBe('Average marginAna by 10.2')
    expect(text(document.querySelector('[data-rivalry="closest"]'))).toBe('Closest game2025 Wk 1 · Ana by 0.4')
  })

  it('swaps the two when the first picker takes the manager on the other side', () => {
    render(<LeagueRivalries leagueId="L" preload={asAna} />)
    fireEvent.change(selects()[1], { target: { value: 'b' } })
    fireEvent.change(selects()[0], { target: { value: 'b' } })
    expect(selects().map((s) => s.value)).toEqual(['b', 'a'])
    expect(answer()).toBe('Ben trails Ana 0-2.')
    // The margin and the closest game name whoever was ahead, whichever side they are on.
    expect(text(document.querySelector('[data-rivalry="margin"]'))).toBe('Average marginAna by 10.2')
    expect(text(document.querySelector('[data-rivalry="closest"]'))).toBe('Closest game2025 Wk 1 · Ana by 0.4')
  })

  it('opens on the first manager by name when it does not know the viewer', () => {
    render(<LeagueRivalries leagueId="L" preload={asNobody} />)
    expect(selects().map((s) => s.value)).toEqual(['a', 'c'])
    expect(Array.from(selects()[0].options).map((o) => o.textContent)).toEqual(['Ana', 'Ben', 'Cy'])
  })

  it('says two managers have not met, with no record, rows or share button', () => {
    const lonely = { ...H2H, managers: [...H2H.managers, mgr('d', 'Dee', [])] }
    render(<LeagueRivalries leagueId="L" preload={{ supported: true, viewerSleeperUserId: null, h2h: lonely }} />)
    fireEvent.change(selects()[1], { target: { value: 'd' } })
    expect(answer()).toBe('Ana and Dee have not played each other in a saved game.')
    expect(document.querySelector('[data-rivalry]')).toBeNull()
    expect(screen.queryByTestId('hub-rivalry-share')).toBeNull()
  })

  it('shares the pair on screen as an image and says it was saved', async () => {
    render(<LeagueRivalries leagueId="L 1" preload={asAna} />)
    fireEvent.change(selects()[1], { target: { value: 'b' } })
    fireEvent.click(screen.getByTestId('hub-rivalry-share'))
    expect(h.share).toHaveBeenCalledWith('/api/share/rivalry-card?leagueId=L%201&a=a&b=b', 'rivalry-ana-vs-ben.png', 'Ana vs Ben, all-time')
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Image saved.'))
    // A new pair clears the old pair's "saved".
    fireEvent.change(selects()[1], { target: { value: 'c' } })
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('says so when the image could not be made', async () => {
    h.share.mockResolvedValueOnce('failed' as never)
    render(<LeagueRivalries leagueId="L" preload={asAna} />)
    fireEvent.click(screen.getByTestId('hub-rivalry-share'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('The image could not be made. Try again.'))
  })

  it('reads in Spanish', () => {
    h.language = 'es'
    render(<LeagueRivalries leagueId="L" preload={asAna} />)
    expect(answer()).toBe('Ana y Cy están empatados 1-1.')
    fireEvent.change(selects()[1], { target: { value: 'b' } })
    expect(answer()).toBe('Ana supera a Ben 2-0.')
    expect(text(document.querySelector('[data-rivalry="closest"]'))).toBe('Partido más cerrado2025 Sem 1 · Ana por 0.4')
    expect(screen.getByTestId('hub-rivalry-share').textContent).toBe('Compartir como imagen')
  })
})

describe('loading', () => {
  const ok = (body: unknown) => ({ ok: true, json: async () => body }) as Response
  const openFold = async (testId: string) => {
    const fold = screen.getByTestId(testId).closest('details') as HTMLDetailsElement
    await act(async () => {
      fold.open = true
      fold.dispatchEvent(new Event('toggle'))
    })
  }
  const Both = () => (
    <>
      <details><summary>League Records</summary><LeagueRecords leagueId="L" /></details>
      <details><summary>Rivalries</summary><LeagueRivalries leagueId="L" /></details>
    </>
  )

  it('asks for nothing while both cards are closed', async () => {
    const fetchMock = vi.fn(async () => ok(asAna))
    vi.stubGlobal('fetch', fetchMock)
    render(<Both />)
    await act(async () => {})
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('loads when a card is opened, and the second card reuses that one request', async () => {
    const fetchMock = vi.fn(async () => ok(asAna))
    vi.stubGlobal('fetch', fetchMock)
    render(<Both />)
    await openFold('hub-league-records')
    await waitFor(() => expect(recordRow('highestWeek')).toBeTruthy())
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect((fetchMock.mock.calls[0] as unknown[])[0]).toBe('/api/league/h2h?leagueId=L')
    await openFold('hub-rivalries')
    await waitFor(() => expect(answer()).toBe('Ana and Cy are tied 1-1.'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('loads at once when it is not inside a closed card', async () => {
    const fetchMock = vi.fn(async () => ok(asAna))
    vi.stubGlobal('fetch', fetchMock)
    render(<LeagueRecords leagueId="L" />)
    expect(screen.getByLabelText('Loading')).toBeTruthy()
    await waitFor(() => expect(recordRow('highestWeek')).toBeTruthy())
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('says it could not load, and Try again asks afresh', async () => {
    const fetchMock = vi.fn<() => Promise<Response>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(ok(asAna))
    vi.stubGlobal('fetch', fetchMock)
    render(<LeagueRecords leagueId="L" />)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('This could not be loaded just now.'))
    expect(document.querySelector('[data-record]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(recordRow('highestWeek')).toBeTruthy())
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('treats "the sync is unavailable" and a refusal as failures, never as an empty league', async () => {
    const fetchMock = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(ok({ supported: true, h2h: null, error: 'Head-to-head sync temporarily unavailable' }))
      .mockResolvedValueOnce(ok({ error: 'Unauthorized' }))
    vi.stubGlobal('fetch', fetchMock)
    render(<LeagueRecords leagueId="L" />)
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
    expect(screen.queryByText('No head-to-head games are saved for this league yet.')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
    expect(screen.queryByText('No head-to-head games are saved for this league yet.')).toBeNull()
  })

  it('shows the empty state for a platform with no saved games', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ok({ supported: false, platform: 'espn' })))
    render(<LeagueRivalries leagueId="L" />)
    await waitFor(() => expect(screen.getByText('No head-to-head games are saved for this league yet.')).toBeTruthy())
    expect(screen.queryByRole('combobox')).toBeNull()
  })
})

describe('in the Record Book', () => {
  function data(standings: HubViewData['standings'] = []): HubViewData {
    const p = { league: { teamCount: 12 }, settings: { draftType: 'snake', rounds: 15 }, settingsSnapshot: {} }
    return {
      leagueId: 'L', kind: 'dynasty', leagueName: 'Kingdom North', leagueAvatarUrl: null, sport: 'NFL', season: 2026, teamCount: 12, leagueArt: null,
      canEdit: false, isHeadCommissioner: false, importedFrom: null, myTeam: { name: 'Ghost Protocol', avatarUrl: null },
      notifications: { groups: buildNotificationGroups('dynasty', false), on: {}, leagueEnabled: true },
      general: buildGeneralGroups(p, 'dynasty'), waivers: buildWaiverGroups(p, 'dynasty'), typeRules: buildTypeRuleGroups(p, 'dynasty'),
      commissionerNote: null, roster: [], scoring: null, draft: buildDraftGroups(p), draftOrder: [], members: [],
      coOwners: null, invite: { link: null, filled: 12, capacity: 12 }, draftHistory: null, seasons: [], standings, highScores: [],
      playerHighScores: null, correctionWeeks: null,
    } as HubViewData
  }
  const cb = { onToggleSetting: vi.fn(), onSaveTeamName: vi.fn(async () => null), onSaveNote: vi.fn(async () => null), onToggleNotification: vi.fn(), onToggleLeagueNotifications: vi.fn(), onToggleCoCommissioner: vi.fn(), onInviteCoOwner: vi.fn(async () => null), onOpenEditor: vi.fn(), onCopy: vi.fn() } as unknown as HubCallbacks

  it('adds League Records and Rivalries as two closed rows, after the high scores', () => {
    render(
      <LeagueSettingsHubView
        data={data()}
        cb={cb}
        initialTab="record"
        slots={{ leagueRecords: <LeagueRecords leagueId="L" preload={asAna} />, rivalries: <LeagueRivalries leagueId="L" preload={asAna} /> }}
      />,
    )
    const records = screen.getByTestId('league-settings-fold-league-records') as HTMLDetailsElement
    const rivalries = screen.getByTestId('league-settings-fold-rivalries') as HTMLDetailsElement
    expect(records.open).toBe(false)
    expect(rivalries.open).toBe(false)
    expect(within(records).getByRole('heading', { name: 'League Records' })).toBeTruthy()
    expect(within(rivalries).getByRole('heading', { name: 'Rivalries' })).toBeTruthy()
    const order = Array.from(document.querySelectorAll('details.af-lsh-fold')).map((d) => d.getAttribute('data-testid'))
    expect(order.indexOf('league-settings-fold-league-records')).toBe(order.indexOf('league-settings-fold-highs') + 1)
    expect(order.indexOf('league-settings-fold-rivalries')).toBe(order.indexOf('league-settings-fold-league-records') + 1)
  })

  it('draws neither when the league was not given them', () => {
    render(<LeagueSettingsHubView data={data()} cb={cb} initialTab="record" />)
    expect(screen.queryByTestId('league-settings-fold-league-records')).toBeNull()
    expect(screen.queryByTestId('league-settings-fold-rivalries')).toBeNull()
    expect(screen.getByTestId('league-settings-fold-highs')).toBeTruthy()
  })

  it('puts a champion’s titles under their record in All-Time Standings, and nothing for a manager with none', () => {
    const row = (rank: number, name: string, titles: number) => ({ rank, name, avatar: null, record: '40-30', winPct: '.571', pointsFor: '9,000', seasons: 5, titles })
    render(<LeagueSettingsHubView data={data([row(1, 'Ana', 2), row(2, 'Ben', 1), row(3, 'Cy', 0)])} cb={cb} initialTab="record" />)
    const inline = Array.from(document.querySelectorAll('.af-lsh-titles-inline')).map((e) => e.textContent)
    expect(inline).toEqual(['2 titles', '1 title'])
  })
})
