import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readPlayerStudy } from '@/lib/core/forecast/readPlayerStudy'

const mocks = vi.hoisted(() => ({
  league: vi.fn(), season: vi.fn(), members: vi.fn(), identity: vi.fn(), board: vi.fn(), lines: vi.fn(),
  injuries: vi.fn(), catalog: vi.fn(), candidates: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: {
  sportsInjury: { findMany: mocks.injuries },
  league: { findUnique: mocks.league }, redraftSeason: { findUnique: mocks.season },
  redraftRosterPlayer: { findMany: mocks.members }, playerIdentityMap: { findMany: mocks.identity },
} }))
vi.mock('@/lib/core/data/feeds', () => ({
  nflFeeds: () => ({ lines: mocks.lines }), storedFeeds: () => ({ players: mocks.catalog }),
}))
vi.mock('@/lib/core/forecast/readStudyCandidates', () => ({ readStudyCandidates: mocks.candidates }))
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
    mocks.catalog.mockResolvedValue([])
    mocks.candidates.mockResolvedValue([])
    mocks.lines.mockResolvedValue(ids.flatMap(playerId => [1, 2, 3].map(week => ({
      playerId, week, stats: { rec: week }, fetchedAt: new Date(stamp), updatedAt: new Date(stamp),
    }))))
  })

  it('reads only the next week and returns complete distributions for verified rosters', async () => {
    expect((await readPlayerStudy('L'))?.teams).toEqual(ids.map(id => ({ id, mean: 3, sd: 1 })))
    expect(mocks.board).toHaveBeenCalledWith(expect.objectContaining({ afterWeek: 3, throughWeek: 4 }))
  })
  it('uses the bare team on the board and the synthetic key in finalized history', async () => {
    const members = ['BUF', 'CAR'].map((team, i) => ({
      playerId: i ? 'nfl:def:CAR' : team, team, playerName: team, position: 'DEF', rosterId: ids[i], slotType: 'DEF',
    }))
    mocks.league.mockResolvedValue({ ...league, settings: {
      starter_slots: { DEF: 1 }, sportConfig: { categoryPoints: { def_sack: 2 } },
    } })
    mocks.members.mockResolvedValue(members)
    mocks.identity.mockResolvedValue(members.map(({ team }) => ({
      sleeperId: team, canonicalName: team, position: 'DEF', currentTeam: team,
    })))
    mocks.board.mockResolvedValue({ ...board(), lines: new Map(members.map(({ team }) => [team, new Map([[4, {
      playerId: team, week: 4, asOf: stamp, lineFetchedAt: stamp, componentStats: { sack: 2 },
    }]])])) })
    mocks.lines.mockResolvedValue(members.flatMap(({ team }) => [1, 2, 3].map(week => ({
      playerId: 'nfl:def:' + team, week, stats: { def_sack: week }, fetchedAt: new Date(stamp), updatedAt: new Date(stamp),
    }))))
    const result = await readPlayerStudy('L')
    expect(mocks.lines).toHaveBeenCalledWith(expect.anything(), ['nfl:def:BUF', 'nfl:def:CAR'])
    expect(result?.counts.rated).toBe(2)
    expect(result?.teams?.[0].mean).toBe(4)
    mocks.members.mockResolvedValue([members[0], { ...members[1], playerId: 'nfl:def:BUF' }])
    expect(await readPlayerStudy('L')).toBeNull()
  })

  it('keeps corroboration separate even when it could complete a team', async () => {
    mocks.lines.mockResolvedValue(ids.flatMap(playerId => [1, 2].map(week => ({
      playerId, week, stats: { rec: week }, fetchedAt: new Date(stamp), updatedAt: new Date(stamp),
    }))))
    mocks.candidates.mockResolvedValue(ids.map(id => ({ id, week: 3, stats: { rec: 3 },
      archive: { playerId: id, position: 'WR', stats: { gp: 1, rec: 3 } } })))
    expect((await readPlayerStudy('L'))?.recovery).toBeNull()
    expect(mocks.candidates).not.toHaveBeenCalled()
    const trial = await readPlayerStudy('L', true)
    expect(trial).toMatchObject({ counts: { history: 2, rated: 0 }, teams: null,
      recovery: { candidates: 2, agreed: 2, trialCounts: { rated: 2 } } })
    expect(trial?.recovery).not.toHaveProperty('teams')
  })

  it('explains absent lines without scoring zeros or moving players out of the lineup', async () => {
    mocks.board.mockResolvedValue({ ...board(), lines: new Map() })
    mocks.catalog.mockResolvedValue([{ externalId: 'a', name: 'a', position: 'WR', team: 'NYG', status: 'Inactive' }])
    mocks.injuries.mockResolvedValue([
      { playerId: 'a', playerName: 'wrong player', position: 'WR', team: 'NYG', status: 'Out' },
      { playerId: 'b', playerName: 'b', position: 'WR', team: 'NYG', status: 'Out' },
    ])
    const result = await readPlayerStudy('L', true)
    expect(mocks.injuries).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ source: 'sleeper_live', expiresAt: { gt: expect.any(Date) } }),
    }))
    expect(result?.recovery?.missingLines).toEqual({ currentlyOut: 1, catalogInactive: 1, unknown: 0 })
    expect(result?.counts).toMatchObject({ unavailable: 0, unpriced: 2, rated: 0 })
    expect(result?.teams).toBeNull()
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
