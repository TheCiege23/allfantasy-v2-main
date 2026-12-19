import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  rankings: [] as unknown[],
  league: null as Record<string, unknown> | null,
  rewritten: null as Record<string, unknown> | null,
  saved: null as Record<string, unknown> | null,
  cache: null as { data: unknown } | null,
  cells: [] as unknown[],
  graded: 0, conflict: false, corrupt: false,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: async () => [],
    rankingsSnapshot: { findMany: async () => db.rankings },
    league: { findFirst: async () => db.league },
    legacyLeague: { findFirst: async () => null },
    weeklyMatchup: { findMany: async () => [] },
    seasonForecastSnapshot: { upsert: async ({ create, update }: { create: Record<string, unknown>; update: Record<string, unknown> }) => { db.saved = create; db.rewritten = update; return { id: 's1' } } },
    sportsDataCache: { findUnique: async () => db.cache },
    $transaction: async (run: (tx: unknown) => Promise<void>) => {
      let pending = db.conflict ? { data: {} } : db.cache
      await run({ sportsDataCache: {
        findUnique: async () => pending,
        upsert: async ({ create }: { create: { data: unknown } }) => {
          pending = { data: db.corrupt ? {} : JSON.parse(JSON.stringify(create.data)) }
        },
      } })
      db.cache = pending
    },

  },
}))

vi.mock('@/lib/season-forecast/accuracyInputs', () => ({
  readAccuracyInputs: async () => {
    db.graded += 1
    return { finished: [14], cells: db.cells.map(c => ({
      ...(c as object), model: 'example', format: 'dynasty', metric: 'playoff', absoluteError: 0,
    })) }
  },
}))
vi.mock('@/lib/season-forecast/tradeAccuracy', () => ({ readTradeAccuracy: async () => ({ byLetter: [], completed: 0 }) }))

import { bracketSlots, calculateChampionshipOdds } from '@/lib/season-forecast/ChampionshipOddsCalculator'
import { firstRoundByes, leaguePlayoffShape } from '@/lib/season-forecast/playoffShape'
import { runSeasonForecast } from '@/lib/season-forecast/SeasonForecastEngine'
import { drawTeamStrengths, runOneSimulation } from '@/lib/season-forecast/StandingsProjectionCalculator'
import { gradeSeasonForecasts, summarizeForecastGrades, type ForecastGradeCell } from '@/lib/season-forecast/forecastAccuracy'
import { wasScoredTooEarly, type ProjectionAccuracyRecord } from '@/lib/projections/projectionAccuracy'

describe("the league's own playoff rules", () => {
  it('uses the stated number of places, not half the league', () => {
    expect(leaguePlayoffShape({ playoffTeams: 8, playoffStartWeek: 15 }, 32)).toMatchObject({ playoffSpots: 8, byeSpots: 0, totalWeeks: 14 })
    expect(leaguePlayoffShape({ playoffTeams: 6, playoffStartWeek: 16 }, 10)).toMatchObject({ playoffSpots: 6, byeSpots: 2, totalWeeks: 15 })
    expect(leaguePlayoffShape({ playoffTeams: 6, playoffStartWeek: 15 }, 4)?.playoffSpots).toBe(4)
  })
  it('falls back to half the league and 14 weeks only when the league says nothing', () => {
    expect(leaguePlayoffShape(null, 12)).toEqual({ playoffSpots: 6, byeSpots: 2, totalWeeks: 14, medianGame: false })
  })
  it('a league without playoffs has no odds', () => {
    expect(leaguePlayoffShape({ playoffTeams: 4, playoffStartWeek: 0 }, 18)).toBeNull()
    expect(leaguePlayoffShape({ playoffTeams: 0, playoffStartWeek: 15 }, 12)).toBeNull()
  })
  it("reads the weekly median game from the platform's setting first", () => {
    expect(leaguePlayoffShape({ medianGame: false, settings: { league_average_match: 1 } }, 12)?.medianGame).toBe(true)
    expect(leaguePlayoffShape({ medianGame: true }, 12)?.medianGame).toBe(true)
  })
  it('rests the top seeds that fill out the bracket', () => {
    expect([2, 3, 4, 5, 6, 7, 8, 12, 16].map(firstRoundByes)).toEqual([0, 1, 0, 3, 2, 1, 0, 4, 0])
  })
})

