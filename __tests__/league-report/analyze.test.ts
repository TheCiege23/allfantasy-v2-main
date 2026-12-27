import { describe, expect, it } from 'vitest'

import { analyzeLeague, seasonWeeks, type AnalyzeInput, type Finding } from '@/lib/league-report/analyze'

/*
 * A 12-team league, 14 regular-season weeks, playoffs from week 15, read during week 16: the shape every
 * league had when this shipped (2026-12-25).
 */
const STATE = { season: '2026', season_type: 'regular', week: 16 }
const POSITIONS = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DEF', 'BN', 'BN', 'BN']
const league = (over: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) => ({
  league_id: '1000001',
  season: '2026',
  status: 'in_season',
  roster_positions: POSITIONS,
  settings: { last_scored_leg: 15, playoff_week_start: 15, start_week: 1, ...settings },
  ...over,
})
const FULL = ['1', '2', '3', '4', '5', '6', '7', '8', '9']
const rosters = (n = 12) =>
  Array.from({ length: n }, (_, i) => ({ roster_id: i + 1, owner_id: `u${i + 1}`, co_owners: null, players: FULL, settings: {} }))
const move = (rosterId: number, type = 'waiver', status = 'complete') => ({ type, status, roster_ids: [rosterId] })
const weekMap = <T,>(from: number, to: number, fill: (week: number) => T) =>
  new Map(Array.from({ length: to - from + 1 }, (_, i) => [from + i, fill(from + i)] as const))

/** Everybody claims somebody every week, every lineup is full, half the league trades, everyone came back. */
function healthy(over: Partial<AnalyzeInput> = {}): AnalyzeInput {
  const all = rosters()
  return {
    league: league(),
    rosters: all,
    weeks: seasonWeeks(league(), STATE)!,
    transactions: weekMap(1, 15, (week) => [
      ...all.map((r) => move(r.roster_id)),
      ...(week === 5 ? [{ type: 'trade', status: 'complete', roster_ids: [1, 2] }, { type: 'trade', status: 'complete', roster_ids: [3, 4] }] : []),
    ]),
    matchups: weekMap(10, 14, () => all.map((r) => ({ roster_id: r.roster_id, players: FULL, starters: FULL }))),
    currentRosters: all,
    previous: { season: '2025', rosters: all },
    ...over,
  }
}
const find = <K extends Finding['key']>(input: AnalyzeInput, key: K) =>
  analyzeLeague(input).findings.find((f) => f.key === key) as Extract<Finding, { key: K }> | undefined
const missing = (input: AnalyzeInput, key: string) => analyzeLeague(input).missing.find((m) => m.key === key)?.reason

describe('which weeks a report reads', () => {
  it('stops at the last regular-season week and looks back five', () => {
    expect(seasonWeeks(league(), STATE)).toEqual({ first: 1, lastRegular: 14, lastPlayed: 15, recentFrom: 10 })
  })

  it('never counts the week in progress, even when Sleeper already gives it a number', () => {
    const early = league({}, { last_scored_leg: 6 })
    expect(seasonWeeks(early, { ...STATE, week: 6 })?.lastPlayed).toBe(5)
    expect(seasonWeeks(league({}, { last_scored_leg: null }), { ...STATE, week: 4 })?.lastPlayed).toBe(3)
  })

  it('has nothing to read before the first week is over, or before the draft', () => {
    expect(seasonWeeks(league({}, { last_scored_leg: null }), { ...STATE, week: 1 })).toBeNull()
    expect(seasonWeeks(league({ status: 'pre_draft' }), STATE)).toBeNull()
    expect(seasonWeeks(league({ status: 'drafting' }), STATE)).toBeNull()
  })

  it('reads a finished league whatever week it is now, and a season with no playoffs to its end', () => {
    const done = league({ status: 'complete', season: '2025' }, { last_scored_leg: 17 })
    expect(seasonWeeks(done, STATE)).toMatchObject({ lastRegular: 14, lastPlayed: 17 })
    expect(seasonWeeks(league({ status: 'complete' }, { playoff_week_start: 0, last_scored_leg: 17 }), null)).toMatchObject({
      lastRegular: 17,
      recentFrom: 13,
    })
  })

  it('does not trust Sleeper’s week number outside the regular season', () => {
    expect(seasonWeeks(league({}, { last_scored_leg: 17 }), { ...STATE, season_type: 'post', week: 1 })?.lastPlayed).toBe(17)
    expect(seasonWeeks(league({}, { last_scored_leg: null }), { ...STATE, season_type: 'off', week: 9 })).toBeNull()
  })
})

