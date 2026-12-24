/**
 * The Guilly tab for an imported league: the view built from the provider's scores
 * (lib/guillotine/importedGuillyView.ts), its member-gated route
 * (app/api/leagues/[leagueId]/guillotine/imported), and the tab (app/league/[leagueId]/tabs/ImportedGuillyTab.tsx).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

const h = vi.hoisted(() => ({
  session: { user: { id: 'u1' } } as { user: { id: string } } | null,
  member: true,
  league: {} as Record<string, unknown> | null,
  rows: [] as Array<{ week: number; rosterId: string; pointsFor: number; matchupId: number | null }>,
}))

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => h.session) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: vi.fn(async () => h.member) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn(async () => h.league) },
    weeklyMatchup: { findMany: vi.fn(async () => h.rows) },
    leagueTeam: {
      findFirst: vi.fn(async (q: { where: { claimedByUserId: string } }) => (q.where.claimedByUserId === 'u1' ? { externalId: 1 } : null)),
      findMany: vi.fn(async () => [
        { externalId: '1', teamName: 'Axes', platformUserId: 'u1' },
        { externalId: '2', teamName: 'Blades', platformUserId: 'u2' },
        { externalId: '3', teamName: 'Cleavers', platformUserId: 'u3' },
        { externalId: '4', teamName: 'Daggers', platformUserId: 'u4' },
      ]),
    },
    roster: {
      findMany: vi.fn(async () => [
        { platformUserId: 'u1', playerData: { players: ['a'] } },
        { platformUserId: 'u2', playerData: { players: ['b'] } },
        { platformUserId: 'u3', playerData: { players: [] } },
        { platformUserId: 'u4', playerData: { players: [] } },
      ]),
    },
  },
}))

import { buildImportedGuillyView, guillyTabKind, importedGuillyTiers } from '@/lib/guillotine/importedGuillyView'
import { importedGuillyWeek } from '@/lib/guillotine/importedGuillyHealth'
import { GET } from '@/app/api/leagues/[leagueId]/guillotine/imported/route'
import { ImportedGuillyTab } from '@/app/league/[leagueId]/tabs/ImportedGuillyTab'
import { NextRequest } from 'next/server'

const row = (week: number, rosterId: string, pointsFor: number) => ({ week, rosterId, pointsFor, matchupId: null })
const TEAMS = [{ rosterId: '1', name: 'Axes' }, { rosterId: '2', name: 'Blades' }, { rosterId: '3', name: 'Cleavers' }, { rosterId: '4', name: 'Daggers' }]
/** Daggers chopped after week 1, Cleavers after week 2; week 3 in play, Blades low. */
const ROWS = [
  row(1, '1', 110), row(1, '2', 100), row(1, '3', 90), row(1, '4', 80),
  row(2, '1', 105), row(2, '2', 95), row(2, '3', 70), row(2, '4', 0),
  row(3, '1', 50), row(3, '2', 40), row(3, '3', 0), row(3, '4', 0),
]