describe('title odds', () => {
  it('places every seed once, top seeds apart, rests beside the best', () => {
    expect(bracketSlots(6)).toEqual([1, null, 4, 5, 2, null, 3, 6])
    expect(bracketSlots(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6])
    expect(bracketSlots(12).filter(Boolean).sort((a, b) => a! - b!)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
  })
  const equalTeams = (n: number) => Array.from({ length: n }, (_, i) => ({ teamId: `t${i + 1}`, wins: 0, losses: 0, ties: 0, pointsFor: 0, seed: i + 1 }))
  const odds = (n: number, spots: number) => {
    const won = calculateChampionshipOdds({
      simulationResults: Array.from({ length: 8000 }, () => equalTeams(n)), playoffSpots: spots,
      teamProjections: new Map(equalTeams(n).map((t) => [t.teamId, { mean: 100, stdDev: 12 }])),
    })
    return (seed: number) => (won.get(`t${seed}`) ?? 0) / 8000
  }
  it('a rest is worth double to equal teams: two games to win instead of three', () => {
    const chance = odds(12, 6)
    expect(chance(1)).toBeCloseTo(0.25, 1)
    expect(chance(2)).toBeCloseTo(0.25, 1)
    expect(chance(6)).toBeCloseTo(0.125, 1)
    expect(chance(7)).toBe(0)
  })
  it('seeds past the eighth can win when the league lets them in', () => {
    const chance = odds(16, 12)
    expect(chance(12)).toBeGreaterThan(0.03)
    expect(chance(13)).toBe(0)
  })
})

describe('one simulated season', () => {
  const teams = ['a', 'b', 'c', 'd']
  const standings = new Map(teams.map((t) => [t, { wins: 0, losses: 0, ties: 0, pointsFor: 0 }]))
  const teamProjections = new Map(teams.map((t, i) => [t, { mean: 400 - i * 100, stdDev: 1 }]))
  it('the median game gives the top half a second win', () => {
    const play = (medianGame: boolean) => Object.fromEntries(
      runOneSimulation({ standings, teamProjections, remainingSchedule: [[['a', 'b'], ['c', 'd']]], medianGame }).map((r) => [r.teamId, `${r.wins}-${r.losses}`]),
    )
    expect(play(false)).toEqual({ a: '1-0', b: '0-1', c: '1-0', d: '0-1' })
    expect(play(true)).toEqual({ a: '2-0', b: '1-1', c: '1-1', d: '0-2' })
  })
  it('a tie counts as half a win', () => {
    const tied = new Map([['a', { wins: 5, losses: 5, ties: 0, pointsFor: 900 }], ['b', { wins: 5, losses: 4, ties: 1, pointsFor: 100 }]])
    expect(runOneSimulation({ standings: tied, teamProjections, remainingSchedule: [] })[0].teamId).toBe('b')
  })
  it('doubts September strengths more than December ones', () => {
    const spread = (week: number) => {
      const draws = Array.from({ length: 4000 }, () => drawTeamStrengths(new Map([['a', { mean: 100, stdDev: 12 }]]), week).get('a')!.mean)
      const mean = draws.reduce((x, y) => x + y, 0) / draws.length
      return Math.sqrt(draws.reduce((x, y) => x + (y - mean) ** 2, 0) / draws.length)
    }
    expect(spread(1)).toBeGreaterThan(18)
    expect(spread(13)).toBeLessThan(7)
  })
})

describe('the stored forecast', () => {
  beforeEach(() => {
    db.saved = null
    db.rankings = Array.from({ length: 32 }, (_, i) => ({ rosterId: String(i + 1), composite: 50, expectedWins: 7 }))
    db.league = { sport: 'NFL', playoffTeams: 8, playoffStartWeek: 15, medianGame: false, settings: {}, teams: [] }
  })
  const run = () => runSeasonForecast({ leagueId: 'L1', season: 2026, week: 13, simulations: 300 })
  it('32 teams share the 8 places the league has', async () => {
    const out = await run()
    const chances = out!.teamForecasts.reduce((sum, t) => sum + t.playoffProbability, 0) / 100
    expect(chances).toBeCloseTo(8, 0)
    expect(out!.playoffSpots).toBe(8)
    expect(db.saved).toMatchObject({ leagueId: 'L1', week: 13 })
    expect(db.rewritten).toMatchObject({
      generatedAt: expect.any(Date),
      teamForecasts: expect.arrayContaining([expect.objectContaining({ forecastVersion: 'season-sim-v2' })]),
    })
  })
  it('writes nothing for a league without playoffs or with no weeks left', async () => {
    db.league = { ...db.league, playoffStartWeek: 0 }
    expect(await run()).toBeNull()
    db.league = { ...db.league, playoffStartWeek: 14 }
    expect(await run()).toBeNull()
    expect(db.saved).toBeNull()
  })
})

describe('grading what we said', () => {
  const now = new Date('2026-12-18T12:00:00Z')
  const cells: ForecastGradeCell[] = [
    { week: 3, band: 9, teams: 10, stated: 9.5, happened: 9, squaredError: 0.9, guessSquaredError: 2.5 },
    { week: 3, band: 0, teams: 10, stated: 0.5, happened: 1, squaredError: 0.9, guessSquaredError: 2.5 },
    { week: 4, band: 9, teams: 30, stated: 28.5, happened: 27, squaredError: 1.5, guessSquaredError: 7.5 },
  ]
  beforeEach(() => { db.cache = null; db.cells = cells; db.graded = 0; db.conflict = db.corrupt = false })

  it('adds up by week and by stated chance', () => {
    const record = summarizeForecastGrades(2026, cells, now)
    expect(record.byWeek).toEqual([
      { week: 3, teams: 20, brier: 0.09, guessBrier: 0.25 },
      { week: 4, teams: 30, brier: 0.05, guessBrier: 0.25 },
    ])
    expect(record.byChance).toEqual([
      { from: 0, teams: 10, stated: 5, happened: 10 },
      { from: 90, teams: 40, stated: 95, happened: 90 },
    ])
  })
  it('grades once a week, and stores nothing before a season has finishes', async () => {
    expect(await gradeSeasonForecasts(2026, now)).toMatchObject({ season: 2026 })
    expect(await gradeSeasonForecasts(2026, new Date('2026-12-20T12:00:00Z'))).toBeNull()
    expect(db.graded).toBe(1)
    expect(await gradeSeasonForecasts(2026, new Date('2026-12-26T12:00:00Z'))).not.toBeNull()
    db.cache = null; db.cells = []
    expect(await gradeSeasonForecasts(2027, now)).toBeNull()
    expect(db.cache).toBeNull()
  })
  it('refreshes a prior version immediately and preserves the new timestamp on repeat runs', async () => {
    db.cache = { data: { version: 1, gradedAt: now.toISOString() } }
    expect(await gradeSeasonForecasts(2026, now)).toMatchObject({
      version: 2, gradedAt: now.toISOString(), cohorts: [{ n: 50, model: 'example', metric: 'playoff' }],
    })
    expect(await gradeSeasonForecasts(2026, now)).toBeNull()
    expect(db.graded).toBe(1)
  })

  it('records a scheduled refresh at the exact boundary and skips a duplicate or clock rollback', async () => {
    await gradeSeasonForecasts(2026, now)
    const due = new Date('2026-12-24T12:00:00Z')
    expect(await gradeSeasonForecasts(2026,new Date(+due - 1),'scheduled')).toBeNull()
    expect(await gradeSeasonForecasts(2026,due,'scheduled')).toMatchObject({
      refresh: { source: 'scheduled', previous: now.toISOString(), eligibleAfter: '2026-12-30T12:00:00.000Z' },
    })
    expect(db.cache?.data).toMatchObject({ scheduledChecks: [{ previous: now.toISOString(), gradedAt: due.toISOString() }] })
    expect(await gradeSeasonForecasts(2026,due,'scheduled')).toBeNull()
    expect(await gradeSeasonForecasts(2026,now)).toBeNull()
    expect(db.graded).toBe(2)
  })
  it.each(['conflict','corrupt'] as const)('retains the prior report on a write %s', async mode => {
    await gradeSeasonForecasts(2026, now)
    const prior = db.cache
    db[mode] = true
    await expect(gradeSeasonForecasts(2026,new Date('2026-12-25T12:00:00Z'),'scheduled'))
      .rejects.toThrow(mode === 'conflict' ? 'changed during grading' : 'readback mismatch')
    expect(db.cache).toBe(prior)
  })
  it('preserves a valid prior report when the schedule loses a finished week', async () => {
    const prior = { data: { version: 2, gradedAt: '2026-12-01T00:00:00Z', finished: [13,14] } }
    db.cache = prior
    await expect(gradeSeasonForecasts(2026,now,'scheduled')).rejects.toThrow('missing finished')
    expect(db.cache).toBe(prior)
  })

  it('a projection week graded on one Thursday game is graded again', () => {
    const record = { status: 'scored', actualsScored: 31, computedAt: '2026-09-11T06:54:18Z' } as ProjectionAccuracyRecord
    expect(wasScoredTooEarly(record, now.getTime())).toBe(true)
    expect(wasScoredTooEarly({ ...record, actualsScored: 486 }, now.getTime())).toBe(false)
    expect(wasScoredTooEarly(record, Date.parse('2026-09-13T00:00:00Z'))).toBe(false)
  })
})
