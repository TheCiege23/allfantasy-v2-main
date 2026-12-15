import { describe, expect, it } from 'vitest'

import {
  advanceWeek,
  buildStandingsBoard,
  scheduleSwapThrough,
  type ReportedRecord,
  type StandingsRules,
  type TeamMeta,
  type WeekRow,
  type WeekSnapshot,
} from '@/lib/core-app/standingsModel'

/*
 * Schedule swap — "what would my record be with their schedule?" (2026-12-14).
 *
 * Every expected record below was worked out by hand from the three weeks in SEASON, so a cell that
 * moves is a changed rule, not a changed fixture:
 *
 *            wk1   wk2   wk3      real
 *   a        100    60   110      1-2   (beat b, lost to c, lost to d)
 *   b         90    85    65      1-2   (lost to a, beat d, lost to c)
 *   c         80    95    88      3-0   (beat d, beat a, beat b)
 *   d         70    75   120      1-2   (lost to c, lost to b, beat a)
 */

const RULES: StandingsRules = {
  playoffTeams: 2,
  playoffTeamsSource: 'league',
  byes: 0,
  regularSeasonEnd: null,
  tiebreakers: ['points_for', 'head_to_head'],
  tiebreakerSource: 'platform',
  rankIsOfficial: false,
  platformLabel: 'Sleeper',
}
const IDS = ['a', 'b', 'c', 'd']

function game(week: number, matchupId: number | null, a: [string, number], b?: [string, number]): WeekRow[] {
  const rows: WeekRow[] = [{ week, rosterId: a[0], matchupId, pointsFor: a[1], pointsAgainst: b ? b[1] : 0 }]
  if (b) rows.push({ week, rosterId: b[0], matchupId, pointsFor: b[1], pointsAgainst: a[1] })
  return rows
}

function fold(weeks: WeekRow[][], ids: string[] = IDS): WeekSnapshot[] {
  const out: WeekSnapshot[] = []
  weeks.forEach((rows, i) => out.push(advanceWeek(out[i - 1] ?? null, 2026, i + 1, rows, ids, `s${i + 1}`)))
  return out
}

const SEASON: WeekRow[][] = [
  [...game(1, 1, ['a', 100], ['b', 90]), ...game(1, 2, ['c', 80], ['d', 70])],
  [...game(2, 1, ['a', 60], ['c', 95]), ...game(2, 2, ['b', 85], ['d', 75])],
  [...game(3, 1, ['a', 110], ['d', 120]), ...game(3, 2, ['b', 65], ['c', 88])],
]

function meta(id: string, reported: Partial<ReportedRecord> | null = null): TeamMeta {
  return {
    rosterId: id,
    name: `Team ${id.toUpperCase()}`,
    avatarUrl: null,
    isYou: id === 'a',
    division: null,
    reported: reported ? { wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: null, rank: null, ...reported } : null,
  }
}

const rec = (wins: number, losses: number, ties = 0) => ({ wins, losses, ties })

