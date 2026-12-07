import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const h = vi.hoisted(() => ({ identities: vi.fn(), players: vi.fn() }))
vi.mock('@/lib/prisma', () => ({
  prisma: { playerIdentityMap: { findMany: h.identities }, sportsPlayer: { findMany: h.players } },
}))

import { currentSportRecommendationIds, eligibleNflRosterPlayer } from '@/lib/sports-data/notificationPlayerRoster'

const now = new Date('2026-12-06T16:00:00Z')

beforeEach(() => vi.resetAllMocks())

describe('current roster checks for notifications', () => {
  it('uses the current NFL team even when a teamless player is labeled active', () => {
    const players = {
      3321: { team: null, active: true, status: 'Active' },
      inactive: { team: 'BUF', active: true, status: 'Inactive' },
      freeAgent: { team: 'FA', active: true },
      MIA: { team: 'MIA', active: true },
    }
    expect(eligibleNflRosterPlayer(players, '3321')).toBe(false)
    expect(eligibleNflRosterPlayer(players, 'inactive')).toBe(false)
    expect(eligibleNflRosterPlayer(players, 'freeAgent')).toBe(false)
    expect(eligibleNflRosterPlayer(players, 'MIA')).toBe(true)
    expect(eligibleNflRosterPlayer(players, 'missing')).toBe(false)
  })

  it.each(['NBA', 'MLB', 'NHL', 'NCAAB', 'NCAAF', 'SOCCER'])('requires recent, same-sport club evidence for %s', async (sport) => {
    const athletes = [
      { playerId: 'signed', team: 'Home Club' },
      { playerId: 'released', team: 'Home Club' },
      { playerId: 'moved', team: 'Old Club' },
      { playerId: 'unavailable', team: 'Home Club' },
      { playerId: 'missing', team: 'Home Club' },
    ]
    h.identities.mockResolvedValue(athletes.map(({ playerId }) => ({
      id: sport === 'NCAAF' ? 'canonical-' + playerId : playerId, cfbdId: playerId, rollingInsightsId: playerId,
    })))
    h.players.mockResolvedValue([
      { externalId: 'signed', team: 'Home Club', teamId: '1', status: 'Active' },
      { externalId: 'released', team: null, teamId: null, status: 'Active' },
      { externalId: 'moved', team: 'New Club', teamId: '2', status: 'Active' },
      { externalId: 'unavailable', team: 'Home Club', teamId: '1', status: 'Suspended' },
    ])
    expect(await currentSportRecommendationIds(sport, athletes, now)).toEqual(new Set(['signed']))
    expect(h.identities).toHaveBeenCalledWith(expect.objectContaining({ where: {
      sport, [sport === 'NCAAF' ? 'cfbdId' : 'id']: { in: athletes.map((p) => p.playerId) },
    } }))
    expect(h.players).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
      sport, source: 'rolling_insights', expiresAt: { gt: now }, fetchedAt: { gte: expect.any(Date) },
    }) }))
  })
})
