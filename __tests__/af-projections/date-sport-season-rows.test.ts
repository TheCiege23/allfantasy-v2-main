/**
 * The season rows the projection writer stores for the sports played by date: no impossible stat line gets in,
 * a player whose only line was one loses the row he had, the season is never named a year ahead, and the
 * rest-of-season total counts the games his club really has left.
 *
 * Driven through a small in-memory store, so the upserts and the removal act on the same rows. No database.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Line = { playerId: string; season: string; source: string; stats: unknown }
type Snap = { playerId: string; sport: string; season: number; week: number | null; [key: string]: any }

const db = vi.hoisted(() => ({
  lines: [] as Line[],
  snaps: new Map<string, Snap>(),
  /** The last game still to play, and the season number its feed gave it. */
  lastGame: null as { startTime: Date; season: number } | null,
  gameQueries: [] as any[],
  teams: {} as Record<string, string | null>,
}))
const schedule = vi.hoisted(() => ({ games: new Map<string, { remainingGames: number | null }>(), asked: [] as any[], fails: false }))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    fantasyStatLine: {
      findFirst: vi.fn(async ({ where }: any) => {
        const seasons = db.lines.map((l) => l.season).filter((s) => where.season?.lt == null || s < where.season.lt)
        return seasons.length ? { season: seasons.sort().at(-1) } : null
      }),
      findMany: vi.fn(async ({ where }: any) => db.lines.filter((l) => l.season === where.season)),
    },
    playerGameStat: { findMany: vi.fn(async () => []) },
    depthChart: { findMany: vi.fn(async () => []) },
    sportsInjury: { findMany: vi.fn(async () => []) },
    playerIdentityMap: {
      findMany: vi.fn(async () => Object.entries(db.teams).map(([id, currentTeam]) => ({ id, sleeperId: null, currentTeam }))),
    },
    aFProjectionSnapshot: {
      upsert: vi.fn(async ({ where, create }: any) => { db.snaps.set(where.snapshotLookupKey, create) }),
      deleteMany: vi.fn(async ({ where }: any) => {
        let count = 0
        for (const [key, row] of db.snaps) {
          if (row.sport === where.sport && row.week === where.week && row.season >= where.season.gte && where.playerId.in.includes(row.playerId)) {
            db.snaps.delete(key)
            count++
          }
        }
        return { count }
      }),
    },
    sportsGame: {
      aggregate: vi.fn(async (args: any) => {
        db.gameQueries.push(args)
        const max: Record<string, unknown> = {}
        for (const field of Object.keys(args._max)) max[field] = db.lastGame ? (db.lastGame as any)[field] : null
        return { _max: max }
      }),
    },
  },
}))

vi.mock('@/lib/af-projections/leagueProjectionSchedule', async (original) => ({
  ...(await original<typeof import('@/lib/af-projections/leagueProjectionSchedule')>()),
  loadProjectionSchedule: vi.fn(async (args: any) => {
    schedule.asked.push(args)
    if (schedule.fails) throw new Error('schedule unavailable')
    return schedule.games
  }),
}))

import { projectionTeamKey } from '@/lib/af-projections/leagueProjectionSchedule'
import { MAX_IMPOSSIBLE_ROWS_REMOVED, writeAfProjectionSnapshots } from '@/lib/af-projections/writeAfProjectionSnapshots'

const NOW = new Date('2026-12-30T17:00:00Z')

const line = (playerId: string, season: number, team: string, position: string, regular: Record<string, unknown>): Line => ({
  playerId, season: String(season), source: 'rolling_insights',
  stats: { riTeam: team, riPlayerName: playerId, position, regular_season: regular },
})
/** A hockey skater's season: per-game minutes, goals, assists and shots. */
const skater = (id: string, season: number, games: number, minutes: number, goals = 0.4, team = 'Edmonton Oilers') =>
  line(id, season, team, 'C', {
    games_played: games, time_on_ice: minutes * 60 * games, goals: goals * games, assists: 0.6 * games, shots_on_goal: 3 * games,
  })
const goalie = (id: string, season: number, games: number, team = 'Ottawa Senators') =>
  line(id, season, team, 'G', { games_played: games, time_on_ice: 60 * 60 * games, saves: 27 * games, shots_against: 30 * games, goals_allowed: 3 * games, win: games / 2 })
