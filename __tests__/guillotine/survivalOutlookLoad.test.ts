/**
 * The survival outlook loader joins a team's starters to their clubs' games and projections. These pin the
 * join for an IMPORTED league (provider team → stored roster → starters) and for a native one (redraft roster
 * → league roster), with the slate and the player board as stored — nothing calls a provider.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  games: [] as Array<Record<string, unknown>>,
  board: null as null | { season: number; unit: string; rows: Array<{ rosterPlayerId: string; team: string | null; weekly: number | null }> },
  scores: [] as Array<{ week: number; playerId: string; points: number; updatedAt?: Date }>,
  boardReadAt: null as Date | null,
  bestBallRows: [] as Array<Record<string, unknown>>,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn(async () => ({ sport: 'NBA', season: 2026 })) },
    leagueTeam: { findMany: vi.fn(async () => [{ externalId: '1', platformUserId: 'u1' }, { externalId: '2', platformUserId: 'u2' }]) },
    roster: {
      findMany: vi.fn(async (q: { select: Record<string, boolean> }) =>
        q.select.redraftRosterId
          ? [{ id: 'R1', platformUserId: 'u1', redraftRosterId: 'rr1' }, { id: 'R2', platformUserId: 'u2', redraftRosterId: 'rr2' }]
          : [{ id: 'R1', platformUserId: 'u1', playerData: { starters: ['p1', 'p2', '0'] } }, { id: 'R2', platformUserId: 'u2', playerData: { starters: ['p3'] } }]),
    },
    redraftSeason: { findFirst: vi.fn(async () => ({ id: 'S', season: 2026 })) },
    redraftRoster: { findMany: vi.fn(async () => [{ id: 'rr1', ownerId: 'o1' }, { id: 'rr2', ownerId: 'o2' }]) },
    redraftRosterPlayer: {
      findMany: vi.fn(async () => [
        { rosterId: 'rr1', playerId: 'p1', team: 'BOS', slotType: 'starter', position: 'PG' },
        { rosterId: 'rr1', playerId: 'p2', team: 'LAL', slotType: 'bench', position: 'C' },
        { rosterId: 'rr2', playerId: 'p3', team: 'LAL', slotType: 'starter', position: 'SF' },
      ]),
    },
    leaguePlayerWeeklyScore: { findMany: vi.fn(async () => h.scores) },
    weeklyMatchup: { aggregate: vi.fn(async () => ({ _max: { updatedAt: h.boardReadAt } })) },
  },
}))
vi.mock('@/lib/redraft/bestBallWeekRoster', () => ({ loadBestBallWeekRosterRows: vi.fn(async () => h.bestBallRows) }))
vi.mock('@/lib/redraft/weekGames', () => ({ readWeekGames: vi.fn(async () => h.games) }))
vi.mock('@/lib/redraft/weekLineupSlots', () => ({ loadWeekLineups: vi.fn(async () => new Map()), weekSlotType: (p: { slotType: string }) => p.slotType }))
vi.mock('@/lib/scoring-runtime/canonicalNflRedraftScoringRuntime', () => ({ isNflRedraftScoringStarterSlot: (s: string) => s === 'starter' }))
vi.mock('@/lib/season-week/dailySportSeasonStarts', () => ({ resolveDailySportWeekWindow: () => ({ start: new Date(0), end: new Date(1) }) }))
vi.mock('@/lib/af-projections/leagueProjectionSchedule', () => ({ projectionTeamKey: (_s: string, t: string | null) => (t ? t.toUpperCase() : null) }))
vi.mock('@/lib/af-projections/leaguePlayerMetrics', () => ({ loadLeaguePlayerMetrics: vi.fn(async () => h.board) }))

import { loadImportedSurvivalOutlook, loadSurvivalOutlook } from '@/lib/guillotine/survivalOutlookLoad'

const game = (home: string, away: string, status: string) => ({ homeTeam: home, awayTeam: away, status, startTime: new Date(), source: 'x', fetchedAt: new Date(), season: 2026, week: 6 })

beforeEach(() => {
  // BOS: 3 games, 1 played. LAL: 2 games, both left.
  h.games = [game('BOS', 'NYK', 'final'), game('BOS', 'MIA', 'scheduled'), game('LAL', 'BOS', 'scheduled'), game('LAL', 'PHX', 'scheduled')]
  h.board = { season: 2026, unit: 'fantasy points', rows: [
    { rosterPlayerId: 'p1', team: 'BOS', weekly: 60 },
    { rosterPlayerId: 'p2', team: 'LAL', weekly: 40 },
    { rosterPlayerId: 'p3', team: 'LAL', weekly: 30 },
  ] }
  h.scores = []
  h.boardReadAt = null
  h.bestBallRows = []
})

describe('imported', () => {
  it('🛑 joins provider team → stored roster → starters, and prorates each projection to the games left', async () => {
    const o = await loadImportedSurvivalOutlook('L', 6, ['1', '2'])
    // Team 1: p1 (BOS, 2 of 3 left → 40) and p2 (LAL, 2 of 2 → 40); the empty '0' slot is not a player.
    expect(o?.['1']).toEqual({ playersLeft: 2, starters: 2, gamesLeft: 4, remainingProjection: 80, partial: false })
    expect(o?.['2']).toEqual({ playersLeft: 1, starters: 1, gamesLeft: 2, remainingProjection: 30, partial: false })
  })
  it('a slate it cannot read gives no outlook, never "no games left"', async () => {
    h.games = []
    expect(await loadImportedSurvivalOutlook('L', 6, ['1', '2'])).toBeNull()
  })
  it('a board for another season projects nothing, so the remainder is unknown rather than 0', async () => {
    h.board = { ...h.board!, season: 2025 }
    expect((await loadImportedSurvivalOutlook('L', 6, ['1', '2']))?.['1']?.remainingProjection).toBeNull()
  })
  it('no week, no teams: no outlook', async () => {
    expect(await loadImportedSurvivalOutlook('L', null, ['1'])).toBeNull()
    expect(await loadImportedSurvivalOutlook('L', 6, [])).toBeNull()
  })
})

/** Week 16 of a football league: SF has played, BUF and IND have not. */
const football = () => {
  h.games = [game('SF', 'CHI', 'final'), game('BUF', 'NE', 'scheduled'), game('IND', 'JAX', 'scheduled')]
  h.board = { season: 2026, unit: 'fantasy points', rows: [
    { rosterPlayerId: 'allen', team: 'BUF', weekly: 24 },
    { rosterPlayerId: 'taylor', team: 'IND', weekly: 16 },
    { rosterPlayerId: 'kittle', team: 'SF', weekly: 14 },
    { rosterPlayerId: 'hurt', team: 'BUF', weekly: 30 },
  ] }
}

