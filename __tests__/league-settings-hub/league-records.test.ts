// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { aggregateH2HSeasons, type H2HSeasonData, type LeagueH2HPayload } from '@/lib/league-history/sleeperH2HService'
import {
  buildLeagueRecordRows,
  defaultRivalryPair,
  formatHeadToHead,
  formatPoints,
  rivalryManagers,
  rivalrySummary,
  topOpponentId,
} from '@/lib/league-settings-hub/leagueRecords'

/*
 * Record Book › League Records and Rivalries: the view model, over a payload built by the REAL
 * aggregation (aggregateH2HSeasons) from a league small enough to add up by hand.
 *
 * Three managers, two seasons, three weeks each. One game a week; the third manager still scores.
 *
 *   2024  wk1  Ana 120    Ben 100    (Cy 111)     Ana by 20
 *         wk2  Ben 90     Cy 95.5    (Ana 105)    Cy by 5.5
 *         wk3  Ana 80     Cy 130     (Ben 99)     Cy by 50
 *   2025  wk1  Ana 110    Ben 109.6  (Cy 90)      Ana by 0.4
 *         wk2  Ben 100    Cy 140     (Ana 100)    Cy by 40
 *         wk3  Ana 101    Cy 99      (Ben 85)     Ana by 2
 *
 * Results in order: Ana W L W W · Ben L L L L · Cy W W W L.
 */
const NAMES: Record<string, string> = { a: 'Ana', b: 'Ben', c: 'Cy' }
type Wk = { week: number; scores: Record<string, number>; game: [string, string] }

function season(year: string, weeks: Wk[]): H2HSeasonData {
  const weekly: H2HSeasonData['weekly'] = {}
  for (const w of weeks) {
    for (const [id, points] of Object.entries(w.scores)) (weekly[id] ??= []).push({ week: w.week, points, topHalf: false })
  }
  return {
    season: year,
    games: weeks.map((w) => ({ season: year, week: w.week, aOwnerId: w.game[0], bOwnerId: w.game[1], aPoints: w.scores[w.game[0]], bPoints: w.scores[w.game[1]] })),
    weekly,
    managers: Object.fromEntries(Object.entries(NAMES).map(([id, name]) => [id, { name, avatar: null, teamName: null }])),
  }
}

const SEASONS = [
  season('2024', [
    { week: 1, scores: { a: 120, b: 100, c: 111 }, game: ['a', 'b'] },
    { week: 2, scores: { a: 105, b: 90, c: 95.5 }, game: ['b', 'c'] },
    { week: 3, scores: { a: 80, b: 99, c: 130 }, game: ['a', 'c'] },
  ]),
  season('2025', [
    { week: 1, scores: { a: 110, b: 109.6, c: 90 }, game: ['a', 'b'] },
    { week: 2, scores: { a: 100, b: 100, c: 140 }, game: ['b', 'c'] },
    { week: 3, scores: { a: 101, b: 85, c: 99 }, game: ['a', 'c'] },
  ]),
]

function payload(seasons: H2HSeasonData[] = SEASONS): LeagueH2HPayload {
  return { version: 2, fetchedAt: 'x', staleAsOf: null, sleeperLeagueId: 'L', missing: [], ...aggregateH2HSeasons(seasons) }
}

