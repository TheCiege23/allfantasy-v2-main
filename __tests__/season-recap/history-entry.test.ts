// @vitest-environment node
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  league: { findUnique: vi.fn() },
  leagueSeason: { findMany: vi.fn() },
  redraftSeason: { findMany: vi.fn() },
  dynastyBackfillStatus: { findFirst: vi.fn() },
}))

vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'manager' } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueAccess: async () => ({ isMember: true }) }))

import { GET } from '@/app/api/leagues/[leagueId]/history/handler'

const req = new NextRequest('https://allfantasy.test/api/leagues/example/history')
const ctx = { params: Promise.resolve({ leagueId: 'example' }) }
const league = { id: 'example', platform: 'manual', season: 2026, scoring: 'PPR', isDynasty: false, teams: [] }

beforeEach(() => {
  vi.resetAllMocks()
  db.league.findUnique.mockResolvedValue(league)
  db.leagueSeason.findMany.mockResolvedValue([])
  db.redraftSeason.findMany.mockResolvedValue([])
  db.dynastyBackfillStatus.findFirst.mockResolvedValue(null)
})

describe('season recap entry in league History', () => {
  it('exposes completed native seasons even before their archives land', async () => {
    db.redraftSeason.findMany.mockResolvedValue([{ season: 2026, _count: { rosters: 6 } }])
    const response = await GET(req, ctx)
    expect(await response.json()).toMatchObject({
      seasons: [{ season: 2026, status: 'complete', teamCount: 6 }],
      allTimeStandings: [],
    })
    expect(db.redraftSeason.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { leagueId: 'example', status: { in: ['complete', 'completed'] } },
    }))
  })

  it('uses the imported league’s own completed archive', async () => {
    db.league.findUnique.mockResolvedValue({ ...league, platform: 'sleeper' })
    db.leagueSeason.findMany.mockResolvedValue([{ season: 2025, status: 'complete', teamRecords: [] }])
    const response = await GET(req, ctx)
    expect(await response.json()).toMatchObject({
      seasons: [{ season: 2026, status: 'active' }, { season: 2025, status: 'complete' }],
    })
    expect(db.redraftSeason.findMany).not.toHaveBeenCalled()
  })
})