describe('a healthy league', () => {
  it('says so, with three findings and nothing unchecked', () => {
    const result = analyzeLeague(healthy())
    expect(result.level).toBe('good')
    expect(result.findings).toHaveLength(3)
    expect(result.findings.every((f) => f.level === 'good')).toBe(true)
    expect(result.missing).toEqual([])
  })
})

describe('quiet teams', () => {
  const without = (...ids: number[]) =>
    healthy({ transactions: weekMap(1, 15, (week) => rosters().filter((r) => week < 10 || !ids.includes(r.roster_id)).map((r) => move(r.roster_id))) })

  it('counts teams with no claim, pickup or trade lately, however busy they were before', () => {
    expect(find(without(3), 'quiet')).toMatchObject({ quiet: 1, teams: 12, level: 'watch', fromWeek: 10, toWeek: 15 })
    expect(find(without(3, 4, 5), 'quiet')).toMatchObject({ quiet: 3, level: 'bad' })
  })

  it('a claim that lost still counts as being there; a commissioner’s edit and a refused trade do not', () => {
    const only = (tx: Record<string, unknown>) =>
      healthy({ transactions: weekMap(1, 15, () => [...rosters().slice(1).map((r) => move(r.roster_id)), { roster_ids: [1], ...tx }]) })
    expect(find(only({ type: 'waiver', status: 'failed' }), 'quiet')!.quiet).toBe(0)
    expect(find(only({ type: 'commissioner', status: 'complete' }), 'quiet')!.quiet).toBe(1)
    expect(find(only({ type: 'trade', status: 'failed' }), 'quiet')!.quiet).toBe(1)
  })

  it('does not call a team with no manager, or one an elimination league has cut, quiet', () => {
    const some = rosters()
    ;(some[0] as Record<string, unknown>).owner_id = null
    ;(some[1] as Record<string, unknown>).settings = { eliminated: 9 }
    ;(some[2] as Record<string, unknown>).players = []
    const input = healthy({ rosters: some, transactions: weekMap(1, 15, () => rosters().slice(3).map((r) => move(r.roster_id))) })
    expect(find(input, 'quiet')).toMatchObject({ teams: 9, quiet: 0 })
  })

  it('is not judged when a week is missing, when too few teams are left, or when best ball has no moves', () => {
    expect(missing(healthy({ transactions: weekMap(1, 15, (w) => (w === 12 ? null : [])) }), 'quiet')).toBe('not_loaded')
    expect(missing(healthy({ rosters: rosters(2) }), 'quiet')).toBe('few_teams')
    expect(missing(healthy({ league: league({}, { best_ball: 1 }), transactions: weekMap(1, 15, () => []) }), 'quiet')).toBe('best_ball')
  })
})

describe('missed lineups', () => {
  const withLineup = (starters: string[], weeks = [12]) =>
    healthy({
      matchups: weekMap(10, 14, (week) =>
        rosters().map((r) => ({ roster_id: r.roster_id, players: FULL, starters: r.roster_id === 1 && weeks.includes(week) ? starters : FULL })),
      ),
    })

  it('counts an empty spot whether Sleeper marks it or leaves it out', () => {
    expect(find(withLineup([...FULL.slice(0, 8), '0']), 'lineups')).toMatchObject({ shortTeams: 1, shortLineups: 1, lineups: 60, level: 'watch' })
    expect(find(withLineup(FULL.slice(0, 7)), 'lineups')).toMatchObject({ shortTeams: 1, shortLineups: 1 })
  })

  it('one team short three weeks running is one team', () => {
    expect(find(withLineup(['0'], [10, 11, 12]), 'lineups')).toMatchObject({ shortTeams: 1, shortLineups: 3 })
  })

  it('is not judged for best ball, for a week we could not read, or when there are no lineups', () => {
    expect(missing(healthy({ league: league({}, { best_ball: 1 }) }), 'lineups')).toBe('best_ball')
    expect(missing(healthy({ matchups: weekMap(10, 14, (w) => (w === 11 ? null : [])) }), 'lineups')).toBe('not_loaded')
    expect(missing(healthy({ matchups: weekMap(10, 14, () => []) }), 'lineups')).toBe('no_lineups')
  })
})

