// @vitest-environment jsdom
/**
 * Best ball audit item B (2026-12-04): a season-total best ball league ("most points wins", or a tournament)
 * ranks on points, so the weekly pairing the schedule still carries decides nothing. The Matchup tab showed
 * "you vs them" with a win probability and the week-end push said "you won". Both now say your points and
 * your place. A head-to-head best ball league and a redraft league that merely seeds on points are unchanged.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import type { UserLeague } from '@/app/dashboard/types'

vi.mock('@/hooks/useLeagueRealtimeRefresh', () => ({ useLeagueRealtimeRefresh: () => undefined }))

import {
  isSeasonTotalBestBall,
  ordinal,
  rankByPoints,
  seasonTotalResultMessages,
  weekScoresFromGames,
} from '@/lib/bestball/seasonTotalWeek'
import { notifyNativeWeekResults } from '@/lib/redraft/nativeResultNotify'
import { NativeMatchupScreen } from '@/components/league/native/screens/NativeMatchupScreen'

const BB = { platform: 'manual', sport: 'NFL', leagueType: 'best_ball', leagueVariant: null, bestBallMode: true, guillotineMode: false }
const SEASON_TOTAL = { ...BB, settings: { best_ball_settings: { contestStructure: 'season_long', matchupFormat: 'cumulative' } } }
const TOURNAMENT = { ...BB, settings: { best_ball_settings: { contestStructure: 'tournament', matchupFormat: 'cumulative' } } }
const H2H = { ...BB, settings: { best_ball_settings: { contestStructure: 'season_long', matchupFormat: 'h2h' } } }
// A redraft league that seeds its playoffs on points: its games still make a record, so it keeps "you won".
const REDRAFT_POINTS_SEEDING = { ...BB, leagueType: 'redraft', bestBallMode: false, settings: { playoff_structure: { seeding_rules: 'points_only' } } }
const GUILLY_BB = { ...BB, leagueType: 'guillotine', bestBallMode: false, guillotineMode: true, settings: { best_ball: true } }

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('isSeasonTotalBestBall', () => {
  it.each([
    ['best ball, most points wins', SEASON_TOTAL, true],
    ['best ball tournament', TOURNAMENT, true],
    ['best ball head-to-head', H2H, false],
    ['redraft seeded on points', REDRAFT_POINTS_SEEDING, false],
    ['Guilly + Best Ball (its own chop screens)', GUILLY_BB, false],
  ])('%s → %s', (_l, league, expected) => {
    expect(isSeasonTotalBestBall(league)).toBe(expected)
  })
  it('a column-only league (no best_ball_settings) reads bbMatchupFormat', () => {
    expect(isSeasonTotalBestBall({ ...BB, settings: {}, bbMatchupFormat: 'cumulative' })).toBe(true)
    expect(isSeasonTotalBestBall({ ...BB, settings: {}, bbMatchupFormat: 'h2h' })).toBe(false)
  })
})

describe('ranking a week', () => {
  it('ordinal', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal)).toEqual(
      ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th'],
    )
  })
  it('one score per team from the games, byes included', () => {
    const scores = weekScoresFromGames([
      { home: { rosterId: 'a', totalPoints: 120 }, away: { rosterId: 'b', totalPoints: 140 } },
      { home: { rosterId: 'c', totalPoints: 90 }, away: null },
    ])
    expect(scores).toEqual([{ rosterId: 'a', points: 120 }, { rosterId: 'b', points: 140 }, { rosterId: 'c', points: 90 }])
  })
  it('ties share a place; a team with no score has no place', () => {
    const scores = [
      { rosterId: 'a', points: 150 }, { rosterId: 'b', points: 140 }, { rosterId: 'c', points: 140 },
      { rosterId: 'd', points: 100 }, { rosterId: 'e', points: null },
    ]
    expect(rankByPoints(scores, 'b')).toEqual({ rank: 2, of: 4, points: 140 })
    expect(rankByPoints(scores, 'c')).toEqual({ rank: 2, of: 4, points: 140 })
    expect(rankByPoints(scores, 'd')).toEqual({ rank: 4, of: 4, points: 100 })
    expect(rankByPoints(scores, 'e')).toBeNull()
  })
})

describe('seasonTotalResultMessages', () => {
  const teams = [
    { ownerId: 'u-amy', rosterId: 'a', score: 150 },
    { ownerId: 'u-ben', rosterId: 'b', score: 120.45 },
    { ownerId: 'open-slot-1', rosterId: 'c', score: 130 },
  ]
  const people = new Set(['u-amy', 'u-ben'])
  it('says points and place, never won or lost, to people only', () => {
    const m = seasonTotalResultMessages({ teams, people, leagueName: 'Points League', week: 4 })
    expect(m).toEqual([
      { userId: 'u-amy', title: 'Week 4 final — top score', body: 'Points League: you scored 150.0, the most in the league this week.' },
      { userId: 'u-ben', title: 'Week 4 final — 3rd of 3', body: 'Points League: you scored 120.5, 3rd of 3 teams this week.' },
    ])
    expect(m.map((x) => x.title + x.body).join(' ')).not.toMatch(/won|lost|beat|fell/i)
  })
  it('a shared top score says so', () => {
    const m = seasonTotalResultMessages({ teams: [teams[0], { ...teams[1], score: 150 }], people, leagueName: 'L', week: 1 })
    expect(m.map((x) => x.title)).toEqual(['Week 1 final — tied for top score', 'Week 1 final — tied for top score'])
  })
})

describe('notifyNativeWeekResults — a season-total league', () => {
  const h = { season: vi.fn(), matchups: vi.fn(), users: vi.fn(), existing: vi.fn(), dispatch: vi.fn() }
  const prisma = {
    redraftSeason: { findUnique: h.season },
    redraftMatchup: { findMany: h.matchups },
    appUser: { findMany: h.users },
    platformNotification: { findMany: h.existing },
  } as never
  const row = (homeId: string, home: string, hs: number, awayId: string | null, away: string | null, as: number) => ({
    homeRosterId: homeId, awayRosterId: awayId, homeScore: hs, awayScore: as,
    homeRoster: { ownerId: home, teamName: `${home} team`, ownerName: home },
    awayRoster: away ? { ownerId: away, teamName: `${away} team`, ownerName: away } : null,
  })
  const run = () => notifyNativeWeekResults({ prisma, seasonId: 'S1', week: 4, env: {} as NodeJS.ProcessEnv, dispatch: h.dispatch })

  beforeEach(() => {
    for (const f of Object.values(h)) f.mockReset()
    h.matchups.mockResolvedValue([row('ra', 'u-amy', 120, 'rb', 'u-ben', 140), row('rc', 'u-cat', 150, null, null, 0)])
    h.users.mockResolvedValue([{ id: 'u-amy' }, { id: 'u-ben' }, { id: 'u-cat' }])
    h.existing.mockResolvedValue([])
    h.dispatch.mockResolvedValue(undefined)
  })

  it('pushes points and place to every team, the bye team too — no "you won"', async () => {
    h.season.mockResolvedValue({ leagueId: 'L1', league: { name: 'Points League', ...SEASON_TOTAL } })
    expect(await run()).toEqual({ targeted: 3, sent: 3, skipped: 0 })
    // Byes are read: the where clause does not require an opponent.
    expect(h.matchups.mock.calls[0][0].where).toEqual({ seasonId: 'S1', week: 4, status: 'final', isMedianMatchup: false })
    const sent = h.dispatch.mock.calls.map((c) => c[0])
    expect(sent.map((d) => [d.userIds[0], d.title])).toEqual([
      ['u-amy', 'Week 4 final — 3rd of 3'],
      ['u-ben', 'Week 4 final — 2nd of 3'],
      ['u-cat', 'Week 4 final — top score'],
    ])
    expect(sent[0]).toMatchObject({ actionLabel: 'See your week', dedupePrefix: 'native-result:S1:4', category: 'matchup_results' })
    expect(sent.map((d) => d.title + d.body).join(' ')).not.toMatch(/won|lost|beat|fell/i)
  })

  it('a head-to-head best ball league keeps "you won" / "you lost"', async () => {
    h.season.mockResolvedValue({ leagueId: 'L1', league: { name: 'H2H League', ...H2H } })
    h.matchups.mockResolvedValueOnce([row('ra', 'u-amy', 120, 'rb', 'u-ben', 140)]).mockResolvedValue([])
    expect(await run()).toMatchObject({ sent: 2 })
    expect(h.dispatch.mock.calls.map((c) => c[0].title)).toEqual(['Week 4 final — you lost', 'Week 4 final — you won'])
    expect(h.dispatch.mock.calls[0][0].actionLabel).toBe('See the game')
  })
})

describe('NativeMatchupScreen — a season-total league', () => {
  const slot = (name: string, pos: string, pts: number) => ({
    playerId: name, name, position: pos, team: 'BUF', opponent: null, headshotUrl: null, currentPoints: pts, projectedPoints: 10, hasRealProjection: false,
    injuryStatus: null, newsBlurb: null, weatherSummary: null, gameStatus: 'final', gameLabel: 'Final', aiInsight: null,
  })
  const side = (rosterId: string, teamName: string, total: number, starters: unknown[]) => ({
    projectedTotalIncludesFallback: false, rosterId, teamName, avatarUrl: null, record: { wins: 1, losses: 0, ties: 0 }, winPct: 1,
    totalPoints: total, projectedTotal: 0, starters, remainingStarters: 0,
  })
  const payload = {
    payload: {
      leagueId: 'lg1', season: 2026, week: 5, sport: 'NFL', matchupStatus: 'final', conceptOverlay: null,
      left: side('rA', 'Aces', 131.5, [slot('Josh Allen', 'QB', 31.5), slot('Bijan Robinson', 'RB', 20)]),
      right: side('rB', 'Bears', 140.2, [slot('Lamar Jackson', 'QB', 40.2)]),
      winProbabilityLeft: 0.42,
      insights: { matchupEdge: '', startSit: '', weather: '', injuryNews: '', swingPlayers: [], riskLevel: 'low', floorVsCeiling: '' },
      partialData: false, refreshIntervalMs: 0,
      native: { scoreUnit: 'points', playerPointsAvailable: true, gameLabel: null, bye: false, otherGames: [], gameNumber: 1, gameCount: 1 },
    },
  }
  const games = [
    { id: 'g1', kind: 'regular', label: null, status: 'final', mine: true, home: { rosterId: 'rA', teamName: 'Aces', totalPoints: 131.5 }, away: { rosterId: 'rB', teamName: 'Bears', totalPoints: 140.2 } },
    { id: 'g2', kind: 'regular', label: null, status: 'final', mine: false, home: { rosterId: 'rC', teamName: 'Colts', totalPoints: 150 }, away: { rosterId: 'rD', teamName: 'Dukes', totalPoints: 99 } },
  ]
  const standings = { standings: [
    { rosterId: 'rA', pointsFor: 700.5 }, { rosterId: 'rB', pointsFor: 650 }, { rosterId: 'rC', pointsFor: 720 }, { rosterId: 'rD', pointsFor: 500 },
  ] }
  const stub = () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url)
      const body = url.includes('/matchup-center') ? payload
        : url.includes('/scoring/matchups') ? { season: 2026, week: 5, matchups: [], games }
          : url.includes('/scoring/standings') ? standings
            : null
      return new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 404 })
    }))
    return calls
  }
  const league = (l: object) => ({ id: 'lg1', name: 'Points League', season: 2026, teamCount: 4, format: 'redraft', lifecycleState: 'in_season', ...l }) as unknown as UserLeague

  it('shows your points and your place this week and this season — no opponent, no win probability', async () => {
    const calls = stub()
    render(<NativeMatchupScreen league={league(SEASON_TOTAL)} onSelectTab={() => {}} />)
    const card = await screen.findByTestId('season-total-week')
    expect(card.textContent).toContain('131.5')
    await waitFor(() => expect(screen.getByTestId('season-total-week-rank').textContent).toBe('3rd of 4'))
    await waitFor(() => expect(screen.getByTestId('season-total-season-rank').textContent).toBe('2nd of 4'))
    expect(calls.some((u) => u.includes('/scoring/standings'))).toBe(true)
    const page = document.body.textContent ?? ''
    expect(page).not.toMatch(/win prob/i)
    expect(screen.queryByLabelText('Score')).toBeNull()
    expect(page).not.toContain('Lamar Jackson')
    // Your starters, one side only.
    expect(screen.getByTestId('season-total-starters').querySelectorAll('li')).toHaveLength(2)
    // The league's week, ranked, with your row marked.
    const rows = [...screen.getByTestId('season-total-week-table').querySelectorAll('tbody tr')]
    expect(rows.map((r) => r.textContent)).toEqual(['1Colts150.0', '2Bears140.2', '3Aces131.5', '4Dukes99.0'])
    expect(rows[2].getAttribute('data-viewer')).toBe('true')
    expect(screen.getByRole('button', { name: 'See my team' })).toBeTruthy()
  })

  it('a head-to-head best ball league keeps the score card and asks for no standings', async () => {
    const calls = stub()
    render(<NativeMatchupScreen league={league(H2H)} onSelectTab={() => {}} />)
    await screen.findByLabelText('Score')
    expect(screen.queryByTestId('season-total-week')).toBeNull()
    expect(screen.queryByTestId('season-total-week-table')).toBeNull()
    expect(document.body.textContent).toContain('Lamar Jackson')
    expect(calls.some((u) => u.includes('/scoring/standings'))).toBe(false)
    // A best ball lineup still sets itself.
    expect(screen.getByRole('button', { name: 'See my team' })).toBeTruthy()
  })
})