describe('scheduleSwapThrough', () => {
  const swap = scheduleSwapThrough(fold(SEASON))

  it('gives each team its record against every other team’s opponents', () => {
    expect(swap.a).toEqual({ a: rec(1, 2), b: rec(2, 1), c: rec(2, 1), d: rec(1, 2) })
    expect(swap.b).toEqual({ a: rec(0, 3), b: rec(1, 2), c: rec(2, 1), d: rec(2, 1) })
    expect(swap.c).toEqual({ a: rec(1, 2), b: rec(2, 1), c: rec(3, 0), d: rec(2, 1) })
    expect(swap.d).toEqual({ a: rec(1, 2), b: rec(1, 2), c: rec(2, 1), d: rec(1, 2) })
  })

  it('plays the schedule’s owner in the week the owner met this team — nobody plays themselves', () => {
    // Week 1 of b's schedule is "a". With b's schedule, a meets b that week (100 v 90, a win). Reading
    // the opponent literally would have a play itself and tie.
    expect(swap.a.b.ties).toBe(0)
    expect(swap.a.b).toEqual(rec(2, 1))
  })

  it('counts a level score as a tie', () => {
    const tied = scheduleSwapThrough(fold([[...game(1, 1, ['a', 100], ['b', 90]), ...game(1, 2, ['c', 100], ['d', 70])]]))
    // a with d's schedule meets c: 100 v 100.
    expect(tied.a.d).toEqual(rec(0, 0, 1))
  })

  it('leaves out a week the team did not score, rather than counting it as a loss', () => {
    // Week 4: b beats c; d scores 100 with no opponent; a has no row at all.
    const snaps = fold([...SEASON, [...game(4, 1, ['b', 90], ['c', 80]), ...game(4, 2, ['d', 100])]])
    const withBye = scheduleSwapThrough(snaps)
    expect(withBye.a.b).toEqual(rec(2, 1)) // unchanged: a had no score to compare
    expect(withBye.a.a).toEqual(rec(1, 2)) // and no real game either
    expect(withBye.d.b).toEqual(rec(2, 2)) // d's 100 beats c's 80 on b's schedule
    expect(withBye.b.d).toEqual(rec(2, 1)) // d had no game that week, so nothing is added
    expect(withBye.b.b).toEqual(rec(2, 2))
  })

  it('adds each team’s own median record to every cell in a median league', () => {
    // Median (top two of four each week): a 2-1, b 2-1, c 1-2, d 1-2.
    const withMedian = scheduleSwapThrough(fold(SEASON), true)
    expect(withMedian.a.a).toEqual(rec(3, 3))
    expect(withMedian.a.b).toEqual(rec(4, 2))
    expect(withMedian.c.c).toEqual(rec(4, 2))
    expect(withMedian.c.a).toEqual(rec(2, 4))
    expect(withMedian.d.c).toEqual(rec(3, 3))
  })

  it('is empty when nobody has been paired', () => {
    const unpaired = fold([[...game(1, 1, ['a', 100]), ...game(1, 2, ['b', 90]), ...game(1, 3, ['c', 80])]], ['a', 'b', 'c'])
    expect(scheduleSwapThrough(unpaired)).toEqual({})
  })
})

describe('buildStandingsBoard — scheduleSwap', () => {
  const build = (teams: TeamMeta[], weeks: WeekRow[][] = SEASON, ids: string[] = IDS) =>
    buildStandingsBoard({ season: 2026, snapshots: fold(weeks, ids), unplayed: [], teams, rules: RULES })

  it('puts the swap on the board, and its diagonal is the record the table prints', () => {
    const board = build(IDS.map((id) => meta(id)))
    expect(board.scheduleSwap).toBeDefined()
    for (const t of board.teams) expect(board.scheduleSwap![t.rosterId][t.rosterId]).toEqual(t.record)
    expect(board.scheduleSwap!.a.b).toEqual(rec(2, 1))
  })

  it('includes the median game when the league plays it, so the diagonal still matches the table', () => {
    // Reported records are head-to-head plus median — that is how the board recognises a median league.
    const reported: Record<string, [number, number]> = { a: [3, 3], b: [3, 3], c: [4, 2], d: [2, 4] }
    const board = build(IDS.map((id) => meta(id, { wins: reported[id][0], losses: reported[id][1] })))
    expect(board.medianGames).toBe(true)
    for (const t of board.teams) expect(board.scheduleSwap![t.rosterId][t.rosterId]).toEqual(t.record)
    expect(board.scheduleSwap!.a.b).toEqual(rec(4, 2))
  })

  it('has no swap when the records are the platform’s own — they count games we cannot pair', () => {
    const board = build(IDS.map((id) => meta(id, { wins: 5, losses: 5 })))
    expect(board.platformCheck).toBe('platform-used')
    expect(board.scheduleSwap).toBeUndefined()
  })

  it('has no swap in a league with no head-to-head games', () => {
    const ids = ['a', 'b', 'c']
    const board = build(
      ids.map((id) => meta(id)),
      [[...game(1, 1, ['a', 100]), ...game(1, 2, ['b', 90]), ...game(1, 3, ['c', 80])]],
      ids,
    )
    expect(board.hasHeadToHead).toBe(false)
    expect(board.scheduleSwap).toBeUndefined()
  })
})