describe('a live game', () => {
  /** Allen is in the third quarter with 20 of his 24 projected; Taylor has not kicked off; Kittle is done. */
  const live = () => {
    football()
    h.scores = [{ week: 16, playerId: 'allen', points: 20 }, { week: 16, playerId: 'kittle', points: 8 }]
  }

  it("🛑 imported: a starter's points so far come off what is still to come", async () => {
    live()
    const { prisma } = await import('@/lib/prisma')
    vi.mocked(prisma.league.findUnique).mockResolvedValueOnce({ sport: 'NFL', season: 2026, platformLeagueId: 'SLEEPER-2' } as never)
    vi.mocked(prisma.roster.findMany).mockResolvedValueOnce([{ id: 'R1', platformUserId: 'u1', playerData: { starters: ['allen', 'taylor', 'kittle'] } }] as never)
    const o = await loadImportedSurvivalOutlook('L', 16, ['1'])
    expect(o?.['1']).toEqual({ playersLeft: 2, starters: 3, gamesLeft: 2, remainingProjection: 20, partial: false })
    expect(vi.mocked(prisma.leaguePlayerWeeklyScore.findMany).mock.calls.at(-1)?.[0]).toMatchObject({ where: { leagueId: 'SLEEPER-2', seasonYear: 2026, week: { in: [16] } } })
  })

  it('native: the same, from our own league id', async () => {
    h.games = [game('BOS', 'NYK', 'in_progress'), game('LAL', 'PHX', 'scheduled')]
    h.scores = [{ week: 6, playerId: 'p1', points: 45 }]
    const o = await loadSurvivalOutlook('L', 6)
    expect(o?.R1).toEqual({ playersLeft: 1, starters: 1, gamesLeft: 1, remainingProjection: 15, partial: false })
    const { prisma } = await import('@/lib/prisma')
    expect(vi.mocked(prisma.leaguePlayerWeeklyScore.findMany).mock.calls.at(-1)?.[0]).toMatchObject({ where: { leagueId: 'L', seasonYear: 2026, week: { in: [6] } } })
  })

  describe("imported: the board's score is older than the players' points", () => {
    const READ = new Date('2026-12-27T20:00:00Z')
    const at = (minutes: number) => new Date(READ.getTime() + minutes * 60_000)
    /** Allen 20 and Kittle 8 make 28; the board was last read at `READ`. */
    const load = async (onBoard: number, allenSavedAt: Date) => {
      football()
      h.boardReadAt = READ
      h.scores = [{ week: 16, playerId: 'allen', points: 20, updatedAt: allenSavedAt }, { week: 16, playerId: 'kittle', points: 8, updatedAt: at(-60) }]
      const { prisma } = await import('@/lib/prisma')
      vi.mocked(prisma.league.findUnique).mockResolvedValueOnce({ sport: 'NFL', season: 2026, platformLeagueId: 'SLEEPER-2' } as never)
      vi.mocked(prisma.roster.findMany).mockResolvedValueOnce([{ id: 'R1', platformUserId: 'u1', playerData: { starters: ['allen', 'taylor', 'kittle'] } }] as never)
      return (await loadImportedSurvivalOutlook('L', 16, ['1'], new Date(), { current: new Map([['1', onBoard]]) }))?.['1']?.remainingProjection
    }

    it('🛑 points scored since the board was read are still to come, not lost', async () => {
      // 22 on the board and 6 not on it yet: the finish is 28 + Allen's last 4 + Taylor's 16, whichever read is newer.
      expect(await load(22, at(10))).toBe(26)
      expect(await load(28, at(10))).toBe(20)
    })

    it('a score the commissioner lowered by hand stays lowered', async () => {
      expect(await load(18, at(-5))).toBe(20)
    })

    it('a board read after the players never counts anything twice', async () => {
      expect(await load(30, at(10))).toBe(20)
    })
  })

  it('points it cannot read leave the outlook as it was before kickoff', async () => {
    live()
    const { prisma } = await import('@/lib/prisma')
    vi.mocked(prisma.leaguePlayerWeeklyScore.findMany).mockRejectedValueOnce(new Error('timeout'))
    vi.mocked(prisma.roster.findMany).mockResolvedValueOnce([{ id: 'R1', platformUserId: 'u1', playerData: { starters: ['allen', 'taylor', 'kittle'] } }] as never)
    expect((await loadImportedSurvivalOutlook('L', 16, ['1']))?.['1']?.remainingProjection).toBe(40)
  })
})

