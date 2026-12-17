/**
 * Last team standing in native leagues (lib/side-contests/sideContests.ts) and the one rule behind it
 * (lib/side-games/lastTeamStanding.ts): who goes out each week, the weeks nobody does, which weeks and
 * games count, and how a commissioner's save stores it. Every expected result is worked out by hand
 * in the test, from the scores written beside it.
 */
import { describe, expect, it } from 'vitest'
import {
  CONTEST_KINDS,
  LAST_STANDING_KEY,
  SIDE_CONTESTS_KEY,
  lastStandingFromMatchups,
  parseSideContestsInput,
  readLastStandingOn,
  readSideContests,
  type ContestMatchup,
} from '@/lib/side-contests/sideContests'
import { lastTeamStanding } from '@/lib/side-games/lastTeamStanding'
import { sideGamesThrough, type WeekSnapshot } from '@/lib/core-app/standingsModel'

const wk = (week: number, scores: Record<string, number>) => ({ week, points: new Map(Object.entries(scores)) })

describe('lastTeamStanding (the shared rule)', () => {
  it('each week the lowest scorer still in goes out, until one is left', () => {
    const r = lastTeamStanding(
      [
        wk(1, { A: 120, B: 95, C: 110, D: 101 }), // B lowest
        wk(2, { A: 90, B: 150, C: 100, D: 80 }), // B is out already; of A, C, D the lowest is D
        wk(3, { A: 70, B: 10, C: 71, D: 5 }), // of A and C the lowest is A
        wk(4, { A: 200, B: 200, C: 1, D: 200 }), // one team left: nothing changes
      ],
      ['A', 'B', 'C', 'D'],
    )
    expect(r.out).toEqual([
      { week: 1, rosterId: 'B', points: 95 },
      { week: 2, rosterId: 'D', points: 80 },
      { week: 3, rosterId: 'A', points: 70 },
    ])
    expect(r.alive).toEqual(['C'])
    expect(r.skipped).toEqual([])
  })

  it('a tie for the lowest score sends nobody out, and the week is reported', () => {
    const r = lastTeamStanding([wk(1, { A: 88, B: 88, C: 120 }), wk(2, { A: 88, B: 87, C: 120 })], ['A', 'B', 'C'])
    expect(r.skipped).toEqual([{ week: 1, reason: 'tie' }])
    expect(r.out).toEqual([{ week: 2, rosterId: 'B', points: 87 }])
    expect(r.alive).toEqual(['A', 'C'])
  })

  it('a team still in with no score that week sends nobody out: unscored is not zero', () => {
    const r = lastTeamStanding([wk(1, { A: 100, B: 50 }), wk(2, { A: 100, B: 50, C: 75 })], ['A', 'B', 'C'])
    expect(r.skipped).toEqual([{ week: 1, reason: 'unscored' }])
    expect(r.out).toEqual([{ week: 2, rosterId: 'B', points: 50 }])
  })

  it('a team already out may be unscored without stopping the game', () => {
    const r = lastTeamStanding([wk(1, { A: 100, B: 50, C: 75 }), wk(2, { A: 100, C: 75 })], ['A', 'B', 'C'])
    expect(r.out.map((o) => o.rosterId)).toEqual(['B', 'C'])
    expect(r.alive).toEqual(['A'])
  })

  it('ignores a score for a roster outside the field, and passes over a week with no points', () => {
    const r = lastTeamStanding([wk(1, {}), wk(2, { A: 100, B: 50, C: 75, GHOST: 1 })], ['A', 'B', 'C'])
    expect(r.out).toEqual([{ week: 2, rosterId: 'B', points: 50 }])
    expect(r.skipped).toEqual([])
  })

  it('keeps the order the ids were given for who is still in', () => {
    expect(lastTeamStanding([wk(1, { A: 3, B: 2, C: 1 })], ['C', 'B', 'A']).alive).toEqual(['B', 'A'])
  })

  it('is the rule the Standings side games use: both name the same teams out', () => {
    const scores = [
      { A: 120, B: 95, C: 110, D: 101 },
      { A: 90, B: 150, C: 100, D: 80 },
      { A: 88, B: 1, C: 88, D: 1 },
    ]
    const ids = ['A', 'B', 'C', 'D']
    const snaps = scores.map((s, i) => ({
      v: 1, season: 2026, week: i + 1, stamp: '', teams: Object.entries(s).map(([r, pts]) => ({ r, pts })),
    })) as unknown as WeekSnapshot[]
    const shared = lastTeamStanding(scores.map((s, i) => wk(i + 1, s)), ids)
    expect(sideGamesThrough(snaps, ids)!.survivor).toEqual(shared)
    // And it is not vacuous: someone went out, and a tie was skipped.
    expect(shared.out.map((o) => o.rosterId)).toEqual(['B', 'D'])
    expect(shared.skipped).toEqual([{ week: 3, reason: 'tie' }])
  })
})