describe('the view (lib/guillotine/importedGuillyView.ts)', () => {
  it('this week’s scores among the teams alive, highest first, with the chop line marked; the chopped listed newest first', () => {
    const v = buildImportedGuillyView({ rows: ROWS, teams: TEAMS })
    expect(v.week).toBe(3)
    expect(v.standings).toEqual([
      { rosterId: '1', name: 'Axes', points: 50, onChopLine: false, tier: 'danger' },
      { rosterId: '2', name: 'Blades', points: 40, onChopLine: true, tier: 'chop_zone' },
    ])
    expect(v.chopped).toEqual([{ rosterId: '3', name: 'Cleavers', week: 2 }, { rosterId: '4', name: 'Daggers', week: 1 }])
    expect(v.teamsAlive).toBe(2)
  })

  it('a tie at the bottom puts both on the chop line', () => {
    const v = buildImportedGuillyView({ rows: [row(1, '1', 90), row(1, '2', 70), row(1, '3', 70), row(1, '4', 80)], teams: TEAMS })
    expect(v.standings.filter((s) => s.onChopLine).map((s) => s.name)).toEqual(['Blades', 'Cleavers'])
  })

  it('danger is within 10 points of the chop line, by the native default; further is safe', () => {
    const v = buildImportedGuillyView({ rows: [row(1, '1', 80.01), row(1, '2', 80), row(1, '3', 70), row(1, '4', 95)], teams: TEAMS })
    expect(Object.fromEntries(v.standings.map((s) => [s.name, s.tier]))).toEqual({ Daggers: 'safe', Axes: 'safe', Blades: 'danger', Cleavers: 'chop_zone' })
    // A league could carry its own margin.
    const wide = buildImportedGuillyView({ rows: [row(1, '1', 80.01), row(1, '2', 80), row(1, '3', 70), row(1, '4', 95)], teams: TEAMS, dangerMarginPoints: 25 })
    expect(wide.standings.find((s) => s.name === 'Daggers')!.tier).toBe('danger')
  })

  it('the dashboard tiers: this week’s for the teams alive, chopped for the teams out', () => {
    expect(importedGuillyTiers(buildImportedGuillyView({ rows: ROWS, teams: TEAMS }))).toEqual({ '1': 'danger', '2': 'chop_zone', '3': 'chopped', '4': 'chopped' })
    // Before any score, nobody alive has a tier — only the chopped are known, and here none are.
    expect(importedGuillyTiers(buildImportedGuillyView({ rows: [], teams: TEAMS }))).toEqual({})
  })

  it('a finished week is over: its chop is in, and the board waits for the next week', () => {
    const v = buildImportedGuillyView({ rows: ROWS.slice(0, 8), teams: TEAMS, currentWeek: 3 })
    expect(v).toMatchObject({ week: 3, teamsAlive: 2, scoredThisWeek: 0 })
    expect(v.chopped).toEqual([{ rosterId: '3', name: 'Cleavers', week: 2 }, { rosterId: '4', name: 'Daggers', week: 1 }])
    expect(v.standings.map((s) => [s.name, s.tier])).toEqual([['Axes', null], ['Blades', null]])
    // One team left: the season is won, and the board stays on the week that decided it.
    expect(buildImportedGuillyView({ rows: ROWS, teams: TEAMS, currentWeek: 4 })).toMatchObject({ week: 3, teamsAlive: 1, scoredThisWeek: 1 })
  })

  it('the week the league is in comes from the host’s week, one past the last score at most', () => {
    expect(importedGuillyWeek(ROWS, { settings: { current_week: 3 } })).toBe(3)
    expect(importedGuillyWeek(ROWS, { settings: { current_week: 4 } })).toBe(4)
    expect(importedGuillyWeek(ROWS, { settings: { current_week: 9 } })).toBe(4)
    // A host week behind the scores is stale, and a league with none stored keeps the last scored week.
    expect(importedGuillyWeek(ROWS, { settings: { current_week: 2 } })).toBe(3)
    expect(importedGuillyWeek(ROWS, { settings: null })).toBe(3)
    expect(importedGuillyWeek(ROWS, { settings: {}, status: 'complete' })).toBe(4)
    expect(importedGuillyWeek([], { settings: { current_week: 1 } })).toBeNull()
  })

  it('before any score there is no week and no chop line', () => {
    const v = buildImportedGuillyView({ rows: [], teams: TEAMS })
    expect(v).toMatchObject({ week: null, teamsAlive: 4, scoredThisWeek: 0, chopped: [] })
    expect(v.standings.some((s) => s.onChopLine)).toBe(false)
    expect(v.standings.every((s) => s.tier === null)).toBe(true)
  })
})

describe('which Guilly tab the league page shows (guillyTabKind)', () => {
  it('a native Guilly league gets the native tab; an imported one the imported tab; others none', () => {
    expect(guillyTabKind({ guillotineMode: true }, true)).toBe('native')
    expect(guillyTabKind({ leagueVariant: 'guillotine' }, true)).toBe('native')
    // Most imports carry only leagueType, which the native gate never read: they had no Guilly tab at all.
    expect(guillyTabKind({ leagueType: 'guillotine' }, false)).toBe('imported')
    expect(guillyTabKind({ leagueType: 'redraft', settings: { leagueTypeConfirmation: { type: 'guillotine' } } }, false)).toBe('imported')
    expect(guillyTabKind({ leagueType: 'redraft' }, false)).toBeNull()
    expect(guillyTabKind({ leagueType: 'redraft' }, true)).toBeNull()
  })

  it('an imported league still flagged guillotineMode never gets the native tab, which has no data for it', () => {
    expect(guillyTabKind({ guillotineMode: true, leagueType: 'redraft' }, false)).toBe('imported')
  })
})

