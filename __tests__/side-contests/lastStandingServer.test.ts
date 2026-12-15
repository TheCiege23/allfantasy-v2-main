/**
 * Last team standing, server side: what the side contests view carries for it, that switching it on
 * alone is enough to read the season, and that a commissioner's save reaches the settings patch.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const m = vi.hoisted(() => ({
  session: vi.fn(),
  patch: vi.fn(),
  membership: vi.fn(),
  role: vi.fn(),
  prisma: {
    league: { findUnique: vi.fn() },
    redraftSeason: { findFirst: vi.fn() },
    redraftMatchup: { findMany: vi.fn() },
    redraftRoster: { findMany: vi.fn() },
  },
}))

vi.mock('server-only', () => ({}))
vi.mock('next-auth', () => ({ getServerSession: m.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/execute-league-settings-patch', () => ({ executeLeagueSettingsPatch: m.patch }))
vi.mock('@/lib/prisma', () => ({ prisma: m.prisma }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueMembership: m.membership }))
vi.mock('@/lib/league/permissions', () => ({ getLeagueRole: m.role }))

import { PUT } from '@/app/api/leagues/[leagueId]/side-contests/handler'
import { readSideContestsView } from '@/lib/side-contests/sideContestsService'
import { SIDE_CONTESTS_KEY } from '@/lib/side-contests/sideContests'

const ctx = { params: { leagueId: 'L' } }
const url = 'http://x/api/leagues/L/side-contests'
const WEEKLY = { high_score: { enabled: true, prizeCents: 2000 }, closest_loss: { enabled: true, prizeCents: 0 } }
const NONE = { high_score: { enabled: false, prizeCents: 0 }, closest_loss: { enabled: false, prizeCents: 0 } }
const settings = (o: Record<string, unknown>) => ({ [SIDE_CONTESTS_KEY]: o })
const final = (week: number, home: string, away: string, hs: number, as: number) => ({
  id: `${week}${home}`, week, type: 'regular', status: 'final', homeRosterId: home, awayRosterId: away, homeScore: hs, awayScore: as, isMedianMatchup: false,
})

beforeEach(() => {
  vi.clearAllMocks()
  m.session.mockResolvedValue({ user: { id: 'u1' } })
  m.patch.mockResolvedValue(new Response('{}', { status: 200 }))
  m.membership.mockResolvedValue({ ok: true, access: {} })
  m.role.mockResolvedValue('member')
  m.prisma.league.findUnique.mockResolvedValue({ platform: 'allfantasy', settings: settings({ ...NONE, last_standing: { enabled: true } }) })
  m.prisma.redraftSeason.findFirst.mockResolvedValue({ id: 'S', season: 2026 })
  // Week 1: Aces 140, Bea 99, Cats 120, Dogs 118 -> Bea out. Week 2 (Bea is out): Aces 90, Cats 100, Dogs 150 -> Aces out.
  m.prisma.redraftMatchup.findMany.mockResolvedValue([final(2, 'A', 'D', 90, 150), final(1, 'A', 'B', 140, 99), final(1, 'C', 'D', 120, 118), final(2, 'B', 'C', 101, 100)])
  m.prisma.redraftRoster.findMany.mockResolvedValue([
    { id: 'D', teamName: 'Dogs', ownerName: 'd' },
    { id: 'A', teamName: 'Aces', ownerName: 'a' },
    { id: 'B', teamName: ' ', ownerName: 'Bea' },
    { id: 'C', teamName: 'Cats', ownerName: 'c' },
  ])
})

describe('readSideContestsView: last team standing', () => {
  it('switched on alone, it reads the season and names who is in and who went out', async () => {
    const v = await readSideContestsView('L', 'u1')
    if (!v.ok) throw new Error('expected ok')
    expect(m.prisma.redraftMatchup.findMany).toHaveBeenCalledTimes(1)
    expect(v.lastStanding).toEqual({
      enabled: true,
      available: true,
      game: {
        alive: [{ rosterId: 'C', teamName: 'Cats' }, { rosterId: 'D', teamName: 'Dogs' }],
        out: [
          { week: 1, rosterId: 'B', teamName: 'Bea', points: 99 },
          { week: 2, rosterId: 'A', teamName: 'Aces', points: 90 },
        ],
        skipped: [],
      },
    })
    // No weekly contest is on, so there are no weekly winners and no prize money.
    expect(v.weeks).toEqual([])
    expect(v.totals).toEqual([])
  })

  it('who is still in is listed by team name, whatever order the rows came back in', async () => {
    m.prisma.redraftMatchup.findMany.mockResolvedValue([final(1, 'D', 'C', 118, 120), final(1, 'B', 'A', 150, 140)])
    const v = await readSideContestsView('L', 'u1')
    if (!v.ok) throw new Error('expected ok')
    // Dogs 118 is the lowest and goes out; the rest by name: Aces, Bea, Cats.
    expect(v.lastStanding.game!.alive.map((a) => a.teamName)).toEqual(['Aces', 'Bea', 'Cats'])
  })

  it('off: the view says so, and the weekly contests are exactly as before', async () => {
    m.prisma.league.findUnique.mockResolvedValue({ platform: 'allfantasy', settings: settings(WEEKLY) })
    const v = await readSideContestsView('L', 'u1')
    if (!v.ok) throw new Error('expected ok')
    expect(v.lastStanding).toEqual({ enabled: false, available: true, game: null })
    expect(v.weeks.map((w) => w.week)).toEqual([2, 1])
  })

  it('nothing on: no season is read at all', async () => {
    m.prisma.league.findUnique.mockResolvedValue({ platform: 'allfantasy', settings: settings(NONE) })
    const v = await readSideContestsView('L', 'u1')
    if (!v.ok) throw new Error('expected ok')
    expect(v.lastStanding).toEqual({ enabled: false, available: true, game: null })
    expect(m.prisma.redraftMatchup.findMany).not.toHaveBeenCalled()
  })

  it.each([
    ['guillotine', { leagueType: 'guillotine', leagueVariant: null }],
    ['survivor', { leagueType: 'redraft', leagueVariant: 'survivor' }],
  ])('🛑 a %s league has its own eliminations: the game is not offered, and a stored switch reads as off', async (_name, format) => {
    m.prisma.league.findUnique.mockResolvedValue({ platform: 'allfantasy', ...format, settings: settings({ ...NONE, last_standing: { enabled: true } }) })
    const v = await readSideContestsView('L', 'u1')
    if (!v.ok) throw new Error('expected ok')
    expect(v.lastStanding).toEqual({ enabled: false, available: false, game: null })
    // Nothing else is on, so the season's scores are not read for a game that is not being played.
    expect(m.prisma.redraftMatchup.findMany).not.toHaveBeenCalled()
  })

  it('an elimination league still gets its weekly contests', async () => {
    m.prisma.league.findUnique.mockResolvedValue({ platform: 'allfantasy', leagueType: 'survivor', leagueVariant: null, settings: settings({ ...WEEKLY, last_standing: { enabled: true } }) })
    const v = await readSideContestsView('L', 'u1')
    if (!v.ok) throw new Error('expected ok')
    expect(v.weeks).toHaveLength(2)
    expect(v.lastStanding).toEqual({ enabled: false, available: false, game: null })
  })

  it('on with the weekly contests: both are worked out from one read of the scores', async () => {
    m.prisma.league.findUnique.mockResolvedValue({ platform: 'allfantasy', settings: settings({ ...WEEKLY, last_standing: { enabled: true } }) })
    const v = await readSideContestsView('L', 'u1')
    if (!v.ok) throw new Error('expected ok')
    expect(m.prisma.redraftMatchup.findMany).toHaveBeenCalledTimes(1)
    expect(v.weeks).toHaveLength(2)
    expect(v.lastStanding.game!.out.map((o) => o.teamName)).toEqual(['Bea', 'Aces'])
  })

  it('before any week is final there is no game yet', async () => {
    m.prisma.redraftMatchup.findMany.mockResolvedValue([{ ...final(1, 'A', 'B', 0, 0), status: 'scheduled' }, { ...final(1, 'C', 'D', 0, 0), status: 'scheduled' }])
    const v = await readSideContestsView('L', 'u1')
    if (!v.ok) throw new Error('expected ok')
    expect(v.lastStanding).toEqual({ enabled: true, available: true, game: null })
  })

  it('a league AllFantasy does not score has no game, and its scores are never read', async () => {
    m.prisma.league.findUnique.mockResolvedValue({ platform: 'sleeper', settings: settings({ ...NONE, last_standing: { enabled: true } }) })
    const v = await readSideContestsView('L', 'u1')
    if (!v.ok) throw new Error('expected ok')
    expect(v.native).toBe(false)
    expect(v.lastStanding.game).toBeNull()
    expect(m.prisma.redraftMatchup.findMany).not.toHaveBeenCalled()
  })

  it('someone outside the league is refused before anything is read', async () => {
    m.membership.mockResolvedValue({ ok: false, status: 403 })
    expect(await readSideContestsView('L', 'u1')).toEqual({ ok: false, status: 403 })
    expect(m.prisma.league.findUnique).not.toHaveBeenCalled()
  })
})

describe('PUT: saving the switch', () => {
  const put = (body: unknown) => PUT(new NextRequest(url, { method: 'PUT', body: JSON.stringify(body) }), ctx)

  it('goes through the settings patch with the weekly contests in one write', async () => {
    await put({ high_score: { enabled: true, prize: '20' }, closest_loss: { enabled: false, prize: '' }, last_standing: { enabled: true } })
    expect(m.patch).toHaveBeenCalledWith('u1', {
      leagueId: 'L',
      settingsMerge: { [SIDE_CONTESTS_KEY]: { high_score: { enabled: true, prizeCents: 2000 }, closest_loss: { enabled: false, prizeCents: 0 }, last_standing: { enabled: true } } },
    })
  })

  it('a prize sent with it is refused and nothing is written', async () => {
    const res = await put({ last_standing: { enabled: true, prize: '100' } })
    expect(res.status).toBe(400)
    expect(m.patch).not.toHaveBeenCalled()
  })
})
