import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readPlayerStudy } from '@/lib/core/forecast/readPlayerStudy'

const mocks = vi.hoisted(() => ({
  league: vi.fn(), season: vi.fn(), members: vi.fn(), identity: vi.fn(), board: vi.fn(), lines: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: {
  league: { findUnique: mocks.league }, redraftSeason: { findUnique: mocks.season },
  redraftRosterPlayer: { findMany: mocks.members }, playerIdentityMap: { findMany: mocks.identity },
} }))
vi.mock('@/lib/core/data/feeds', () => ({ nflFeeds: () => ({ lines: mocks.lines }) }))
vi.mock('@/lib/projections/futureWeekProjections', () => ({ readFutureWeekProjections: mocks.board }))

const league = { platform: 'native', sport: 'NFL', season: 2026, leagueType: 'redraft',
  settings: { starter_slots: { WR: 1 }, sportConfig: { categoryPoints: { rec: 1 } } } }
const stamp = '2026-01-01T00:00:00Z'
const ids = ['a', 'b']
function board() {
  return { available: true, season: '2026',
    weeks: new Map([[4, { state: 'published', stale: false, lastCheckFailed: false, confirmedAt: stamp }]]),
    lines: new Map(ids.map(playerId => [playerId, new Map([[4, {
      playerId, week: 4, asOf: stamp, lineFetchedAt: stamp, componentStats: { rec: 3 },
    }]])])),
  }
}

describe('internal next-week NFL study', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.league.mockResolvedValue(league)
    mocks.season.mockResolvedValue({ sport: 'NFL', currentWeek: 3, totalWeeks: 17, status: 'active',
      rosters: ids.map(id => ({ id })) })
    mocks.members.mockResolvedValue(ids.map(id => ({
      playerId: id, playerName: id, position: 'WR', team: 'NYG', rosterId: id, slotType: 'STARTER',
    })))
    mocks.identity.mockResolvedValue(ids.map(id => ({
      sleeperId: id, canonicalName: id, position: 'WR', currentTeam: 'NYG',
    })))
    mocks.board.mockResolvedValue(board())
    mocks.lines.mockResolvedValue(ids.flatMap(playerId => [1, 2, 3].map(week => ({
      playerId, week, stats: { rec: week }, fetchedAt: new Date(stamp), updatedAt: new Date(stamp),
    }))))
  })

  it('reads only the next week and returns complete distributions for verified rosters', async () => {
    expect((await readPlayerStudy('L'))?.teams).toEqual(ids.map(id => ({ id, mean: 3, sd: 1 })))
    expect(mocks.board).toHaveBeenCalledWith(expect.objectContaining({ afterWeek: 3, throughWeek: 4 }))
  })
  it('skips imported leagues before loading rosters', async () => {
    mocks.league.mockResolvedValue({ ...league, platform: 'sleeper' })
    expect(await readPlayerStudy('L')).toBeNull()
    expect(mocks.season).not.toHaveBeenCalled()
  })
  it.each([{ stale: true }, { lastCheckFailed: true }, { state: 'unpublished' },
    { confirmedAt: '2999-01-01T00:00:00Z' }])('rejects an invalid publication %o', async patch => {
    const data = board()
    Object.assign(data.weeks.get(4)!, patch)
    mocks.board.mockResolvedValue(data)
    expect(await readPlayerStudy('L')).toBeNull()
  })
  it.each([{ week: 5 }, { playerId: 'b' }, { asOf: '2025-12-31T00:00:00Z' },
    { lineFetchedAt: '2999-01-01T00:00:00Z' }])('withholds a mismatched line %o', async patch => {
    const data = board()
    Object.assign(data.lines.get('a')!.get(4)!, patch)
    mocks.board.mockResolvedValue(data)
    expect(await readPlayerStudy('L')).toMatchObject({ counts: { unpriced: 1, rated: 1 }, teams: null })
  })
})
