/**
 * Player Finder's next game for basketball, hockey, baseball and college basketball (2026-12-30).
 *
 * The bug: every one of these players read "no game on the schedule for DENVER NUGGETS in week 0" while his
 * club had 48 games left on file. Their schedule rows carry week 0, and the loader asked for "his game this
 * week". The rows below are shaped as production writes them: one row PER FEED per game, TheSportsDB with
 * full club names and week 0, espn_live with abbreviations.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type AnyArgs = Record<string, any>

const db = vi.hoisted(() => {
  const empty = () => ({
    findMany: async () => [],
    findFirst: async () => null,
    findUnique: async () => null,
    count: async () => 0,
    aggregate: async () => ({ _max: {} }),
    groupBy: async () => [],
  })
  return new Proxy({} as Record<string, any>, {
    get(target, key: string) {
      if (key === '$queryRaw' || key === '$queryRawUnsafe') return async () => []
      target[key] ??= empty()
      return target[key]
    },
  })
})
const h = vi.hoisted(() => ({ college: vi.fn() }))
vi.mock('@/lib/core-app/playerFinderIdentityBridge', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  identityForFinderPlayer: async () => ({ id: 'identity-1', cfbdId: null }),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/sports-data/riScheduleCache', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  readRiScheduleWindow: h.college,
}))

import type { DailyGameRow } from '@/lib/core-app/dailyNextGames'
import {
  gameFromNextGames,
  isDatedGamesSport,
  NO_CLUB_REASON,
  NO_DATED_GAME_REASON,
  selectFinderNextGames,
} from '@/lib/core-app/finderNextGames'
import { clearPlayerCardCache, getPlayerDetail } from '@/lib/core-app/playerFinder'
import { playerRef } from '@/lib/core-app/playerRef'

const NOW = new Date('2026-12-30T20:00:00.000Z') // Wednesday, 3:00pm ET

function row(over: Partial<DailyGameRow> & { homeTeam: string; awayTeam: string; startTime: Date }): DailyGameRow {
  return { status: 'scheduled', source: 'thesportsdb', fetchedAt: NOW, season: 2026, week: 0, ...over }
}

const DENVER: DailyGameRow[] = [
  row({ homeTeam: 'Denver Nuggets', awayTeam: 'Los Angeles Lakers', startTime: new Date('2026-12-28T02:00:00Z'), status: 'FT' }),
  row({ homeTeam: 'Boston Celtics', awayTeam: 'Denver Nuggets', startTime: new Date('2027-01-01T00:30:00Z') }),
  row({ homeTeam: 'Denver Nuggets', awayTeam: 'Miami Heat', startTime: new Date('2027-01-03T02:00:00Z') }),
  row({ homeTeam: 'Utah Jazz', awayTeam: 'Phoenix Suns', startTime: new Date('2026-12-31T02:00:00Z') }),
]

const pick = (rows: DailyGameRow[], now = NOW, team = 'DENVER NUGGETS', sport = 'NBA') =>
  selectFinderNextGames(rows, { sport, team, now })

describe('which sports are looked up by date', () => {
  it('basketball, hockey, baseball and college basketball; never football, and never soccer', () => {
    expect(['NBA', 'NHL', 'MLB', 'NCAAB', 'nba'].map(isDatedGamesSport)).toEqual([true, true, true, true, true])
    // A soccer player's row carries a club NUMBER, so his game could only be guessed at.
    expect(['NFL', 'NCAAF', 'SOCCER', '', null].map(isDatedGamesSport)).toEqual([false, false, false, false, false])
  })
})

describe('selectFinderNextGames', () => {
  it('lists his club’s games by date, home and away, and nobody else’s', () => {
    const next = pick(DENVER)!
    expect(next.live).toBeNull()
    expect(next.games).toEqual([
      { startTime: '2027-01-01T00:30:00.000Z', opponent: 'BOS', home: false },
      { startTime: '2027-01-03T02:00:00.000Z', opponent: 'MIA', home: true },
    ])
  })

  it('keeps the game on screen while it is being played', () => {
    const during = new Date('2027-01-01T01:45:00Z')
    const next = pick(DENVER, during)!
    expect(next.live).toEqual({ startTime: '2027-01-01T00:30:00.000Z', opponent: 'BOS', home: false })
    expect(next.games.map((g) => g.opponent)).toEqual(['MIA'])
  })

  it('is over as soon as any feed says so, though another still says scheduled', () => {
    const during = new Date('2027-01-01T03:00:00Z')
    const rows = [...DENVER, row({ homeTeam: 'BOS', awayTeam: 'DEN', startTime: new Date('2027-01-01T00:40:00Z'), source: 'espn_live', status: 'final', fetchedAt: during })]
    expect(pick(rows, during)!.live).toBeNull()
  })

  it('is over after four hours even when no feed ever wrote a final', () => {
    expect(pick(DENVER, new Date('2027-01-01T04:29:00Z'))!.live).not.toBeNull()
    expect(pick(DENVER, new Date('2027-01-01T04:31:00Z'))!.live).toBeNull()
  })

  it('a postponed game is neither on now nor next', () => {
    const rows = DENVER.map((r) => (r.homeTeam === 'Boston Celtics' ? { ...r, status: 'Postponed' } : r))
    expect(pick(rows, new Date('2027-01-01T01:45:00Z'))!.live).toBeNull()
    expect(pick(rows)!.games.map((g) => g.opponent)).toEqual(['MIA'])
  })

  it('a doubleheader’s first final does not end the second game', () => {
    const rows = [
      row({ homeTeam: 'New York Yankees', awayTeam: 'Boston Red Sox', startTime: new Date('2026-07-04T17:00:00Z'), status: 'FT' }),
      row({ homeTeam: 'New York Yankees', awayTeam: 'Boston Red Sox', startTime: new Date('2026-07-04T21:00:00Z') }),
    ]
    const next = pick(rows, new Date('2026-07-04T21:30:00Z'), 'New York Yankees', 'MLB')!
    expect(next.live?.startTime).toBe('2026-07-04T21:00:00.000Z')
  })

  it('no club, no games: null rather than somebody else’s', () => {
    expect(pick(DENVER, NOW, '')).toBeNull()
  })
})

describe('gameFromNextGames', () => {
  it('is the game on now, else the next one, else says none is on file', () => {
    const during = new Date('2027-01-01T01:45:00Z')
    const of = (rows: DailyGameRow[], now: Date) => gameFromNextGames({ available: true, data: pick(rows, now)! }, null)
    expect(of(DENVER, NOW)).toMatchObject({ available: true, data: { opponent: 'BOS', home: false, kickoff: '2027-01-01T00:30:00.000Z' } })
    expect(of(DENVER, during)).toMatchObject({ available: true, data: { opponent: 'BOS' } })
    expect(of([], NOW)).toEqual({ available: false, reason: NO_DATED_GAME_REASON })
  })
})

describe('getPlayerDetail for a sport that plays by date', () => {
  const PLAYERS = [
    { sport: 'NBA', externalId: '15', source: 'rolling_insights', name: 'Nikola Jokic', position: 'C', team: 'DENVER NUGGETS' },
    { sport: 'NBA', externalId: '16', source: 'rolling_insights', name: 'No Club', position: 'C', team: null },
    { sport: 'NCAAB', externalId: '17', source: 'rolling_insights', name: 'Some Guard', position: 'G', team: 'University of Nebraska-Lincoln' },
    { sport: 'NFL', externalId: '18', source: 'rolling_insights', name: 'Some Receiver', position: 'WR', team: 'Buffalo Bills' },
  ].map((r) => ({ sleeperId: null, fetchedAt: NOW, imageUrl: null, number: null, height: null, weight: null, age: null, college: null, ...r }))

  const reads: AnyArgs[] = []

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    clearPlayerCardCache()
    reads.length = 0
    h.college.mockReset()
    const find = (where: AnyArgs) => PLAYERS.filter((r) => r.externalId === where.externalId)
    db.sportsPlayer.findMany = vi.fn(async ({ where }: AnyArgs) => find(where))
    db.sportsPlayer.findFirst = vi.fn(async ({ where }: AnyArgs) => find(where)[0] ?? null)
    db.sportsGame.findMany = vi.fn(async (args: AnyArgs) => {
      reads.push(args.where)
      return args.where.sport === 'NBA' ? DENVER : []
    })
    return () => vi.useRealTimers()
  })

  it('gives a basketball player his real next game, not “no game in week 0”', async () => {
    const d = await getPlayerDetail(playerRef('NBA', '15', 'rolling_insights'), [], null)
    expect(d?.game).toMatchObject({ available: true, data: { opponent: 'BOS', home: false, kickoff: '2027-01-01T00:30:00.000Z' } })
    expect(d?.nextGames).toMatchObject({ available: true, data: { games: [{ opponent: 'BOS' }, { opponent: 'MIA' }] } })
  })

  it('asks for the games around today, never for a week', async () => {
    await getPlayerDetail(playerRef('NBA', '15', 'rolling_insights'), [], null)
    const slate = reads.filter((w) => w.sport === 'NBA' && w.startTime)
    expect(slate).toHaveLength(1)
    expect(reads.some((w) => 'week' in w)).toBe(false)
  })

  it('says why when we hold no club for him', async () => {
    const d = await getPlayerDetail(playerRef('NBA', '16', 'rolling_insights'), [], null)
    expect(d?.nextGames).toEqual({ available: false, reason: NO_CLUB_REASON })
    expect(d?.game).toEqual({ available: false, reason: NO_CLUB_REASON })
  })

  it('reads college basketball from the season schedule we keep, matched on the school’s own name', async () => {
    h.college.mockResolvedValue([
      { homeTeam: 'University of Nebraska-Lincoln', awayTeam: 'Creighton University', startTime: '2027-01-02T19:00:00.000Z', status: 'scheduled' },
      { homeTeam: 'University of Nebraska Omaha', awayTeam: 'Drake University', startTime: '2027-01-01T19:00:00.000Z', status: 'scheduled' },
      { homeTeam: 'University of Nebraska-Lincoln', awayTeam: 'Moved Game', startTime: '2026-12-31T19:00:00.000Z', status: 'scheduled', replacedBy: 'x' },
    ])
    const d = await getPlayerDetail(playerRef('NCAAB', '17', 'rolling_insights'), [], null)
    expect(d?.nextGames).toMatchObject({ available: true, data: { games: [{ opponent: 'Creighton', home: true }] } })
    // Named for the year it starts in: December and January are both the 2026 season.
    expect(h.college.mock.calls[0]![1]).toMatchObject({ sport: 'NCAAB', season: 2026 })
  })

  it('shows the projection calculated last, not the one with the highest season number', async () => {
    // Production, 2026-12-30: a run in October named the season 2027 and nothing refreshed those rows since.
    const stored = [
      { season: 2027, computedAt: new Date('2026-10-18T16:01:57Z'), afProjection: 19.13 },
      { season: 2026, computedAt: new Date('2026-12-30T07:51:09Z'), afProjection: 17.56 },
    ]
    db.aFProjectionSnapshot.findFirst = vi.fn(async ({ orderBy }: AnyArgs) => {
      const order = (Array.isArray(orderBy) ? orderBy : [orderBy]).map((o: AnyArgs) => Object.keys(o)[0]!)
      return [...stored].sort((a: AnyArgs, b: AnyArgs) => order.map((k: string) => Number(b[k]) - Number(a[k])).find((d: number) => d !== 0) ?? 0)[0]
    })
    const d = await getPlayerDetail(playerRef('NBA', '15', 'rolling_insights'), [], null)
    expect(d?.afBaseline).toEqual({ available: true, data: { pointsPerGame: 17.56, season: 2026 } })
  })

  it('leaves a football player on the week path, with no dated games', async () => {
    const d = await getPlayerDetail(playerRef('NFL', '18', 'rolling_insights'), [], null)
    expect(d).not.toHaveProperty('nextGames')
  })
})
