/**
 * Lock-In lineups (owner, 2027-01-02: "the 'lock' system that Sleeper uses for NBA"): one game per starting spot per
 * week. It is the daily lineup plus the one-game rule, chosen under the commissioner's Lineups setting.
 *
 * The scorer and the Team tab's day view are driven from the same rows here, for a points league and for a category
 * league. NBA 2026 opens Tuesday 20 Oct, so week 1 is 20–26 Oct.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type AnyArgs = Record<string, any>

const db = vi.hoisted(() => ({
  league: { findFirst: vi.fn(), findUnique: vi.fn() },
  redraftDailyLineup: { findMany: vi.fn() },
  redraftRosterPlayer: { findMany: vi.fn() },
  roster: { findMany: vi.fn(async () => []) },
  afRosterLineupAssignment: { findMany: vi.fn(async () => []) },
  playerDailyScore: { findMany: vi.fn() },
  playerWeeklyScore: { findUnique: vi.fn(), findMany: vi.fn(async () => []) },
  playerWeekGameScore: { findMany: vi.fn() },
  redraftGamesCountChoice: { findMany: vi.fn() },
  sportsGame: { findMany: vi.fn(async () => []) },
  $queryRaw: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/devy/scoringEligibilityEngine', () => ({ leagueUsesDevyEngine: vi.fn(async () => false), calculateOfficialTeamScore: vi.fn() }))
vi.mock('@/lib/c2c/scoringEngine', () => ({ leagueUsesC2CEngine: vi.fn(async () => false), updateC2CMatchupScores: vi.fn() }))
vi.mock('@/lib/events', () => ({ getPlatformEvents: () => ({ emit: vi.fn(async () => undefined) }), EVENT: {} }))
vi.mock('@/lib/sports-evidence/gates', () => ({ isSportsDataEnabled: () => false }))

import { categoryStatLine, categoryTotalsText, categoryValueText, keepStatsTogether } from '@/lib/category-scoring/categoryLine'
import { MLB_FIVE_BY_FIVE } from '@/lib/category-scoring/MlbCategoryRegistry'
import { nativeCategoryScoringContext } from '@/lib/category-scoring/nativeCategoryScoringContext'
import { weekByPlayer } from '@/lib/league/native/weekByPlayer'
import { loadDailyLineupView } from '@/lib/redraft/dailyLineupView'
import { lockInEligibleDays } from '@/lib/redraft/gamesCount'
import { resetGamesCountTablesProbe } from '@/lib/redraft/gamesCountStore'
import { hydrateRedraftLineupLocks } from '@/lib/redraft/lineupLock'
import {
  defaultsToDailyLineups,
  keepLineupModeFields,
  lineupModesForSport,
  readLineupMode,
  weeklyLockForLeague,
  withLineupMode,
} from '@/lib/redraft/lineupModeSwitch'
import { scoreRosterForWeek } from '@/lib/redraft/scoringEngine'

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`)
const LOCK_IN = withLineupMode({}, 'lock_in')
const NBA_9CAT = { scoring_mode: 'h2h_category', category_preset_id: 'nba_9cat', category_record_mode: 'most' }

describe('the three modes', () => {
  it('Lock-In is the daily lineup plus the one-game rule, and reads back as Lock-In', () => {
    expect(LOCK_IN).toEqual({ lineupLockType: 'daily', dailyLineupsEnabled: true, gamesCountMode: 'lock_in' })
    expect(readLineupMode({ sportConfig: LOCK_IN }, 'NBA')).toBe('lock_in')
  })

  it('choosing daily or weekly takes the one-game rule off again', () => {
    for (const mode of ['daily', 'weekly'] as const) {
      const next = withLineupMode(LOCK_IN, mode)
      expect(next.gamesCountMode).toBe('all')
      expect(readLineupMode({ sportConfig: next }, 'NBA')).toBe(mode)
    }
  })

  it('Lock-In replaces a best-N rule; daily and weekly leave best-N alone', () => {
    const bestN = { gamesCountMode: 'best_n', gamesCountBestN: 2 }
    expect(withLineupMode(bestN, 'lock_in')).not.toHaveProperty('gamesCountBestN')
    expect(withLineupMode(bestN, 'daily')).toMatchObject(bestN)
  })

  it('is offered in the NBA, NHL and MLB; college basketball has daily and weekly; football has no choice', () => {
    for (const sport of ['NBA', 'NHL', 'MLB']) expect(lineupModesForSport(sport)).toEqual(['daily', 'weekly', 'lock_in'])
    expect(lineupModesForSport('NCAAB')).toEqual(['daily', 'weekly'])
    expect(lineupModesForSport('NFL')).toEqual([])
  })

  it('a settings blob can neither turn it on nor turn it off', () => {
    const daily = withLineupMode({}, 'daily')
    expect(readLineupMode({ sportConfig: keepLineupModeFields(daily, { ...daily, gamesCountMode: 'lock_in' }, 'NBA') }, 'NBA')).toBe('daily')
    expect(readLineupMode({ sportConfig: keepLineupModeFields(LOCK_IN, { gamesCountMode: 'all', x: 1 }, 'NBA') }, 'NBA')).toBe('lock_in')
  })
})

describe('daily is the default in a category or roto league', () => {
  it('for redraft, keeper and dynasty, in every sport that has them', () => {
    for (const sport of ['NBA', 'NHL', 'MLB']) {
      for (const leagueType of ['redraft', 'keeper', 'dynasty']) {
        for (const scoringMode of ['h2h_category', 'roto']) {
          expect(defaultsToDailyLineups({ sport, leagueType, scoringMode }), `${sport} ${leagueType} ${scoringMode}`).toBe(true)
        }
      }
    }
  })

  it('[control] points dynasty and keeper leagues, and football, are unchanged', () => {
    expect(defaultsToDailyLineups({ sport: 'NBA', leagueType: 'dynasty', scoringMode: 'points' })).toBe(false)
    expect(defaultsToDailyLineups({ sport: 'NBA', leagueType: 'keeper', scoringMode: 'points' })).toBe(false)
    expect(defaultsToDailyLineups({ sport: 'NFL', leagueType: 'redraft', scoringMode: 'points' })).toBe(false)
  })

  it('a category league that leaves daily locks its whole lineup at the week\'s first game', () => {
    const settings = { ...NBA_9CAT, sportConfig: withLineupMode({}, 'daily') }
    expect(withLineupMode(settings.sportConfig, 'weekly', weeklyLockForLeague(settings, 'NBA')).lineupLockType).toBe('first_game_of_week')
    // [control] a points league keeps the per-player lock; a weekly league keeps whatever lock it has.
    expect(weeklyLockForLeague({ scoring_mode: 'points', sportConfig: settings.sportConfig }, 'NBA')).toBeUndefined()
    expect(weeklyLockForLeague({ ...NBA_9CAT, sportConfig: { lineupLockType: 'manual' } }, 'NBA')).toBeUndefined()
  })
})

describe('lockInEligibleDays: one game per starting spot', () => {
  const days = [1, 2, 3, 4, 5, 6, 7]
  const eligible = (started: number[], lockedGameId: string | null = null) =>
    lockInEligibleDays({ days, started: (d) => started.includes(d), lockedGameId })

  it('a starter all week keeps every day', () => expect(eligible(days)).toEqual(days))
  it('swapped out and never put back: nothing', () => expect(eligible([1, 2, 3])).toEqual([]))
  it('swapped out and put back: only the days since', () => expect(eligible([1, 2, 6, 7])).toEqual([6, 7]))
  it('locked in: every day he started stands', () => expect(eligible([1, 2, 3], 'g1')).toEqual([1, 2, 3]))
})

// ── the scorer and the Team tab's day view ──────────────────────────────────

const GAMES: Record<string, Array<[string, AnyArgs, string]>> = {
  curry: [
    ['2026-10-20', { pts: 41, threes: 9, fgm: 14, fga: 24, ftm: 4, fta: 4 }, 'g1'],
    ['2026-10-22', { pts: 12, threes: 2, fgm: 4, fga: 15, ftm: 2, fta: 2 }, 'g2'],
  ],
  jokic: [
    ['2026-10-21', { pts: 30, reb: 14, ast: 11, to: 3, fgm: 12, fga: 18, ftm: 6, fta: 8 }, 'g3'],
    ['2026-10-24', { pts: 20, reb: 9, ast: 7, to: 5, fgm: 8, fga: 17, ftm: 4, fta: 4 }, 'g4'],
  ],
}

function roster(slots: Record<string, string>) {
  return Object.entries(slots).map(([playerId, slotType]) => ({
    id: playerId, rosterId: 'r1', playerId, playerName: playerId, position: playerId === 'curry' ? 'PG' : 'C', sport: 'NBA', slotType,
    addedAt: new Date('2026-10-01T12:00:00Z'), droppedAt: null,
  }))
}

function arrange(settings: AnyArgs, opts: { slots?: Record<string, string>; daily?: Array<[string, string, string]>; locks?: Record<string, string> } = {}) {
  const rows = roster(opts.slots ?? { curry: 'PG', jokic: 'C' })
  db.league.findFirst.mockResolvedValue({ sport: 'NBA', settings })
  db.league.findUnique.mockResolvedValue({ sport: 'NBA', settings })
  db.redraftRosterPlayer.findMany.mockImplementation(async ({ where }: AnyArgs) => (where.playerId ? [] : rows))
  db.redraftDailyLineup.findMany.mockResolvedValue((opts.daily ?? []).map(([playerId, d, slotType]) => ({ rosterId: 'r1', playerId, scoringDay: day(d), slotType })))
  db.playerDailyScore.findMany.mockResolvedValue(
    Object.entries(GAMES).flatMap(([playerId, games]) => games.map(([d, stats]) => ({ playerId, scoringDay: day(d), stats, isFinalized: true }))),
  )
  db.playerWeeklyScore.findUnique.mockResolvedValue({ isFinalized: true })
  db.playerWeekGameScore.findMany.mockImplementation(async ({ where }: AnyArgs) =>
    where.playerId.in.flatMap((playerId: string) =>
      (GAMES[playerId] ?? []).map(([d, stats, gameId]) => ({ playerId, gameId, gameDay: day(d), startTime: null, stats })),
    ),
  )
  db.redraftGamesCountChoice.findMany.mockResolvedValue(
    Object.entries(opts.locks ?? {}).map(([playerId, lockedGameId]) => ({ rosterId: 'r1', playerId, pickedGameIds: [], lockedGameId })),
  )
}

const score = () => scoreRosterForWeek({ leagueId: 'L1', rosterId: 'r1', week: 1, seasonYear: 2026 })
const view = async () =>
  (await loadDailyLineupView(db as never, { leagueId: 'L1', redraftRosterId: 'r1', season: 2026, week: 1, now: new Date('2026-10-25T16:00:00Z') }))!

beforeEach(() => {
  vi.clearAllMocks()
  resetGamesCountTablesProbe()
  db.$queryRaw.mockResolvedValue([{ ok: true }])
})

describe('a Lock-In points league', () => {
  it('the Team tab shows the matchup\'s own number, and marks only the game that counts', async () => {
    arrange({ sportConfig: LOCK_IN }, { locks: { curry: 'g1' } })
    const [matchup, v] = [await score(), await view()]
    expect(v.weekPoints).toBeGreaterThan(0)
    expect(v.weekPoints).toBe(matchup.points)
    const counted = v.days.flatMap((d) => (d.startedIds ?? []).map((id) => `${id} ${d.day}`))
    // Curry's locked Tuesday game; Jokic was never locked, so his last one.
    expect(counted).toEqual(['curry 2026-10-20', 'jokic 2026-10-24'])
    expect(v.categories).toBeUndefined()
    expect(v.lockIn).toBe(true)
  })

  it('[control] the same rows in a daily league count every start', async () => {
    arrange({ sportConfig: withLineupMode({}, 'daily') })
    const v = await view()
    expect(v.days.flatMap((d) => d.startedIds ?? [])).toHaveLength(4)
    expect(v).not.toHaveProperty('lockIn')
    expect(v.weekPoints).toBe((await score()).points)
  })

  it('a starter swapped out before he was locked in counts for nothing; his replacement takes the spot', async () => {
    arrange({ sportConfig: LOCK_IN }, {
      slots: { curry: 'bench', jokic: 'C' },
      daily: [
        ['curry', '2026-10-20', 'C'], ['jokic', '2026-10-20', 'bench'],
        ['curry', '2026-10-23', 'bench'], ['jokic', '2026-10-23', 'C'],
      ],
    })
    const [matchup, v] = [await score(), await view()]
    expect(v.days.flatMap((d) => d.startedIds ?? [])).toEqual(['jokic'])
    expect(v.weekPoints).toBe(matchup.points)
  })

  it('a start that did not count is dimmed on the Team tab, and is not called a bench game', async () => {
    arrange({ sportConfig: LOCK_IN }, { locks: { curry: 'g1' } })
    const curry = weekByPlayer(await view())!.rows.find((r) => r.playerId === 'curry')!
    expect(curry.cells[2]).toMatchObject({ counted: false, started: true })
    expect(curry.cells[2]!.pts).toBeGreaterThan(0)
    expect(curry.bench).toBe(0)
  })
})

describe('a category league with daily and Lock-In lineups', () => {
  it('daily: every started game goes into the team\'s category totals, and the day view prints them', async () => {
    arrange({ ...NBA_9CAT, sportConfig: withLineupMode({}, 'daily') })
    const [matchup, v] = [await score(), await view()]
    expect(matchup.statTotals).toMatchObject({ pts: 103, reb: 23, threes: 11 })
    const week = Object.fromEntries(v.categories!.map((c) => [c.label, c.value]))
    expect(week).toMatchObject({ PTS: '103', REB: '23', '3PM': '11' })
    // 38 of 74 from the field, added up before dividing.
    expect(week['FG%']).toBe('.514')
    expect(v.days[0]!.lines!.curry).toContain('41 PTS')
  })

  it('Lock-In: only the one counted game per starter reaches the category totals', async () => {
    arrange({ ...NBA_9CAT, sportConfig: LOCK_IN }, { locks: { curry: 'g1' } })
    const [matchup, v] = [await score(), await view()]
    expect(matchup.statTotals).toMatchObject({ pts: 61, reb: 9, threes: 9 })
    expect(Object.fromEntries(v.categories!.map((c) => [c.label, c.value]))).toMatchObject({ PTS: '61', REB: '9', '3PM': '9' })
  })
})

describe('a locked-in player keeps his spot until the week ends', () => {
  const games = [{ homeTeam: 'Golden State Warriors', awayTeam: 'Denver Nuggets', startTime: new Date('2026-10-20T23:30:00Z'), status: 'FT', source: 'thesportsdb', fetchedAt: new Date('2026-10-01T06:00:00Z'), season: 2026, week: 500 }]
  const locks = async (sportConfig: unknown, chosen: string[]) => {
    const findMany = vi.fn(async () => chosen.map((playerId) => ({ rosterId: 'r1', playerId })))
    const { players } = await hydrateRedraftLineupLocks({ sportsGame: { findMany: async () => games }, redraftGamesCountChoice: { findMany } } as never, {
      sport: 'NBA', season: 2026, week: 1, rosterId: 'r1', leagueSettings: { sportConfig },
      players: [{ playerId: 'curry', team: 'Golden State Warriors' }, { playerId: 'jokic', team: 'Denver Nuggets' }],
      now: new Date('2026-10-22T15:00:00Z'), // two days after the game: nobody is locked by the clock
    })
    return { locked: players.filter((p) => p.isLocked).map((p) => p.playerId), findMany }
  }

  it('the day after, only the player whose game was locked in is still locked', async () => {
    expect((await locks(LOCK_IN, ['curry'])).locked).toEqual(['curry'])
  })

  it('[control] a daily league never reads the locks table', async () => {
    const r = await locks(withLineupMode({}, 'daily'), ['curry'])
    expect(r.locked).toEqual([])
    expect(r.findMany).not.toHaveBeenCalled()
  })
})

describe('a game in the league\'s own categories', () => {
  const nba = nativeCategoryScoringContext(NBA_9CAT, 'NBA')!.categories
  it('reads as people write a box score, without the zeroes', () => {
    const line = categoryStatLine({ pts: 24, reb: 8, ast: 0, stl: 2, blk: 0, to: 0, threes: 3, fgm: 9, fga: 17, ftm: 0, fta: 0 }, nba)
    expect(line).toContain('24 PTS')
    expect(line).toContain('.529 FG%')
    expect(line).not.toMatch(/AST|BLK|TO|FT%/)
  })

  it('breaks between stats, never between a number and its label', () => {
    expect(keepStatsTogether('24 PTS · .529 FG%')).toBe('24\u00a0PTS · .529\u00a0FG%')
  })

  it('baseball: averages lose their leading zero, ERA and WHIP keep two decimals, and a hitter has no ERA', () => {
    expect(categoryStatLine({ r: 1, hr: 1, rbi: 3, h: 2, ab: 4 }, MLB_FIVE_BY_FIVE)).toBe('1 R · 1 HR · 3 RBI · .500 AVG')
    expect(categoryStatLine({ w: 1, so: 9, outs: 18, er: 2, p_h: 5, p_bb: 1 }, MLB_FIVE_BY_FIVE)).toBe('1 W · 9 K · 3.00 ERA · 1.00 WHIP')
    const avg = MLB_FIVE_BY_FIVE.find((c) => c.id === 'avg')!
    expect(categoryValueText(1, avg)).toBe('1.000')
    expect(categoryTotalsText({}, MLB_FIVE_BY_FIVE).find((c) => c.label === 'ERA')!.value).toBe('—')
  })
})