const game = (week: number, home: string, away: string | null, hs: number, as: number, extra: Partial<ContestMatchup> = {}): ContestMatchup => ({
  id: `${week}:${home}:${away}`, week, type: 'regular', status: 'final', homeRosterId: home, awayRosterId: away, homeScore: hs, awayScore: as, isMedianMatchup: false, ...extra,
})

describe('lastStandingFromMatchups', () => {
  // Week 1: A 140, B 99, C 120, D 118 -> B out. Week 2 (B is out): A 90, C 100, D 150 -> A out.
  const season = [game(1, 'A', 'B', 140, 99), game(1, 'C', 'D', 120, 118), game(2, 'B', 'C', 101, 100), game(2, 'A', 'D', 90, 150)]

  it('reads the stored final scores, oldest week first', () => {
    const r = lastStandingFromMatchups(season)!
    expect(r.out).toEqual([
      { week: 1, rosterId: 'B', points: 99 },
      { week: 2, rosterId: 'A', points: 90 },
    ])
    expect(r.alive).toEqual(['C', 'D'])
  })

  it('does not depend on the order the rows come back in', () => {
    expect(lastStandingFromMatchups([...season].reverse())).toEqual(lastStandingFromMatchups(season))
  })

  it('a week whose games are not all final is not counted yet', () => {
    const r = lastStandingFromMatchups([...season, game(3, 'C', 'D', 10, 200), game(3, 'A', 'B', 0, 0, { status: 'in_progress' })])!
    expect(r.out.map((o) => o.week)).toEqual([1, 2])
    expect(r.alive).toEqual(['C', 'D'])
  })

  it('playoff and consolation weeks never count', () => {
    const r = lastStandingFromMatchups([...season, game(15, 'C', 'D', 10, 200, { type: 'playoff' }), game(15, 'A', 'B', 5, 6, { type: 'consolation' })])!
    expect(r.alive).toEqual(['C', 'D'])
  })

  it('a bye leaves that team unscored, so nobody goes out that week', () => {
    // Five teams: E has a bye in week 1 (no opponent, never final). Week 2 everyone plays but E's row is a bye again
    // for someone else, so use a full second week through a sixth team to show the game then moves on.
    const r = lastStandingFromMatchups([
      game(1, 'A', 'B', 100, 90), game(1, 'C', 'D', 80, 70), game(1, 'E', null, 60, 0, { status: 'scheduled' }),
    ])
    // E has never played a real game, so E is not in the field: the four who played are, and D is lowest.
    expect(r!.out).toEqual([{ week: 1, rosterId: 'D', points: 70 }])

    const withE = lastStandingFromMatchups([
      game(1, 'A', 'B', 100, 90), game(1, 'C', 'D', 80, 70), game(1, 'E', null, 60, 0, { status: 'scheduled' }),
      game(2, 'A', 'E', 100, 65), game(2, 'B', 'C', 90, 80), game(2, 'D', null, 0, 0, { status: 'scheduled' }),
    ])!
    // Week 1: E (in the field from week 2) has no score, so nobody goes out. Week 2: D has no score, so nobody again.
    expect(withE.out).toEqual([])
    expect(withE.skipped).toEqual([{ week: 1, reason: 'unscored' }, { week: 2, reason: 'unscored' }])
    expect(withE.alive).toEqual(['A', 'B', 'C', 'D', 'E'])
  })

  it('a median-only row is not a game', () => {
    const r = lastStandingFromMatchups([...season, game(1, 'A', 'MEDIAN', 1, 999, { isMedianMatchup: true })])!
    expect(r.out[0]).toEqual({ week: 1, rosterId: 'B', points: 99 })
    expect(r.alive).not.toContain('MEDIAN')
  })

  it('scores are compared to the cent, as the weekly contests compare them', () => {
    // 99.004 and 99.001 are both 99.00: a tie for the lowest, so nobody goes out.
    const r = lastStandingFromMatchups([game(1, 'A', 'B', 99.004, 99.001), game(1, 'C', 'D', 120, 118)])!
    expect(r.skipped).toEqual([{ week: 1, reason: 'tie' }])
  })

  it('is null with fewer than three teams, and before any week is final', () => {
    expect(lastStandingFromMatchups([game(1, 'A', 'B', 100, 90)])).toBeNull()
    expect(lastStandingFromMatchups([game(1, 'A', 'B', 0, 0, { status: 'scheduled' }), game(1, 'C', 'D', 0, 0, { status: 'scheduled' })])).toBeNull()
    expect(lastStandingFromMatchups([])).toBeNull()
  })

  it('orders who is still in by the order it is given, then by id', () => {
    expect(lastStandingFromMatchups(season, ['D', 'C'])!.alive).toEqual(['D', 'C'])
    expect(lastStandingFromMatchups([game(1, 'A', 'B', 3, 1), game(1, 'C', 'D', 4, 2)], ['D'])!.alive).toEqual(['D', 'A', 'C'])
  })
})

