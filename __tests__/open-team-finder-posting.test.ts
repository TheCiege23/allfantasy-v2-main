import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => {
  const tx = {
    league: { findUnique: vi.fn() },
    findLeagueListing: { upsert: vi.fn(), updateMany: vi.fn() },
  }
  return { tx, postingAccess: vi.fn(), vacancies: vi.fn(), session: vi.fn() }
})

vi.mock('next-auth', () => ({ getServerSession: mocks.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/orphan-marketplace/openTeamListings', () => ({
  openTeamPostingAccess: mocks.postingAccess,
  openTeamRosterIds: mocks.vacancies,
}))
vi.mock('@/lib/prisma', () => ({ prisma: { $transaction: (fn: (tx: typeof mocks.tx) => unknown) => fn(mocks.tx) } }))

import { POST } from '@/app/api/leagues/[leagueId]/orphaned-teams/advertise/route'

const context = { params: Promise.resolve({ leagueId: 'league-a' }) }
function post(body: unknown) {
  return POST({ json: async () => body } as NextRequest, context)
}

describe('publishing an open team', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.session.mockResolvedValue({ user: { id: 'manager' } })
    mocks.postingAccess.mockResolvedValue({ canPost: true, isCommissioner: false })
    mocks.tx.league.findUnique.mockResolvedValue({ name: 'Diamond League', sport: 'MLB', teams: [] })
  })

  it('refuses when the viewer cannot post for this league', async () => {
    mocks.session.mockResolvedValue({ user: { id: 'viewer' } })
    mocks.postingAccess.mockResolvedValue({ canPost: false })
    const result = await post({ rosterIds: ['vacancy-a'] })
    expect(result.status).toBe(403)
    expect(mocks.postingAccess).toHaveBeenCalledWith('league-a', 'viewer')
  })

  it('publishes only the selected open roster at the league’s sport', async () => {
    mocks.vacancies.mockResolvedValue(new Map([['vacancy-a', { id: 'vacancy-a', platformUserId: 'open-slot-a', playerData: {} }]]))
    mocks.tx.findLeagueListing.upsert.mockResolvedValue({ id: 'listing-a', rosterId: 'vacancy-a' })
    const result = await post({ rosterIds: ['vacancy-a', 'vacancy-a'] })
    expect(result.status).toBe(200)
    expect(mocks.tx.findLeagueListing.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { leagueId_rosterId: { leagueId: 'league-a', rosterId: 'vacancy-a' } },
      create: expect.objectContaining({ leagueId: 'league-a', rosterId: 'vacancy-a', sport: 'MLB', isActive: true }),
    }))
    expect((await result.json()).listings).toEqual([{ id: 'listing-a', rosterId: 'vacancy-a' }])
  })

  it('refuses a stale or foreign roster selection without publishing another seat', async () => {
    mocks.vacancies.mockResolvedValue(new Map())
    mocks.tx.findLeagueListing.upsert.mockClear()
    const result = await post({ rosterIds: ['occupied-roster'] })
    expect(result.status).toBe(409)
    expect(mocks.tx.findLeagueListing.upsert).not.toHaveBeenCalled()
  })

  it('removes only the selected team listing and protects the general league listing', async () => {
    mocks.tx.findLeagueListing.updateMany.mockResolvedValue({ count: 1 })
    const result = await post({ rosterIds: ['vacancy-a', 'commissioner', 'league_finder_invite'], listed: false })
    expect(result.status).toBe(200)
    expect(mocks.tx.findLeagueListing.updateMany).toHaveBeenCalledWith({
      where: { leagueId: 'league-a', rosterId: { in: ['vacancy-a', 'commissioner', 'league_finder_invite'], notIn: ['commissioner', 'league_finder_invite'] }, isActive: true },
      data: { isActive: false },
    })
  })
})