describe('an imported best ball league', () => {
  const BEST_BALL = { sport: 'NFL', season: 2026, platformLeagueId: 'SLEEPER-1', bestBallMode: true, settings: { roster_positions: ['FLEX', 'SUPER_FLEX', 'BN', 'BN'] } }
  const playerData = {
    starters: ['0', '0'], // Sleeper fills these in only as games finish.
    players: ['allen', 'taylor', 'kittle', 'hurt'],
    reserve: ['hurt'],
    player_metadata: { allen: { position: 'QB', team: 'BUF' }, taylor: { position: 'RB', team: 'IND' }, kittle: { position: 'TE', team: 'SF' }, hurt: { position: 'WR', team: 'BUF' } },
  }
  const load = async (current?: number) => {
    const { prisma } = await import('@/lib/prisma')
    vi.mocked(prisma.league.findUnique).mockResolvedValueOnce(BEST_BALL as never)
    vi.mocked(prisma.roster.findMany).mockResolvedValueOnce([{ id: 'R1', platformUserId: 'u1', playerData }] as never)
    return loadImportedSurvivalOutlook('L', 16, ['1'], new Date(), current == null ? {} : { current: new Map([['1', current]]) })
  }

  it('🛑 empty starter slots are not "done for the week": the whole roster is what is left to play', async () => {
    football()
    h.scores = [{ week: 16, playerId: 'kittle', points: 8 }]
    const o = await load(8)
    // Finish: Allen 24 + Taylor 16 = 40, with 8 on the board. The player on IR never counts.
    expect(o?.['1']).toEqual({ playersLeft: 2, starters: 3, gamesLeft: 2, remainingProjection: 32, partial: false })
    const { prisma } = await import('@/lib/prisma')
    // Imported scores are stored under the provider's league id.
    expect(vi.mocked(prisma.leaguePlayerWeeklyScore.findMany).mock.calls.at(-1)?.[0]).toMatchObject({ where: { leagueId: 'SLEEPER-1', seasonYear: 2026, week: { in: [16] } } })
  })

  it('points on the board with nobody recorded as scoring them: the remainder is unknown, not a guess', async () => {
    football()
    expect((await load(41))?.['1']?.remainingProjection).toBeNull()
  })

  it('a league that stores no lineup slots has no odds', async () => {
    football()
    const { prisma } = await import('@/lib/prisma')
    vi.mocked(prisma.league.findUnique).mockResolvedValueOnce({ ...BEST_BALL, settings: {} } as never)
    expect(await loadImportedSurvivalOutlook('L', 16, ['1'])).toBeNull()
  })
})

