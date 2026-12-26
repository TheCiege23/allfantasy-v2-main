import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  leagueFindUnique: vi.fn(),
  teamFindMany: vi.fn(),
  seasonFindUnique: vi.fn(),
  seasonCreate: vi.fn(),
  rosterCreate: vi.fn(),
  missing: vi.fn(),
  update: vi.fn(),
  reconcile: vi.fn(),
  materializePlayers: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: mocks.leagueFindUnique },
    leagueTeam: { findMany: mocks.teamFindMany },
    redraftSeason: { findUnique: mocks.seasonFindUnique, create: mocks.seasonCreate },
    redraftRoster: { create: mocks.rosterCreate, count: async () => 4, findMany: mocks.missing, updateMany: mocks.update },
  },
}))
vi.mock('@/lib/league-runtime/reconcileRosterRedraftLinks', () => ({
  reconcileRosterRedraftLinks: mocks.reconcile,
}))
vi.mock('@/lib/league-runtime/materializeRedraftRosterPlayers', () => ({
  materializeRedraftRosterPlayersForLeague: mocks.materializePlayers,
}))

import { materializeRedraftSeasonForImportedLeague } from '@/lib/league-import/canonicalSeasonMaterialization'

describe('imported NBA season materialization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.leagueFindUnique.mockResolvedValue({
      id: 'nba-league', sport: 'NBA', season: 2026, status: 'in_season', playoffStartWeek: 20,
    })
    mocks.seasonFindUnique.mockResolvedValue(null)
    mocks.teamFindMany.mockResolvedValue([
      { id: 'team-1', platformUserId: 'fantrax-user:Ciege82', ownerName: 'Ciege82', teamName: 'Ciege82', avatarUrl: null, wins: 0, losses: 0, ties: 0, pointsFor: 0, currentRank: 1 },
      { id: 'team-2', platformUserId: 'fantrax-manager:opponent', ownerName: 'Opponent', teamName: 'Opponent', avatarUrl: null, wins: 0, losses: 0, ties: 0, pointsFor: 0, currentRank: 2 },
    ])
    mocks.seasonCreate.mockResolvedValue({ id: 'nba-season' })
    mocks.rosterCreate.mockResolvedValue({ id: 'roster' })
    mocks.reconcile.mockResolvedValue(undefined)
    mocks.materializePlayers.mockResolvedValue(undefined)
  })

  it('fills blank portraits by claimed and source IDs only on unambiguous re-imports', async () => {
    mocks.seasonFindUnique.mockResolvedValue({ id: 'season' })
    mocks.teamFindMany.mockResolvedValue([
      { id: 'a', platformUserId: 'a1', claimedByUserId: 'u', avatarUrl: 'https://img/a' },
      { id: 'b', platformUserId: 'b1', avatarUrl: 'https://img/b' },
      { id: 'c', platformUserId: 'shared', avatarUrl: 'https://img/c' },
      { id: 'd', platformUserId: 'shared', avatarUrl: 'https://img/d' },
    ])
    mocks.missing.mockResolvedValue(['u', 'b1', 'shared', 'unknown'].map(ownerId => ({ id: 'r-' + ownerId, ownerId })))
    await materializeRedraftSeasonForImportedLeague('nba-league')
    expect(mocks.update).toHaveBeenCalledTimes(2)
    for (const [ownerId, image] of [['u', 'a'], ['b1', 'b']]) {
      expect(mocks.update).toHaveBeenCalledWith({
        where: { id: 'r-' + ownerId, ownerId, leagueId: 'nba-league', seasonId: 'season', OR: [{ avatarUrl: null }, { avatarUrl: '' }] },
        data: { avatarUrl: 'https://img/' + image },
      })
    }
  })

  it("fills a portrait on a roster keyed by the team's own row, though its manager id is shared", async () => {
    mocks.seasonFindUnique.mockResolvedValue({ id: 'season' })
    mocks.teamFindMany.mockResolvedValue([
      { id: 'c', platformUserId: 'shared', avatarUrl: 'https://img/c' },
      { id: 'd', platformUserId: 'shared', avatarUrl: 'https://img/d' },
    ])
    mocks.missing.mockResolvedValue([{ id: 'r-d', ownerId: 'd' }])
    await materializeRedraftSeasonForImportedLeague('nba-league')
    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ data: { avatarUrl: 'https://img/d' } }))
  })

  it('🛑 names a season roster still called "Unknown" once its team has a name, and leaves the rest', async () => {
    mocks.seasonFindUnique.mockResolvedValue({ id: 'season' })
    mocks.teamFindMany.mockResolvedValue([
      { id: 't4', platformUserId: null, teamName: 'JPtrk', ownerName: 'JPtrk' },
      { id: 't5', platformUserId: null, teamName: 'Unknown', ownerName: 'Unknown' },
      { id: 't6', platformUserId: 'shared', teamName: 'One', ownerName: 'One' },
      { id: 't7', platformUserId: 'shared', teamName: 'Two', ownerName: 'Two' },
    ])
    mocks.missing.mockImplementation(async (q: { where: { teamName?: string } }) =>
      q.where.teamName === 'Unknown' ? ['t4', 't5', 'shared'].map((ownerId) => ({ id: 'r-' + ownerId, ownerId })) : [])
    await materializeRedraftSeasonForImportedLeague('nba-league')
    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: 'r-t4', leagueId: 'nba-league', seasonId: 'season', teamName: 'Unknown' },
      data: { teamName: 'JPtrk', ownerName: 'JPtrk' },
    })
  })

  it('creates the NBA season and both teams, then projects their players for trade analysis', async () => {
    const result = await materializeRedraftSeasonForImportedLeague('nba-league')
    expect(result).toMatchObject({ seasonId: 'nba-season', created: true, rosterCount: 2 })
    expect(mocks.seasonCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ leagueId: 'nba-league', sport: 'NBA', playoffStartWeek: 20 }),
    }))
    expect(mocks.rosterCreate).toHaveBeenCalledTimes(2)
    expect(mocks.reconcile).toHaveBeenCalledWith('nba-league')
    expect(mocks.materializePlayers).toHaveBeenCalledWith('nba-league', { sport: 'NBA' })
  })

  it('enables bounded roster projection for a newly created Sleeper season', async () => {
    mocks.leagueFindUnique.mockResolvedValueOnce({
      id: 'nba-league', sport: 'NBA', platform: 'sleeper', season: 2026, status: 'in_season',
    })
    await materializeRedraftSeasonForImportedLeague('nba-league')
    expect(mocks.materializePlayers).toHaveBeenCalledWith('nba-league', {
      sport: 'NBA', freshSleeperSeason: true,
    })
  })
})