describe('the route', () => {
  const get = () => GET(new NextRequest('https://allfantasy.test/api/leagues/L/guillotine/imported'), { params: Promise.resolve({ leagueId: 'L' }) })
  beforeEach(() => {
    h.session = { user: { id: 'u1' } }
    h.member = true
    h.rows = ROWS
    h.league = {
      id: 'L', platform: 'sleeper', platformLeagueId: 'SL9', season: 2026, leagueType: 'guillotine', guillotineMode: null,
      settings: { leagueTypeConfirmation: { type: 'guillotine' } }, status: 'in_season', lifecycleState: 'in_season', lastSyncedAt: new Date(),
    }
  })

  it('a member gets the provider’s standings, its name, and the check’s verdict', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ platform: 'sleeper', view: { week: 3, teamsAlive: 2 }, check: { status: 'ok', attention: 0, format: 'confirmed' } })
    // The viewer's claimed team, as the provider roster id the view is keyed by (the Matchup survival board).
    expect(body.myRosterId).toBe('1')
  })

  it('signed out 401, not a member 403', async () => {
    h.session = null
    expect((await get()).status).toBe(401)
    h.session = { user: { id: 'u1' } }
    h.member = false
    expect((await get()).status).toBe(403)
  })

  it('a native league, or an imported league that is not Guilly, gets 404', async () => {
    h.league = { ...h.league!, platform: 'allfantasy' }
    expect((await get()).status).toBe(404)
    h.league = { ...h.league!, platform: 'sleeper', leagueType: 'redraft', settings: {} }
    expect((await get()).status).toBe(404)
  })
})

describe('the tab', () => {
  const ready = (over: Record<string, unknown> = {}) => ({
    platform: 'sleeper',
    view: buildImportedGuillyView({ rows: ROWS, teams: TEAMS }),
    check: { status: 'ok', attention: 0, format: 'confirmed' },
    lastReadAt: null,
    ...over,
  })
  const mount = async (data: unknown, ok = true) => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok, json: async () => data })))
    render(<ImportedGuillyTab leagueId="L" />)
    if (ok) await screen.findByTestId('guilly-survival-board')
    else await screen.findByRole('alert')
  }

  it('labels the source, marks the chop zone, and lists who is out, on the one board', async () => {
    await mount(ready())
    expect(screen.getByText(/Scores from Sleeper, which runs the chop/)).toBeTruthy()
    expect(screen.getByTestId('guilly-survival-board').textContent).toContain('2 alive · 2 chopped')
    // Blades is on the line: the chop-zone marker is drawn above it. Axes is 10 clear: the Danger zone.
    expect(screen.getByTestId('gsb-chop-line').parentElement?.querySelector('strong')?.textContent).toBe('Blades')
    expect(screen.getByTestId('gsb-zone-danger').parentElement?.querySelector('strong')?.textContent).toBe('Axes')
    expect(screen.getByTestId('gsb-graveyard').textContent).toContain('Daggers')
    expect(screen.queryByTestId('imported-guilly-doubt')).toBeNull()
    // The second list this tab used to draw under the same scores is gone.
    expect(screen.queryByTestId('imported-guilly-standings')).toBeNull()
    vi.unstubAllGlobals()
  })

  it('when the check doubts the picture, it says so and links to the Sync screen', async () => {
    await mount(ready({ check: { status: 'attention', attention: 2, format: 'confirmed' } }))
    const doubt = screen.getByTestId('imported-guilly-doubt')
    expect(doubt.textContent).toContain('2 things need a look')
    expect(doubt.querySelector('a')?.getAttribute('href')).toBe('/core/sync?league=L')
    vi.unstubAllGlobals()
  })

  it('a guessed format asks for confirmation', async () => {
    await mount(ready({ check: { status: 'ok', attention: 0, format: 'detected' } }))
    expect(screen.getByTestId('imported-guilly-unconfirmed')).toBeTruthy()
    vi.unstubAllGlobals()
  })

  it('a failed load says why', async () => {
    await mount({ error: 'Not an imported Guilly league' }, false)
    expect(screen.getByRole('alert').textContent).toBe('Not an imported Guilly league')
    expect(screen.queryByTestId('guilly-survival-board')).toBeNull()
    vi.unstubAllGlobals()
  })
})
