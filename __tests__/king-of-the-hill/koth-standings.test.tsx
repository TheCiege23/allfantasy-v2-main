/**
 * The King in the standings.
 *
 *   - The lookup: this season's King, this season's champion, a finished season's champion, and never one
 *     season's King in another season's table.
 *   - GET /api/leagues/[leagueId]/scoring/standings: says who the King is by the row's own id, only for a
 *     King of the Hill league, and still answers when the crown cannot be read.
 *   - Both screens that show standings mark that team and no other: the League tab and
 *     /league/[leagueId]/standings, the page playoff notifications open.
 *
 * The lookup is also checked after every simulated week in koth-full-season.test.ts, and against
 * PostgreSQL in koth-season-db.test.ts.
 */
import React from 'react'
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserLeague } from '@/app/dashboard/types'

const db = vi.hoisted(() => ({ league: {} as Record<string, unknown>, season: { id: 'S26' } as { id: string } | null, metadata: null as unknown, phase: vi.fn() }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'me' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueAccess: vi.fn(async () => ({ isMember: true })) }))
vi.mock('@/lib/league/viewerTeams', () => ({ requestedRosterIdFrom: () => null, resolveViewingRoster: vi.fn(async () => ({ rosterId: 'g-A' })) }))
vi.mock('@/lib/scoring-engine/resolveTeamLabels', () => ({ buildRosterLabelMap: vi.fn(async () => new Map([['g-A', 'Aces'], ['g-B', 'Bears']])) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findFirst: vi.fn(async () => db.league) },
    redraftSeason: { findFirst: vi.fn(async () => db.season) },
    redraftRoster: { findMany: vi.fn(async () => [
      { id: 'rA', ownerId: 'me', ownerName: 'me', teamName: 'A', wins: 1, losses: 1, ties: 0, pointsFor: 200, pointsAgainst: 210, streak: 'L1', playoffSeed: 1 },
      { id: 'rB', ownerId: 'u2', ownerName: 'u2', teamName: 'B', wins: 1, losses: 1, ties: 0, pointsFor: 210, pointsAgainst: 200, streak: 'W1', playoffSeed: 2 },
    ]) },
    redraftMatchup: { findMany: vi.fn(async () => [{ week: 1, homeRosterId: 'rA', awayRosterId: 'rB', homeScore: 100, awayScore: 90 }]) },
    roster: { findMany: vi.fn(async () => [{ id: 'g-A', platformUserId: 'me', redraftRosterId: 'rA' }, { id: 'g-B', platformUserId: 'u2', redraftRosterId: 'rB' }]) },
    leagueTeam: { findMany: vi.fn(async () => []) },
    fantasyStanding: { findMany: vi.fn(async () => []) },
    teamWeekResult: { findMany: vi.fn(async () => []) },
    specialtyPhaseState: { findUnique: db.phase },
  },
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/league/L/standings', useSearchParams: () => new URLSearchParams() }))
vi.mock('@/hooks/useLeagueRealtimeRefresh', () => ({ useLeagueRealtimeRefresh: () => undefined }))
vi.mock('@/hooks/useVisibleRefresh', () => ({ useVisibleRefresh: () => undefined }))

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/leagues/[leagueId]/scoring/standings/route'
import { NativeStandingsScreen } from '@/components/league/native/screens/NativeStandingsScreen'
import StandingsPage from '@/components/standings/StandingsPage'
import { emptyKothState, withKothState, type KothSeasonState } from '@/lib/king-of-the-hill/state'
import { kingAmongRows } from '@/lib/king-of-the-hill/standingsKing'

const rows = [{ rosterId: 'g-A', seasonRosterId: 'rA' }, { rosterId: 'g-B', seasonRosterId: 'rB' }]
const nextRows = [{ rosterId: 'g-A', seasonRosterId: 'rA27' }, { rosterId: 'g-B', seasonRosterId: 'rB27' }]
const state = (over: Partial<KothSeasonState> = {}): KothSeasonState => ({ ...emptyKothState('S26', 2026), king: 'rB', kingSince: 3, lastDecidedWeek: 4, ...over })
const champion = { rosterId: 'rA', teamName: 'Aces', crownedAt: '2027-01-05T00:00:00.000Z' }
const ended = state({ king: 'rA', kingSince: 9, champion })

beforeEach(() => {
  db.league = { id: 'L', season: 2026, settings: {}, platform: 'allfantasy', bestBallMode: false, bbMatchupFormat: null, leagueType: 'redraft', leagueVariant: 'king_of_the_hill' }
  db.season = { id: 'S26' }
  db.metadata = withKothState(null, state())
  db.phase.mockReset().mockImplementation(async () => ({ metadata: db.metadata }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('which row is the King', () => {
  it('the team wearing the crown, by the row’s own id, and since when', () => {
    expect(kingAmongRows(withKothState(null, state()), 2026, rows)).toEqual({ rosterId: 'g-B', sinceWeek: 3, champion: false })
  })

  it('nobody before the first crown, or with no record', () => {
    expect(kingAmongRows(withKothState(null, emptyKothState('S26', 2026)), 2026, rows)).toBeNull()
    expect(kingAmongRows(null, 2026, rows)).toBeNull()
    expect(kingAmongRows({ kingOfTheHill: 'broken' }, 2026, rows)).toBeNull()
  })

  it('the champion once the season is won: King of the season, not since a week', () => {
    expect(kingAmongRows(withKothState(null, ended), 2026, rows)).toEqual({ rosterId: 'g-A', sinceWeek: null, champion: true })
  })

  it('a renewed league: last season keeps its King, and the new one has none until its first week', () => {
    // Renewed, nothing played yet: the league still holds last season's record.
    expect(kingAmongRows(withKothState(null, ended), 2027, nextRows)).toBeNull()
    // Week 1 of the new season replaced it. Last season's table still shows its champion, and only there.
    const metadata = withKothState(withKothState(null, ended), { ...emptyKothState('S27', 2027), king: 'rB27', kingSince: 1, lastDecidedWeek: 1 })
    expect(kingAmongRows(metadata, 2026, rows)).toEqual({ rosterId: 'g-A', sinceWeek: null, champion: true })
    expect(kingAmongRows(metadata, 2027, nextRows)).toEqual({ rosterId: 'g-B', sinceWeek: 1, champion: false })
    expect(kingAmongRows(metadata, 2025, [{ rosterId: 'g-A', seasonRosterId: 'rA25' }])).toBeNull()
  })
})

describe('GET /api/leagues/[leagueId]/scoring/standings', () => {
  const call = async () => {
    const res = await GET(new NextRequest('http://localhost/api/leagues/L/scoring/standings?season=2026'), { params: Promise.resolve({ leagueId: 'L' }) })
    expect(res.status).toBe(200)
    return res.json()
  }

  it('names the King by an id that is a row in the table', async () => {
    const body = await call()
    expect(body.king).toEqual({ rosterId: 'g-B', sinceWeek: 3, champion: false })
    expect(body.standings.map((r: { rosterId: string }) => r.rosterId)).toContain(body.king.rosterId)
  })

  it('says nothing about a King in any other league, and does not look for one', async () => {
    db.league = { ...db.league, leagueVariant: null }
    expect(await call()).not.toHaveProperty('king')
    expect(db.phase).not.toHaveBeenCalled()
  })

  it('still shows the standings when the crown cannot be read', async () => {
    db.phase.mockRejectedValue(new Error('no connection'))
    const body = await call()
    expect(body.standings).toHaveLength(2)
    expect(body).not.toHaveProperty('king')
  })
})

describe('on screen', () => {
  const row = (id: string, teamName: string, rank: number) => ({ rosterId: `g-${id}`, seasonRosterId: `r${id}`, teamName, wins: 3 - rank, losses: rank, ties: 0, pointsFor: 200, pointsAgainst: 190, rank, streak: 'W1', allPlay: '2-1' })
  const standings = (over: Record<string, unknown> = {}) => ({
    season: 2026, scoredWeeks: 4, viewerRosterId: 'g-A', standings: [row('A', 'Aces', 1), row('B', 'Bears', 2)],
    king: { rosterId: 'g-B', sinceWeek: 3, champion: false }, ...over,
  })
  const serve = (body: unknown) => vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const known = String(url).includes('/scoring/standings')
    return new Response(JSON.stringify(known ? body : { error: 'nope' }), { status: known ? 200 : 404 })
  }))
  const league = (over: Record<string, unknown> = {}) => ({ id: 'L', name: 'Crown race', sport: 'NFL', season: 2026, currentWeek: 5, teamCount: 2, platform: 'allfantasy', format: 'redraft', leagueType: 'redraft', leagueVariant: 'king_of_the_hill', settings: {}, ...over }) as unknown as UserLeague
  const openTab = (over: Record<string, unknown> = {}) => render(<NativeStandingsScreen league={league(over)} isCommissioner={false} onSelectTab={() => {}} />)

  // Soccer's "Table" tab and every other sport's "Standings" tab open this same screen (nativeScreenFor).
  it.each(['NFL', 'NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER'])('the League tab marks the King, and only the King (%s)', async (sport) => {
    for (const leagueType of ['redraft', 'keeper']) {
      serve(standings())
      openTab({ sport, leagueType })
      const chip = await screen.findByTestId('native-standings-king-g-B')
      expect(chip).toHaveTextContent('King')
      expect(chip).toHaveAttribute('title', 'King of the Hill since week 3')
      expect(chip.closest('tr')).toHaveTextContent('Bears')
      expect(document.querySelectorAll('.nls-king')).toHaveLength(1)
      cleanup()
    }
  })

  it('a league split into divisions marks the King in the division table too', async () => {
    serve(standings({ divisions: [{ key: 'e', name: 'East', rosterIds: ['g-A'] }, { key: 'w', name: 'West', rosterIds: ['g-B'] }] }))
    openTab()
    expect(within(await screen.findByTestId('native-standings-division-w')).getByTestId('native-standings-king-g-B')).toBeTruthy()
    expect(within(screen.getByTestId('native-standings-division-e')).queryByText('King')).toBeNull()
  })

  it('a finished season calls its champion King of that season', async () => {
    serve(standings({ king: { rosterId: 'g-A', sinceWeek: null, champion: true } }))
    openTab()
    expect(await screen.findByTestId('native-standings-king-g-A')).toHaveAttribute('title', 'King of the Hill for 2026')
  })

  it('no King yet: the same table with no mark', async () => {
    serve(standings({ king: undefined }))
    openTab()
    await screen.findByText('Bears')
    expect(document.querySelector('.nls-king')).toBeNull()
  })

  it('the standings page playoff notifications open marks the King too', async () => {
    serve(standings())
    render(<StandingsPage leagueId="L" initialSeason={2026} />)
    expect(await screen.findByTestId('standings-king-g-B')).toHaveTextContent('King since week 3')
    expect(screen.queryByTestId('standings-king-g-A')).toBeNull()
    cleanup()
    serve(standings({ king: { rosterId: 'g-A', sinceWeek: null, champion: true } }))
    render(<StandingsPage leagueId="L" initialSeason={2026} />)
    expect(await screen.findByTestId('standings-king-g-A')).toHaveTextContent('King of the Hill')
    cleanup()
    serve(standings({ king: undefined }))
    render(<StandingsPage leagueId="L" initialSeason={2026} />)
    await screen.findByText('Bears')
    expect(screen.queryByText(/King/)).toBeNull()
  })
})
