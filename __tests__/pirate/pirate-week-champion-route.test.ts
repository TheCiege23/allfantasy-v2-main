// @vitest-environment node
/**
 * GET /api/leagues/[leagueId]/pirate?view=week names THIS season's champion once the title game has a winner.
 * It only read `leagueSeason` rows older than the league's season, which are written at renewal, so a finished
 * season had no champion on the Pirate home card until the commissioner renewed the league.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  league: { season: 2026, leagueType: 'pirate', leagueVariant: 'pirate' } as Record<string, unknown> | null,
  previous: null as { season: number; championName: string } | null,
  crowned: null as { season: number; teamName: string | null } | null,
  championshipQueries: [] as unknown[],
  seasonQueries: [] as unknown[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'member' } }) }))
vi.mock('@/lib/league/league-access', () => ({ assertLeagueCommissioner: async () => ({ ok: false, status: 403 }) }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueMembership: async () => ({ ok: true }) }))
vi.mock('@/lib/pirate/service', () => ({
  getPirateDashboard: vi.fn(), seedPirateClaims: vi.fn(), readPirateRosterProtections: vi.fn(),
  readPirateWeekAction: async () => ({ label: 'Open Pirate Deck', week: 17, deadline: null }),
}))
vi.mock('@/lib/pirate/commissionerReport', () => ({ pirateCommissionerPlan: async () => false, readPirateCommissionerReport: vi.fn() }))
vi.mock('@/lib/league/formatRulesGuard', () => ({ formatRulesLockedResponse: async () => null, logFormatRulesChange: async () => undefined }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: async () => m.league },
    leagueSeason: { findFirst: async (args: unknown) => { m.seasonQueries.push(args); return m.previous } },
    leagueChampionship: { findUnique: async (args: unknown) => { m.championshipQueries.push(args); return m.crowned } },
  },
}))

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/leagues/[leagueId]/pirate/route'

const week = async () => {
  const res = await GET(new NextRequest('https://allfantasy.ai/api/leagues/lg/pirate?view=week'), { params: Promise.resolve({ leagueId: 'lg' }) })
  return { status: res.status, body: await res.json() }
}

beforeEach(() => {
  m.league = { season: 2026, leagueType: 'pirate', leagueVariant: 'pirate' }
  m.previous = null
  m.crowned = null
  m.championshipQueries.length = 0
  m.seasonQueries.length = 0
})

describe('the Pirate week view names this season’s champion', () => {
  it('reads the championship row of the league’s own season', async () => {
    m.crowned = { season: 2026, teamName: 'Black Pearl' }
    m.previous = { season: 2025, championName: 'Old Salt' }
    const { status, body } = await week()
    expect(status).toBe(200)
    expect(body.champion).toEqual({ season: 2026, championName: 'Black Pearl' })
    expect(body.previousChampion).toEqual({ season: 2025, championName: 'Old Salt' })
    expect(m.championshipQueries).toEqual([{ where: { leagueId_season: { leagueId: 'lg', season: 2026 } }, select: { season: true, teamName: true } }])
    // Last season's line is still the renewal record of an earlier season.
    expect(m.seasonQueries[0]).toMatchObject({ where: { leagueId: 'lg', season: { lt: 2026 } } })
  })

  it.each([
    ['Pirate Keeper', { leagueType: 'keeper', leagueVariant: 'pirate' }],
    ['Pirate Best Ball', { leagueType: 'best_ball', leagueVariant: 'pirate' }],
  ])('%s gets it too', async (_name, shape) => {
    m.league = { season: 2026, ...shape }
    m.crowned = { season: 2026, teamName: 'Black Pearl' }
    expect((await week()).body.champion).toEqual({ season: 2026, championName: 'Black Pearl' })
  })

  it('[control] no champion while the season is still being played', async () => {
    const { status, body } = await week()
    expect(status).toBe(200)
    expect(body.champion).toBeNull()
    expect(body.action).toMatchObject({ label: 'Open Pirate Deck' })
  })

  it('[control] a championship row without a team name crowns nobody by name', async () => {
    m.crowned = { season: 2026, teamName: null }
    expect((await week()).body.champion).toBeNull()
  })

  it('[control] a league with no season on file asks for no championship', async () => {
    m.league = { season: null, leagueType: 'pirate', leagueVariant: 'pirate' }
    expect((await week()).body.champion).toBeNull()
    expect(m.championshipQueries).toEqual([])
  })

  it('[control] a league that is not a Pirate League is refused', async () => {
    m.league = { season: 2026, leagueType: 'keeper', leagueVariant: 'keeper' }
    expect((await week()).status).toBe(404)
    expect(m.championshipQueries).toEqual([])
  })
})