describe('league records', () => {
  const rows = buildLeagueRecordRows(payload())
  const row = (key: string) => rows.find((r) => r.key === key)

  it('lists the eight records in reading order, the two season records together', () => {
    expect(rows.map((r) => r.key)).toEqual(['highestWeek', 'lowestWeek', 'biggestBlowout', 'closestGame', 'longestWinStreak', 'longestLossStreak', 'mostSeasonPoints', 'bestSeasonAvg'])
  })

  it('names the highest and lowest week with the manager, the score and when', () => {
    expect(row('highestWeek')).toEqual({ key: 'highestWeek', ownerId: 'c', holder: 'Cy', points: 140, season: '2025', week: 2 })
    expect(row('lowestWeek')).toEqual({ key: 'lowestWeek', ownerId: 'a', holder: 'Ana', points: 80, season: '2024', week: 3 })
  })

  it('names the winner, the loser and the margin of the biggest blowout and the closest game', () => {
    expect(row('biggestBlowout')).toEqual({ key: 'biggestBlowout', ownerId: 'c', holder: 'Cy', loser: 'Ana', margin: 50, season: '2024', week: 3 })
    expect(row('closestGame')).toEqual({ key: 'closestGame', ownerId: 'a', holder: 'Ana', loser: 'Ben', margin: 0.4, season: '2025', week: 1 })
  })

  it('gives each streak its length, where it started and ended, and whether it is still alive', () => {
    expect(row('longestWinStreak')).toEqual({
      key: 'longestWinStreak', ownerId: 'c', holder: 'Cy', length: 3, fromSeason: '2024', fromWeek: 2, toSeason: '2025', toWeek: 2, active: false,
    })
    expect(row('longestLossStreak')).toEqual({
      key: 'longestLossStreak', ownerId: 'b', holder: 'Ben', length: 4, fromSeason: '2024', fromWeek: 1, toSeason: '2025', toWeek: 2, active: true,
    })
  })

  it('names the most points in a season with its season and how many weeks it is over', () => {
    // 2024: Ana 305, Ben 289, Cy 111 + 95.5 + 130 = 336.5.   2025: Ana 311, Ben 294.6, Cy 329.
    expect(row('mostSeasonPoints')).toEqual({ key: 'mostSeasonPoints', ownerId: 'c', holder: 'Cy', points: 336.5, season: '2024', games: 3 })
  })

  it('names the best season average with its season and games', () => {
    // Cy 2024: (111 + 95.5 + 130) / 3 = 112.17
    expect(row('bestSeasonAvg')).toEqual({ key: 'bestSeasonAvg', ownerId: 'c', holder: 'Cy', avg: 112.2, season: '2024', games: 3 })
  })

  it('leaves out a record the league does not have, and a one-game "streak"', () => {
    const one = payload([season('2025', [{ week: 1, scores: { a: 110, b: 100 }, game: ['a', 'b'] }])])
    const keys = buildLeagueRecordRows(one).map((r) => r.key)
    expect(keys).toEqual(['highestWeek', 'lowestWeek', 'biggestBlowout', 'closestGame'])
  })

  it('leaves out a record whose holder is not one of the league’s managers', () => {
    const p = payload()
    const ghost = { ...p, records: { ...p.records, highestWeek: { ownerId: 'gone', points: 999, season: '2020', week: 1 } } }
    expect(buildLeagueRecordRows(ghost).map((r) => r.key)).not.toContain('highestWeek')
    expect(buildLeagueRecordRows(ghost)).toHaveLength(7)
  })

  it('leaves out the season total when its holder is not one of the league’s managers', () => {
    const p = payload()
    const ghost = { ...p, records: { ...p.records, mostSeasonPoints: { ownerId: 'gone', season: '2020', points: 9999, games: 14 } } }
    expect(buildLeagueRecordRows(ghost).map((r) => r.key)).not.toContain('mostSeasonPoints')
    expect(buildLeagueRecordRows(ghost)).toHaveLength(7)
  })

  it('draws the other seven from a payload cached before the season total existed', () => {
    const p = payload()
    const { mostSeasonPoints: _gone, ...older } = p.records
    const keys = buildLeagueRecordRows({ ...p, records: older }).map((r) => r.key)
    expect(keys).toEqual(['highestWeek', 'lowestWeek', 'biggestBlowout', 'closestGame', 'longestWinStreak', 'longestLossStreak', 'bestSeasonAvg'])
  })

  it('has nothing to list for a league with no games', () => {
    expect(buildLeagueRecordRows(payload([]))).toEqual([])
  })
})

/*
 * Most points in a season: the calculation (aggregateH2HSeasons), on leagues built to separate it from
 * its neighbours. Every expected total is added up in the comment beside it.
 */
describe('most points in a season (the calculation)', () => {
  const most = (seasons: H2HSeasonData[]) => aggregateH2HSeasons(seasons).records.mostSeasonPoints
  const flat = (year: string, weeks: number, scores: Record<string, number>) =>
    season(year, Array.from({ length: weeks }, (_, i) => ({ week: i + 1, scores, game: ['a', 'b'] as [string, string] })))

  it('is a total, not an average: the longer season wins it while the shorter one keeps the average', () => {
    // 2023, four weeks: Ana 100 a week = 400 (average 100). 2024, three weeks: Cy 120 a week = 360 (average 120).
    const records = aggregateH2HSeasons([flat('2023', 4, { a: 100, b: 60, c: 70 }), flat('2024', 3, { a: 90, b: 60, c: 120 })]).records
    expect(records.mostSeasonPoints).toEqual({ ownerId: 'a', season: '2023', points: 400, games: 4 })
    expect(records.bestSeasonAvg).toMatchObject({ ownerId: 'c', season: '2024', avg: 120 })
  })

  it('adds up one season at a time, never a manager’s seasons together', () => {
    // Ben: 100 a week in both seasons = 300 each, 600 across them. Cy: 110 a week in 2024 only = 330.
    expect(most([flat('2023', 3, { a: 50, b: 100, c: 60 }), flat('2024', 3, { a: 50, b: 100, c: 110 })])).toEqual({ ownerId: 'c', season: '2024', points: 330, games: 3 })
  })

  it('counts only the weeks a manager scored in', () => {
    // Ana scores in all three weeks: 80 + 80 + 80 = 240. Cy joins for the last two: 130 + 130 = 260, but two weeks is not a season.
    const s = season('2024', [
      { week: 1, scores: { a: 80, b: 70 }, game: ['a', 'b'] },
      { week: 2, scores: { a: 80, b: 70, c: 130 }, game: ['a', 'b'] },
      { week: 3, scores: { a: 80, b: 70, c: 130 }, game: ['a', 'b'] },
    ])
    expect(most([s])).toEqual({ ownerId: 'a', season: '2024', points: 240, games: 3 })
  })

  it('needs three scored weeks: a week or two is not a season', () => {
    expect(most([flat('2024', 2, { a: 150, b: 140 })])).toBeNull()
    expect(most([])).toBeNull()
  })

  it('rounds to hundredths, so a float sum cannot print as 330.20000000000005', () => {
    // 110.1 + 120.2 + 99.9 = 330.2; in floating point the sum is 330.20000000000005 (the control below).
    const s = season('2025', [
      { week: 1, scores: { a: 10, b: 110.1 }, game: ['a', 'b'] },
      { week: 2, scores: { a: 10, b: 120.2 }, game: ['a', 'b'] },
      { week: 3, scores: { a: 10, b: 99.9 }, game: ['a', 'b'] },
    ])
    expect(110.1 + 120.2 + 99.9).not.toBe(330.2)
    expect(most([s])).toEqual({ ownerId: 'b', season: '2025', points: 330.2, games: 3 })
  })

  it('keeps the earlier season on a tie', () => {
    expect(most([flat('2023', 3, { a: 100, b: 60 }), flat('2024', 3, { a: 60, b: 100 })])).toEqual({ ownerId: 'a', season: '2023', points: 300, games: 3 })
  })
})

