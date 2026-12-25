// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { classifyCollegeWeek, completeCollegeBox, sameCollegeName } from '@/lib/redraft/ncaabWeekEvidence'
import { finalizeRedraftWeek } from '@/lib/redraft/weekFinalizer'
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

const date = (d: string) => new Date(d + 'T00:00:00Z')
const window = { start: date('2026-12-06'), end: date('2026-12-13') }
// Inside the week the provider gets to correct its minutes; `settledNow` is the first moment after it.
const now = date('2026-12-19')
const settledNow = date('2026-12-20')
const player = { sport: 'NCAAB', playerId: '77', playerName: 'Sam Guard', team: 'School' }
const game = (day: string, plays = false) => ({
  day, gameId: day.replace(/-/g, '') + (plays ? '-10-11' : '-12-11'),
  homeTeam: 'Other', homeTeamId: '11', awayTeam: plays ? 'School' : 'Third', awayTeamId: plays ? '10' : '12',
  startTime: day + 'T18:30:00Z', status: day === '2026-12-14' ? 'scheduled' : 'final',
})
const result = { homeTeam: 'OTH', awayTeam: 'SCH', homeScore: 65, awayScore: 60, status: 'completed',
  externalId: '20261206-10-11' }
function lines() {
  return Array.from({ length: 10 }, (_, i) => ({
    gameId: result.externalId, gameDate: window.start, playerId: 'uuid-' + i, providerPlayerId: String(i + 1),
    source: 'rolling_insights_live', team: i < 5 ? 'OTH' : 'SCH', opponent: i < 5 ? 'SCH' : 'OTH',
    normalizedStatMap: { stats: { player_id: i + 1, points: i < 5 ? 13 : 12, minutes: 40 } },
  }))
}

function fixture(plays = false) {
  const prefix = 'NCAAB:rischedule:2026:'
  const games = [game('2026-12-05', true), ...Array.from({ length: 7 }, (_, i) =>
    game('2026-12-' + String(i + 6).padStart(2, '0'), plays && i === 0)), game('2026-12-14', true)]
  const cache = games.map(g => ({ cacheKey: prefix + g.day, data: { games: [g] } }))
  const meta = { cacheKey: prefix + 'meta', data: { syncedAt: '2026-12-14T07:00:00Z' } }
  const registry = { id: 'uuid', canonicalName: 'Sam Guard', currentTeam: 'SCHOOL', rollingInsightsId: '77' }
  const db = {
    sportsDataCache: { findMany: vi.fn().mockImplementation(async ({ where }) =>
      [...cache, meta].filter(row => where.cacheKey.in.includes(row.cacheKey))), findUnique: vi.fn().mockResolvedValue(meta) },
    sportsPlayer: { findMany: vi.fn().mockResolvedValue([{ externalId: '77', team: 'School', teamId: '10', name: 'Sam Guard' }]) },
    playerIdentityMap: { findMany: vi.fn().mockResolvedValue([registry]) },
    playerGameStat: { findMany: vi.fn().mockResolvedValue(plays ? lines() : []) },
    sportsGame: { findMany: vi.fn().mockResolvedValue(plays ? [result] : []) },
  }
  const run = (at = now) => classifyCollegeWeek(db as never, 2026, window, [player], at)
  return { db, run, cache, meta, games, registry }
}