describe('trades, open teams and who came back', () => {
  it('counts completed trades and the teams in them, once each', () => {
    const trade = (ids: number[], status = 'complete') => ({ type: 'trade', status, roster_ids: ids })
    const input = healthy({
      transactions: weekMap(1, 15, (w) => [
        ...rosters().map((r) => move(r.roster_id)),
        ...(w === 3 ? [trade([1, 2]), trade([1, 3]), trade([4, 5], 'failed')] : []),
      ]),
      // Two problems elsewhere would push a merely quiet market out of the three shown.
      previous: null,
    })
    expect(find(input, 'trades')).toMatchObject({ trades: 2, tradingTeams: 3, level: 'watch' })
  })

  it('gives no season total when any week is missing', () => {
    expect(missing(healthy({ transactions: weekMap(1, 15, (w) => (w === 2 ? null : rosters().map((r) => move(r.roster_id)))) }), 'trades')).toBe('not_loaded')
  })

  it('does not hold a quiet market against a league that has trading turned off', () => {
    const none = weekMap(1, 15, () => rosters().map((r) => move(r.roster_id)))
    const off = league({}, { disable_trades: 1 })
    expect(missing(healthy({ league: off, transactions: none }), 'trades')).toBe('trades_off')
    expect(missing(healthy({ transactions: none }), 'trades')).toBeUndefined()
    // Turned off after a season of trading: the trades still happened.
    expect(missing(healthy({ league: off }), 'trades')).toBeUndefined()
  })

  it('says a team is open only when one is', () => {
    expect(find(healthy(), 'open_teams')).toBeUndefined()
    const some = rosters()
    ;(some[0] as Record<string, unknown>).owner_id = null
    expect(find(healthy({ currentRosters: some }), 'open_teams')).toMatchObject({ open: 1, teams: 12, level: 'bad' })
  })

  it('does not call a team an elimination league has cut "no manager", or its manager gone', () => {
    // Real best ball guillotine leagues, week 15: the commissioner takes the manager off a cut team.
    const survivors = rosters().map((r, i) => (i < 3 ? r : { ...r, owner_id: null, players: [] }))
    const guillotine = healthy({ rosters: survivors, currentRosters: survivors })
    expect(find(guillotine, 'open_teams')).toBeUndefined()
    expect(missing(guillotine, 'returning')).toBe('cut_teams')
    // The same in a dynasty league is two or more teams waiting for a manager.
    const dynasty = { ...guillotine, league: league({}, { type: 2 }) }
    expect(find(dynasty, 'open_teams')).toMatchObject({ open: 9 })
    // One empty team on its own is a manager who left, and so is a team that still has its players.
    const oneGone = rosters().map((r, i) => (i === 0 ? { ...r, owner_id: null, players: [] } : r))
    expect(find(healthy({ currentRosters: oneGone }), 'open_teams')).toMatchObject({ open: 1 })
    const left = rosters().map((r, i) => (i < 4 ? { ...r, owner_id: null } : r))
    expect(find(healthy({ currentRosters: left }), 'open_teams')).toMatchObject({ open: 4 })
    // Nobody has players before a draft, so an empty team there is an open seat.
    const undrafted = rosters().map((r, i) => ({ ...r, players: [], ...(i < 2 ? { owner_id: null } : {}) }))
    expect(find(healthy({ currentRosters: undrafted }), 'open_teams')).toMatchObject({ open: 2 })
  })

  it('counts a shared team as back when either manager is', () => {
    const before = rosters()
    ;(before[0] as Record<string, unknown>).owner_id = 'gone'
    ;(before[0] as Record<string, unknown>).co_owners = ['u1']
    ;(before[1] as Record<string, unknown>).owner_id = 'left'
    expect(find(healthy({ previous: { season: '2025', rosters: before } }), 'returning')).toMatchObject({ previous: 12, returned: 11, level: 'watch' })
  })

  it('tells a first season apart from one we could not read', () => {
    expect(missing(healthy({ previous: null }), 'returning')).toBe('first_season')
    expect(missing(healthy({ previous: 'unavailable' }), 'returning')).toBe('not_loaded')
  })
})

describe('the overall answer', () => {
  it('leads with problems and shows three findings at most', () => {
    const open = rosters()
    ;(open[0] as Record<string, unknown>).owner_id = null
    const result = analyzeLeague(healthy({ currentRosters: open, transactions: weekMap(1, 15, () => []) }))
    expect(result.findings.map((f) => f.key)).toEqual(['quiet', 'open_teams', 'trades'])
    expect(result.level).toBe('bad')
  })

  it('will not judge a league on one check', () => {
    const result = analyzeLeague(
      healthy({ transactions: weekMap(1, 15, () => null), matchups: weekMap(10, 14, () => null) }),
    )
    expect(result.level).toBe('unknown')
    expect(result.findings.map((f) => f.key)).toEqual(['returning'])
    expect(result.missing).toHaveLength(3)
  })

  it('never carries an owner id out of the league', () => {
    expect(JSON.stringify(analyzeLeague(healthy()))).not.toMatch(/u\d/)
  })
})