const hooper = (id: string, season: number, games: number, team = 'Denver Nuggets', extra: Record<string, unknown> = {}): Line => {
  const l = line(id, season, team, 'C', {
    games_played: games, minutes: 34 * 60 * games, points: 27 * games, total_rebounds: 12 * games, assists: 10 * games, steals: games, blocks: games, turnovers: 3 * games,
  })
  Object.assign(l.stats as object, extra)
  return l
}
const clubGames = (sport: string, games: Record<string, number | null>) => {
  schedule.games = new Map(Object.entries(games).map(([club, remainingGames]) => [projectionTeamKey(sport, club)!, { remainingGames }]))
}
const stored = (playerId: string, season = 2026) =>
  [...db.snaps.values()].find((r) => r.playerId === playerId && r.season === season && r.week === null)
const hadRow = (playerId: string, sport: string, season: number) =>
  db.snaps.set(`${playerId}|${season}|w|none`, { playerId, sport, season, week: null, afProjection: 53.7 })

beforeEach(() => {
  db.lines = []
  db.snaps = new Map()
  db.lastGame = { startTime: new Date('2027-04-11T00:00:00Z'), season: 2026 }
  db.gameQueries = []
  db.teams = {}
  schedule.asked = []
  schedule.fails = false
  schedule.games = new Map()
})

describe('stat lines no player could have', () => {
  beforeEach(() => clubGames('NHL', { 'Edmonton Oilers': 43, 'Ottawa Senators': 44 }))

  it('are not projected, and the row such a player had from before is removed', async () => {
    db.lines = [skater('real', 2026, 41, 22), skater('counted-many-times', 2026, 2, 140.7)]
    hadRow('counted-many-times', 'NHL', 2026)
    hadRow('counted-many-times', 'NHL', 2027)

    const result = await writeAfProjectionSnapshots({ sport: 'NHL', now: NOW })

    expect(stored('real')).toBeDefined()
    expect(stored('counted-many-times')).toBeUndefined()
    expect(stored('counted-many-times', 2027)).toBeUndefined()
    expect(result.refusalsByReason).toEqual({ impossible_stat_line: 1 })
    expect(result.impossibleStatLines.count).toBe(1)
    expect(result.impossibleRowsRemoved).toBe(2)
  })

  it('fall back to the player’s other season when that one is real', async () => {
    db.lines = [skater('veteran', 2026, 1, 216.3), skater('veteran', 2025, 60, 18), skater('real', 2026, 41, 22)]
    hadRow('veteran', 'NHL', 2026)

    const result = await writeAfProjectionSnapshots({ sport: 'NHL', now: NOW })

    expect(stored('veteran')?.adjustmentFactors.sourceSeason).toBe(2025)
    expect(stored('veteran')?.afProjection).toBeLessThan(20)
    expect(result.impossibleRowsRemoved).toBe(0)
    expect(result.refusalsByReason).toEqual({})
  })

  it('leave stored rows alone on a dry run, and on a run told which season to read', async () => {
    db.lines = [skater('real', 2026, 41, 22), skater('bad', 2026, 2, 140.7)]
    hadRow('bad', 'NHL', 2026)
    await writeAfProjectionSnapshots({ sport: 'NHL', now: NOW, dryRun: true })
    await writeAfProjectionSnapshots({ sport: 'NHL', now: NOW, sourceSeason: 2026, targetSeason: 2026 })
    expect(stored('bad')?.afProjection).toBe(53.7)
  })

  it('remove nothing when there are too many of them, because then the feed’s unit is what changed', async () => {
    const ids = Array.from({ length: MAX_IMPOSSIBLE_ROWS_REMOVED + 1 }, (_, i) => `p${i}`)
    db.lines = [skater('real', 2026, 41, 22), ...ids.map((id) => skater(id, 2026, 41, 22_000))]
    for (const id of ids) hadRow(id, 'NHL', 2026)

    const result = await writeAfProjectionSnapshots({ sport: 'NHL', now: NOW })

    expect(ids.every((id) => stored(id)?.afProjection === 53.7)).toBe(true)
    expect(result.errors.join(' ')).toMatch(/Check whether the feed changed a unit/)
  })
})

describe('the season a run names', () => {
  beforeEach(() => {
    clubGames('NBA', { 'Denver Nuggets': 51 })
    db.lines = [hooper('jokic', 2026, 31)]
  })

  it('🛑 is this one while it is being played, even when the feed numbers its games by the year they end', async () => {
    // Production, 2026-12-27 and 2026-10-18: a coming game carried 2027 and 9,033 rows were filed under it.
    db.lastGame = { startTime: new Date('2027-04-11T00:00:00Z'), season: 2027 }
    const result = await writeAfProjectionSnapshots({ sport: 'NBA', now: NOW })
    expect(result.targetSeason).toBe(2026)
    expect(stored('jokic', 2026)).toBeDefined()
    expect(stored('jokic', 2027)).toBeUndefined()
  })

  it('is this one when no coming game is on file at all', async () => {
    db.lastGame = null
    expect((await writeAfProjectionSnapshots({ sport: 'NBA', now: NOW })).targetSeason).toBe(2026)
  })

  it('asks for games after the run’s own time, not after the clock’s', async () => {
    await writeAfProjectionSnapshots({ sport: 'NBA', now: NOW })
    expect(db.gameQueries[0].where.startTime.gte).toEqual(NOW)
  })
})