describe('college basketball week evidence', () => {
  it('requires a complete week and the same school on each side of a break', async () => {
    const { run, db, cache, meta } = fixture()
    expect((await run()).counts).toEqual({ offWeek: 1, noAppearance: 0, held: 0 })
    for (const index of [0, 3, 8]) {
      db.sportsDataCache.findMany.mockResolvedValueOnce([...cache.filter((_, i) => i !== index), meta])
      expect((await run()).counts.held).toBe(1)
    }
    meta.data.syncedAt = '2026-12-10T00:00:00Z'
    expect((await run()).counts.held).toBe(1)
  })

  it('rejects unknown identities, conflicting team or name evidence and unlisted results', async () => {
    const { run, db, registry } = fixture()
    for (const rows of [[], [registry, registry], [{ ...registry, currentTeam: 'Other' }],
      [{ ...registry, canonicalName: 'Someone Else' }]]) {
      db.playerIdentityMap.findMany.mockResolvedValueOnce(rows)
      expect((await run()).counts.held).toBe(1)
    }
    db.sportsPlayer.findMany.mockResolvedValueOnce([])
    expect((await run()).counts.held).toBe(1)
    db.sportsGame.findMany.mockResolvedValueOnce([result])
    expect((await run()).counts.held).toBe(1)
    db.playerGameStat.findMany.mockResolvedValueOnce([{ ...lines()[0], providerPlayerId: '77' }])
    expect((await run()).counts.held).toBe(1)
  })

  it('releases a player whose own team box is whole, whatever the opponent box rounds to', async () => {
    const { run, db } = fixture(true)
    // Production 2026-12-09: Utah State's rounded minutes came to 201 against a perfect BYU box.
    const rounded = lines()
    rounded[0].normalizedStatMap.stats.minutes++
    db.playerGameStat.findMany.mockResolvedValueOnce(rounded)
    expect((await run()).counts).toEqual({ offWeek: 0, noAppearance: 1, held: 0 })
    // The same slip in his own team's box could be a missing player, so it still holds him.
    const own = lines()
    own[5].normalizedStatMap.stats.minutes--
    db.playerGameStat.findMany.mockResolvedValueOnce(own)
    expect((await run()).counts.held).toBe(1)
  })

  it('stops waiting for a nearly whole own box seven days after the week ends', async () => {
    const { run, db } = fixture(true)
    const own = lines()
    own[5].normalizedStatMap.stats.minutes--
    db.playerGameStat.findMany.mockResolvedValue(own)
    expect((await run(new Date(settledNow.getTime() - 1))).counts.held).toBe(1)
    expect((await run(settledNow)).counts).toEqual({ offWeek: 0, noAppearance: 1, held: 0 })
    // Points that do not add up are a missing player at any age.
    own[5].normalizedStatMap.stats.points--
    expect((await run(date('2027-01-20'))).counts.held).toBe(1)
  })

  it('accepts only rounding-sized minute gaps once settled', () => {
    const settled = (minutes: number[], change?: (rows: ReturnType<typeof lines>) => void) => {
      const rows = lines()
      minutes.forEach((m, i) => { rows[5 + i].normalizedStatMap.stats.minutes = m })
      change?.(rows)
      return completeCollegeBox(result, rows, 'away', true)
    }
    expect(settled([36])).toBe(true)
    expect(settled([44])).toBe(true)
    expect(settled([35])).toBe(false)
    expect(settled([34])).toBe(false)
    // A teammate listed with no minutes counts as none.
    const blank = (points: number) => (rows: ReturnType<typeof lines>) => {
      rows.push({ ...rows[5], providerPlayerId: '99', normalizedStatMap: { stats: { player_id: 99, points } } } as never)
    }
    expect(settled([], blank(0))).toBe(true)
    expect(settled([], blank(2))).toBe(false)
    // An overtime opponent still shows a 200-minute box is missing somebody.
    expect(settled([], rows => { rows.slice(0, 5).forEach(row => { row.normalizedStatMap.stats.minutes = 45 }) })).toBe(false)
  })

  it('requires every team game to be final with both sides accounted for', async () => {
    const { run, db, games } = fixture(true)
    expect((await run()).counts.noAppearance).toBe(1)
    db.playerGameStat.findMany.mockResolvedValueOnce(lines().slice(1))
    expect((await run()).counts.held).toBe(1)
    db.playerGameStat.findMany.mockResolvedValueOnce(lines().map(l => ({ ...l, gameDate: date('2026-12-07') })))
    expect((await run()).counts.held).toBe(1)
    Object.assign(games[2], game('2026-12-07', true))
    expect((await run()).counts.held).toBe(1)
  })

  it('does not infer completeness from scores alone', () => {
    expect(completeCollegeBox(result, lines(), 'home')).toBe(true)
    expect(completeCollegeBox(result, lines(), 'away')).toBe(true)
    for (const change of [{ status: 'live' }, { homeScore: null }, { awayScore: 58 }]) {
      expect(completeCollegeBox({ ...result, ...change }, lines(), 'away')).toBe(false)
    }
    const short = lines()
    short[0].normalizedStatMap.stats.minutes--
    expect(completeCollegeBox(result, short, 'home')).toBe(false)
    expect(completeCollegeBox(result, [...lines(), lines()[0]], 'home')).toBe(false)
    expect(completeCollegeBox(result, [...lines(), lines()[0]], 'away')).toBe(false)
  })

  it('judges one team by its own box, and asks the opponent only how long the game was', () => {
    const box = (change: (rows: ReturnType<typeof lines>) => void) => {
      const rows = lines()
      change(rows)
      return [completeCollegeBox(result, rows, 'home'), completeCollegeBox(result, rows, 'away')]
    }
    expect(box(rows => { rows[0].normalizedStatMap.stats.minutes++ })).toEqual([false, true])
    // Production 2026-12-08: one Arizona State player carried no minutes against a perfect Mercer box.
    expect(box(rows => {
      rows.push({ ...rows[0], providerPlayerId: '99', normalizedStatMap: { stats: { player_id: 99, points: 0 } } } as never)
    })).toEqual([false, true])
    // The home side played overtime, so a 200-minute away box is missing somebody.
    expect(box(rows => { rows.slice(0, 5).forEach(row => { row.normalizedStatMap.stats.minutes = 45 }) })).toEqual([false, false])
    // No opponent box at all: the length of the game is unknown.
    expect(box(rows => { rows.splice(0, 5) })).toEqual([false, false])
  })

  it('counts points from made shots when the listed points are wrong, never a mix of the two', () => {
    // Production 2026-12-19: Arizona's box listed 80 for a final of 81, one made two carrying 1 point.
    const rows = (shots = true) => lines().map(row => {
      const { points } = row.normalizedStatMap.stats
      return { ...row, normalizedStatMap: { stats: { ...row.normalizedStatMap.stats,
        ...(shots ? { two_points_made: (points - points % 2) / 2 - 1, three_points_made: 0, free_throws_made: points % 2 + 2 } : {}) } } }
    })
    const wrong = rows()
    wrong[5].normalizedStatMap.stats.points--
    expect(completeCollegeBox(result, wrong, 'away')).toBe(true)
    // Without shots to count, or with shots that miss the final too, the box is still not whole.
    const blind = rows(false)
    blind[5].normalizedStatMap.stats.points--
    expect(completeCollegeBox(result, blind, 'away')).toBe(false)
    const oneBlind = rows()
    oneBlind[5].normalizedStatMap.stats.points--
    delete (oneBlind[6].normalizedStatMap.stats as Record<string, unknown>).free_throws_made
    expect(completeCollegeBox(result, oneBlind, 'away')).toBe(false)
    const short = rows()
    short[5].normalizedStatMap.stats.points--
    ;(short[5].normalizedStatMap.stats as Record<string, unknown>).two_points_made = 0
    expect(completeCollegeBox(result, short, 'away')).toBe(false)
    // Right points never excuse missing minutes.
    const thin = rows()
    thin[5].normalizedStatMap.stats.points--
    thin[5].normalizedStatMap.stats.minutes = 20
    expect(completeCollegeBox(result, thin, 'away', true)).toBe(false)
  })

  it('judges the current copy of a reissued fixture, not the one it replaced', async () => {
    const reissued = (change: Record<string, unknown> = {}) => {
      const f = fixture(true)
      // Production 2026-12-18: Missouri State at Iowa State was first filed with the sides swapped.
      const old = { ...game('2026-12-06', true), gameId: '20261206-11-10', homeTeam: 'School', homeTeamId: '10',
        awayTeam: 'Other', awayTeamId: '11', status: 'replaced', replacedBy: '20261206-10-11', ...change }
      f.cache[1].data.games.push(old)
      return f
    }
    expect((await reissued().run()).counts).toEqual({ offWeek: 0, noAppearance: 1, held: 0 })
    // The old copy may only be set aside for a current fixture we can see, between the same schools.
    expect((await reissued({ replacedBy: '20270301-10-11' }).run()).counts.held).toBe(1)
    expect((await reissued({ replacedBy: '20261207-12-11' }).run()).counts.held).toBe(1)
    const circular = reissued()
    Object.assign(circular.games[1], { replacedBy: '20261206-11-10' })
    expect((await circular.run()).counts.held).toBe(1)
    // Production 2026-12-19: Butler at Georgia Tech kept its final score under the replaced id only.
    const filed = reissued()
    filed.db.sportsGame.findMany.mockResolvedValue([{ ...result, externalId: '20261206-11-10',
      homeTeam: 'SCH', awayTeam: 'OTH', homeScore: 60, awayScore: 65 }])
    expect((await filed.run()).counts.held).toBe(1)
    filed.db.playerGameStat.findMany.mockResolvedValue(lines().map(l => ({ ...l, gameId: '20261206-11-10' })))
    expect((await filed.run()).counts).toEqual({ offWeek: 0, noAppearance: 1, held: 0 })
    // A game still has to be proved by one copy or the other.
    const partial = reissued()
    partial.db.playerGameStat.findMany.mockResolvedValue(lines().slice(0, 9))
    expect((await partial.run()).counts.held).toBe(1)
  })

  it('treats a game moved out of the week as no game, unless it was played there', async () => {
    const moved = () => {
      const f = fixture()
      f.cache[1].data.games.push({ ...game('2026-12-06', true), status: 'replaced', replacedBy: '20261214-10-11' } as never)
      return f
    }
    expect((await moved().run()).counts).toEqual({ offWeek: 1, noAppearance: 0, held: 0 })
    const played = moved()
    played.db.sportsGame.findMany.mockResolvedValue([result])
    expect((await played.run()).counts.held).toBe(1)
  })

  it('knows one player under two spellings, but not two players', async () => {
    for (const [a, b] of [['Mark Mitchell Jr.', 'MARK MITCHELL'], ['William Berg', 'Will Berg'],
      ["Amal L'Etang", "Amael L'Etang"], ['Sam Guard', 'sam guard']]) expect(sameCollegeName(a, b)).toBe(true)
    for (const [a, b] of [['Mark Mitchell Jr.', 'Mark Mitchell Sr.'], ['Sam Guard II', 'Sam Guard III'],
      ['Sam Guard', 'Tom Guard'], ['Sam Guard', 'Sam Gard'], ['Sam Guard', null], ['', ''], ['Guard', 'Gordon']]) {
      expect(sameCollegeName(a, b)).toBe(false)
    }
    const { run, registry } = fixture()
    registry.canonicalName = 'Samuel Guard Jr.'
    expect((await run()).counts.offWeek).toBe(1)
    registry.canonicalName = 'Tom Guard'
    expect((await run()).counts.held).toBe(1)
  })

  it('holds incomplete boxes even beyond the usual cap and seals proven off weeks only', async () => {
    const { db } = fixture()
    const starters = [player, ...[1, 2, 3, 4].map(n => ({ ...player, playerId: String(n) }))]
    const weekly = { findMany: vi.fn(async () => starters.slice(1)),
      createMany: vi.fn(async () => ({ count: 1 })), updateMany: vi.fn(async () => ({ count: 4 })) }
    const prisma = {
      ...db, playerWeeklyScore: weekly, redraftSeason: { findFirst: async () =>
        ({ id: 's', leagueId: 'l', sport: 'NCAAB', season: 2026 }) },
      league: { findFirst: async () => ({ platform: 'manual' }) },
      redraftMatchup: { findMany: async () => [{ status: 'active', awayRosterId: 'r' }] },
      redraftRoster: { findMany: async () => [{ id: 'r' }] },
      roster: { findMany: async () => [] }, afRosterLineupAssignment: { findMany: async () => [] },
      redraftRosterPlayer: { findMany: async () => starters.map(p => ({ ...p, slotType: 'PG', rosterId: 'r' })) },
    }
    const attempt = (dryRun: boolean) => finalizeRedraftWeek({ seasonId: 's', week: 6, dryRun },
      { prisma: prisma as never, now: () => now, recalculateMatchups: vi.fn() })
    db.sportsGame.findMany.mockResolvedValueOnce([result])
    expect(await attempt(false)).toMatchObject({ finalized: false, collegeEvidence: { held: 1 }, statGapPlayerIds: ['77'] })
    expect(await attempt(true)).toMatchObject({ refusal: null, collegeEvidence: { offWeek: 1 } })
    expect(weekly.createMany).not.toHaveBeenCalled()
    expect(weekly.updateMany).not.toHaveBeenCalled()
    expect(await attempt(false)).toMatchObject({ finalized: true, zeroedPlayerIds: ['77'] })
    expect(weekly.createMany).toHaveBeenCalledWith({ skipDuplicates: true, data: [expect.objectContaining({
      sport: 'NCAAB', week: 6, playerId: '77', fantasyPts: 0, isFinalized: true,
    })] })
  })
})