describe('saving and reading the switch', () => {
  it('stores it beside the weekly contests, only when the save names it', () => {
    expect(parseSideContestsInput({ last_standing: { enabled: true } })).toEqual({
      ok: true,
      value: { high_score: { enabled: false, prizeCents: 0 }, closest_loss: { enabled: false, prizeCents: 0 }, last_standing: { enabled: true } },
    })
    const without = parseSideContestsInput({ high_score: { enabled: true, prize: '5' } })
    expect(without.ok && LAST_STANDING_KEY in without.value).toBe(false)
  })

  it('refuses a prize sent with it: it has no weekly prize, and dropping typed money silently would lie', () => {
    const r = parseSideContestsInput({ last_standing: { enabled: true, prize: '50' } })
    expect(r).toEqual({ ok: false, error: 'Last team standing: it has no weekly prize; send only whether it is on.' })
  })

  it('refuses anything but on or off, and still refuses an unknown contest', () => {
    expect(parseSideContestsInput({ last_standing: { enabled: 'yes' } }).ok).toBe(false)
    expect(parseSideContestsInput({ last_standing: true }).ok).toBe(false)
    expect(parseSideContestsInput({ last_standing: [] }).ok).toBe(false)
    expect(parseSideContestsInput({ longest_streak: { enabled: true } })).toEqual({ ok: false, error: 'Unknown contest: longest_streak.' })
  })

  it('is on only for a stored true', () => {
    const settings = (v: unknown) => ({ [SIDE_CONTESTS_KEY]: { [LAST_STANDING_KEY]: v } })
    expect(readLastStandingOn(settings({ enabled: true }))).toBe(true)
    for (const v of [{ enabled: false }, { enabled: 'true' }, { enabled: 1 }, true, null, [], undefined]) expect(readLastStandingOn(settings(v))).toBe(false)
    expect(readLastStandingOn(null)).toBe(false)
    expect(readLastStandingOn({})).toBe(false)
  })

  it('is not a weekly contest: the prize kinds, and so the payout calculator, are unchanged', () => {
    expect([...CONTEST_KINDS]).toEqual(['high_score', 'closest_loss'])
    const read = readSideContests({ [SIDE_CONTESTS_KEY]: { last_standing: { enabled: true }, high_score: { enabled: true, prizeCents: 500 } } })
    expect(read).toEqual({ high_score: { enabled: true, prizeCents: 500 }, closest_loss: { enabled: false, prizeCents: 0 } })
  })
})