describe('the rest-of-season total', () => {
  it('counts the games each club has left, not football’s 17', async () => {
    clubGames('NBA', { 'Denver Nuggets': 51, 'Los Angeles Lakers': 49 })
    db.lines = [hooper('jokic', 2026, 31), hooper('doncic', 2026, 26, 'Los Angeles Lakers')]
    const result = await writeAfProjectionSnapshots({ sport: 'NBA', now: NOW })

    expect(schedule.asked).toEqual([expect.objectContaining({ sport: 'NBA', season: 2026, week: null, now: NOW })])
    expect(stored('jokic')?.rosWeeksRemaining).toBe(51)
    expect(stored('jokic')?.rosProjection).toBeCloseTo(stored('jokic')!.afProjection * 51, 1)
    expect(stored('doncic')?.rosWeeksRemaining).toBe(49)
    expect(result.withoutRestOfSeason).toBe(0)
  })

  it('is left out, never set to 17 or 0, when the club or the schedule is unknown', async () => {
    clubGames('NBA', { 'Denver Nuggets': null })
    db.lines = [hooper('jokic', 2026, 31), hooper('no-club', 2026, 31, '')]
    const first = await writeAfProjectionSnapshots({ sport: 'NBA', now: NOW })
    for (const id of ['jokic', 'no-club']) {
      expect(stored(id)?.rosProjection).toBeNull()
      expect(stored(id)?.rosWeeksRemaining).toBeNull()
    }
    expect(first.withoutRestOfSeason).toBe(2)

    schedule.fails = true
    const second = await writeAfProjectionSnapshots({ sport: 'NBA', now: NOW })
    expect(second.written).toBe(2)
    expect(stored('jokic')?.rosProjection).toBeNull()
    expect(second.errors.join(' ')).toMatch(/NBA games left could not be read/)
  })

  it('follows a player to his new club when all it has is last season’s line', async () => {
    clubGames('NBA', { 'Denver Nuggets': 51, 'Los Angeles Lakers': 49 })
    db.lines = [hooper('moved', 2025, 70, 'Denver Nuggets'), hooper('playing', 2026, 31)]
    db.teams = { moved: 'Los Angeles Lakers', playing: 'Los Angeles Lakers' }
    await writeAfProjectionSnapshots({ sport: 'NBA', now: NOW })
    expect(stored('moved')?.rosWeeksRemaining).toBe(49)
    expect(stored('playing')?.rosWeeksRemaining).toBe(51)
  })

  it('leaves out a player no club has on its roster', async () => {
    clubGames('NBA', { 'Denver Nuggets': 51 })
    db.lines = [hooper('waived', 2026, 20, 'Denver Nuggets', { verifiedNbaInactiveSince: '2026-12-01' })]
    await writeAfProjectionSnapshots({ sport: 'NBA', now: NOW })
    expect(stored('waived')?.rosProjection).toBeNull()
  })

  it('counts a goalie only for his share of the club’s games', async () => {
    clubGames('NHL', { 'Edmonton Oilers': 40, 'Ottawa Senators': 44 })
    db.lines = [skater('everyday', 2026, 40, 20), goalie('starter', 2026, 24), goalie('backup', 2026, 8)]
    await writeAfProjectionSnapshots({ sport: 'NHL', now: NOW })
    const share = (id: string) => stored(id)!.rosProjection / (stored(id)!.afProjection * 44)
    expect(share('starter')).toBeCloseTo(24 / 40, 2)
    expect(share('backup')).toBeCloseTo(8 / 40, 2)
    expect(stored('starter')?.rosWeeksRemaining).toBe(44)
  })
})

describe('football is untouched', () => {
  it('keeps its week count and never reads a schedule', async () => {
    db.lines = [line('back', 2026, 'Atlanta Falcons', 'RB', { games_played: 15, DK_fantasy_points_per_game: 18 })]
    await writeAfProjectionSnapshots({ sport: 'NFL', now: NOW, targetSeason: 2026, targetWeek: 5, writeWeeklySnapshots: false })
    expect(stored('back')?.rosWeeksRemaining).toBe(13)
    expect(stored('back')?.rosProjection).toBeCloseTo(18 * 13, 5)
    expect(schedule.asked).toEqual([])
  })
})
