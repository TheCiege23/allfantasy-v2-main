import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getBestDraftGradesLeaderboard } from '@/lib/platform-leaderboards/PlatformLeaderboardsService'

const db = vi.hoisted(() => ({
  grades: vi.fn(), leagues: vi.fn(), rosters: vi.fn(), teams: vi.fn(), legacy: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: {
  draftGrade: { findMany: db.grades }, league: { findMany: db.leagues },
  roster: { findMany: db.rosters }, leagueTeam: { findMany: db.teams },
  legacyRoster: { findMany: db.legacy },
  appUser: { findMany: async () => [] }, userProfile: { findMany: async () => [] },
} }))

const grade = (leagueId: string, rosterId = '1', season = '2026') =>
  ({ leagueId, rosterId, season, score: 80, grade: 'B' })
const legacy = (ownerId: string | null, season = 2026) =>
  ({ rosterId: 1, ownerId, league: { sleeperLeagueId: '123', season } })

describe('historical grade attribution', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    for (const query of Object.values(db)) query.mockResolvedValue([])
  })

  it('never treats missing UUIDs or malformed keys as legacy seats', async () => {
    db.grades.mockResolvedValue([
      grade('bb3c94af-baf4-4a1a-91be-656c146b59b0'), grade('0123'),
      ...['01', '0', '-1', '1a', '2147483648'].map(id => grade('123', id)),
      grade('123', '1', '2026x'),
    ])
    expect((await getBestDraftGradesLeaderboard({})).total).toBe(0)
    expect(db.legacy).not.toHaveBeenCalled()
    expect(db.rosters).not.toHaveBeenCalled()
  })

  it('counts agreeing imports once and only in the season with evidence', async () => {
    db.grades.mockResolvedValue([grade('123', '1', '2025'), grade('123')])
    db.legacy.mockResolvedValue([legacy('alice'), legacy('alice')])
    const board = await getBestDraftGradesLeaderboard({})
    expect(db.legacy).toHaveBeenCalledWith(expect.objectContaining({
      where: { OR: [2025, 2026].map(season => ({ rosterId: 1, league: { sleeperLeagueId: '123', season } })) },
    }))
    expect(board.entries).toMatchObject([{ managerId: 'alice', extra: { count: 1 } }])
  })

  it.each([['alice','bob'], ['bob','alice'], ['alice',null], ['open-slot-1','open-slot-1']])(
    'excludes conflicting and placeholder assignments (%s, %s)', async (a, b) => {
      db.grades.mockResolvedValue([grade('123')])
      db.legacy.mockResolvedValue([legacy(a), legacy(b)])
      expect((await getBestDraftGradesLeaderboard({})).entries).toEqual([])
    },
  )

  it('requires the team, its legacy league and the grade season to agree', async () => {
    db.leagues.mockResolvedValue([{ id: 'L', legacyLeagueId: 'linked' }])
    db.grades.mockResolvedValue(['1','2','3','4'].map(id => grade('L', id)))
    db.teams.mockResolvedValue(['1','2','3','4'].map(id => ({
      id, leagueId: id === '2' ? 'other' : 'L',
      legacyRoster: { ownerId: 'owner-' + id, leagueId: id === '3' ? 'wrong' : 'linked',
        league: { season: id === '4' ? 2025 : 2026 } },
    })))
    expect((await getBestDraftGradesLeaderboard({})).entries).toMatchObject([{ managerId: 'owner-1' }])
  })
})
