import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SleeperHistoryMapper } from '@/lib/league-import/adapters/sleeper/SleeperHistoryMapper'
import { syncLeagueHistory } from '@/lib/league/syncLeagueHistory'

const mocks = vi.hoisted(() => ({ teams: vi.fn(), save: vi.fn() }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findFirst: async () => ({ id: 'league', platform: 'sleeper' }) },
    leagueTeam: { findMany: mocks.teams },
    leagueSeason: { upsert: mocks.save },
  },
}))
vi.mock('@/lib/sleeper-client', () => ({
  getLeagueInfo: async () => ({ status: 'complete', season: '2023', total_rosters: 2 }),
  getLeagueRosters: async () => [
    { roster_id: 1, owner_id: 'winner' },
    { roster_id: 2, owner_id: 'runner' },
  ],
  getLeagueUsers: async () => [{ user_id: 'winner', display_name: 'Captain', avatar: 'photo' }],
  getPlayoffBracket: async () => [{ r: 1, m: 1, p: 1, w: 1, l: 2, t1: 1, t2: 2 }],
}))

describe('Sleeper Pirate import history', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    { matches: [], link: null },
    { matches: [{ id: 'new-team' }], link: 'new-team' },
    { matches: [{ id: 'a' }, { id: 'b' }], link: null },
  ])('attributes a championship only to the unique returning manager ($link)', async ({ matches, link }) => {
    mocks.teams.mockResolvedValue(matches)
    await syncLeagueHistory('league', 'source', 'commissioner')
    expect(mocks.teams).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { leagueId: 'league', platformUserId: 'winner' },
      }),
    )
    const saved = mocks.save.mock.calls[0]![0]
    for (const row of [saved.create, saved.update]) {
      expect(row).toMatchObject({ championName: 'Captain', championAvatar: 'photo', championTeamId: link })
      expect(row.teamRecords[0]).toMatchObject({ ownerId: 'winner', isChampion: true })
    }
  })

  it('keeps administrative moves separate from pickups and trades', () => {
    const types = ['commissioner', 'free_agent', 'drop', 'waiver', 'trade']
    const result = SleeperHistoryMapper.map({
      league: { league_id: 'test', name: 'Pirate', sport: 'nfl', season: '2026', total_rosters: 14 },
      transactions: types.map((type, i) => ({
        type,
        transaction_id: 'move-' + i,
        status: 'complete',
        created: 1234,
        week: 3,
      })),
    })
    expect(result.transactions.map((t) => t.type)).toEqual(types)
    expect(result.transactions[0]).toMatchObject({ source_transaction_id: 'move-0', week: 3 })
  })
})