describe('rivalries', () => {
  const p = payload()

  it('lists managers by name', () => {
    expect(rivalryManagers(p).map((m) => m.name)).toEqual(['Ana', 'Ben', 'Cy'])
  })

  it('adds up two managers from the first one’s side', () => {
    const s = rivalrySummary(p, 'a', 'b')
    // Ana beat Ben by 20 and by 0.4.
    expect(s).toMatchObject({ wins: 2, losses: 0, ties: 0, games: 2, closest: { season: '2025', week: 1, margin: 0.4, winner: 'a' } })
    expect(s?.avgMargin).toBeCloseTo(10.2, 1)
    expect(s?.a.name).toBe('Ana')
    expect(s?.b.name).toBe('Ben')
  })

  it('reads the same games from the other side', () => {
    const s = rivalrySummary(p, 'b', 'a')
    expect(s).toMatchObject({ wins: 0, losses: 2, games: 2, closest: { season: '2025', week: 1, margin: 0.4, winner: 'b' } })
    expect(s?.avgMargin).toBeCloseTo(-10.2, 1)
  })

  it('says who won the closest game when the first manager lost it', () => {
    // Ben lost to Cy by 5.5 and by 40.
    expect(rivalrySummary(p, 'b', 'c')?.closest).toEqual({ season: '2024', week: 2, margin: 5.5, winner: 'b' === 'c' ? 'a' : 'b' })
  })

  it('reports zero games, not a record, for two managers who never met', () => {
    const two = payload([
      season('2025', [
        { week: 1, scores: { a: 110, b: 100, c: 90 }, game: ['a', 'b'] },
      ]),
    ])
    expect(rivalrySummary(two, 'a', 'c')).toMatchObject({ games: 0, wins: 0, losses: 0, closest: null })
  })

  it('has no summary for one manager against themselves or against someone not in the league', () => {
    expect(rivalrySummary(p, 'a', 'a')).toBeNull()
    expect(rivalrySummary(p, 'a', 'zz')).toBeNull()
    expect(rivalrySummary(p, null, 'b')).toBeNull()
  })

  it('opens on the viewer against the opponent they have played most, closest record first', () => {
    // Ana has played Ben twice (2-0) and Cy twice (1-1): Cy is the closer rivalry.
    expect(defaultRivalryPair(p, 'a')).toEqual({ aId: 'a', bId: 'c' })
    // Ben is 0-2 against both: the tie falls to name order.
    expect(defaultRivalryPair(p, 'b')).toEqual({ aId: 'b', bId: 'a' })
  })

  it('opens on the first manager by name when the viewer is not one of them', () => {
    expect(defaultRivalryPair(p, null)).toEqual({ aId: 'a', bId: 'c' })
    expect(defaultRivalryPair(p, 'someone-else')).toEqual({ aId: 'a', bId: 'c' })
  })

  it('prefers the opponent with more games', () => {
    const extra = payload([
      ...SEASONS,
      season('2026', [{ week: 1, scores: { a: 100, b: 90, c: 80 }, game: ['a', 'b'] }]),
    ])
    // Ana has now played Ben three times and Cy twice.
    expect(topOpponentId(rivalryManagers(extra)[0], rivalryManagers(extra))).toBe('b')
  })

  it('has no pair for a league with fewer than two managers', () => {
    expect(defaultRivalryPair(payload([]), null)).toBeNull()
  })
})

describe('formatting', () => {
  it('writes a head-to-head record, with ties only when there are any', () => {
    expect(formatHeadToHead(7, 4, 0)).toBe('7-4')
    expect(formatHeadToHead(7, 4, 1)).toBe('7-4-1')
  })

  it('writes points to one decimal, or two when the league scores in hundredths', () => {
    expect(formatPoints(140)).toBe('140.0')
    expect(formatPoints(95.5)).toBe('95.5')
    expect(formatPoints(187.42)).toBe('187.42')
    expect(formatPoints(0.4)).toBe('0.4')
    expect(formatPoints(Number.NaN)).toBe('0.0')
  })
})