describe('a native best ball league', () => {
  it('🛑 reads every player who can count, not the slots the draft left behind', async () => {
    football()
    h.bestBallRows = [
      { rosterId: 'rr1', playerId: 'allen', team: 'BUF', slotType: 'bench', position: 'QB' },
      { rosterId: 'rr1', playerId: 'taylor', team: 'IND', slotType: 'bench', position: 'RB' },
      { rosterId: 'rr1', playerId: 'hurt', team: 'BUF', slotType: 'ir', position: 'WR' },
    ]
    const { prisma } = await import('@/lib/prisma')
    vi.mocked(prisma.league.findUnique).mockResolvedValueOnce({ sport: 'NFL', season: 2026, settings: {}, platform: 'allfantasy', bestBallMode: true, guillotineMode: true } as never)
    const o = await loadSurvivalOutlook('L', 16)
    expect(o?.R1).toEqual({ playersLeft: 2, starters: 2, gamesLeft: 2, remainingProjection: 40, partial: false })
  })
})

describe('native', () => {
  it('keys by league roster id and counts only this week\'s starters', async () => {
    const o = await loadSurvivalOutlook('L', 6)
    expect(Object.keys(o ?? {}).sort()).toEqual(['R1', 'R2'])
    // p2 is on R1's bench, so only p1 counts.
    expect(o?.R1).toEqual({ playersLeft: 1, starters: 1, gamesLeft: 2, remainingProjection: 40, partial: false })
  })

  it('🛑 a two-week league covers both weeks of the period, with the lineup of the week being played', async () => {
    const { prisma } = await import('@/lib/prisma')
    const { readWeekGames } = await import('@/lib/redraft/weekGames')
    const { loadWeekLineups } = await import('@/lib/redraft/weekLineupSlots')
    vi.mocked(prisma.league.findUnique).mockResolvedValueOnce({ sport: 'NBA', season: 2026, settings: { guillotine_period_weeks: 2 } } as never)
    vi.mocked(prisma.redraftSeason.findFirst).mockResolvedValueOnce({ id: 'S', season: 2026, currentWeek: 5 } as never)
    vi.mocked(readWeekGames).mockClear()
    const o = await loadSurvivalOutlook('L', 6)
    // Both slates read; the lineup is week 5's, the one being played.
    expect(vi.mocked(readWeekGames).mock.calls.map((c) => (c[1] as { week: number }).week)).toEqual([5, 6])
    expect(vi.mocked(loadWeekLineups).mock.calls.at(-1)?.[1]).toMatchObject({ week: 5 })
    // p1 (BOS): 3 games a week, 2 left in each read → 4 of 6; projected 60 a week → 120 × 4/6 = 80.
    expect(o?.R1).toEqual({ playersLeft: 1, starters: 1, gamesLeft: 4, remainingProjection: 80, partial: false })
  })
})
