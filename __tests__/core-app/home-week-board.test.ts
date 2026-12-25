// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MatchupFactRow, WeeklyResultRow } from '@/lib/core-app/weeklyResultRows'

const h = vi.hoisted(() => ({
  results: [] as unknown[], facts: [] as unknown[], teams: [] as Array<Record<string, unknown>>, metadata: [] as unknown[],
  finished: new Set<string>(), settle: vi.fn(async () => null), built: 0,
}))
vi.mock('@/lib/core-app/weeklyResultRows', () => ({
  readWeeklyResults: async () => h.results, readMatchupFacts: async () => h.facts,
}))
vi.mock('@/lib/core-app/leagueWeekMetadata', () => ({ readLeagueWeekMetadata: async () => h.metadata }))
vi.mock('@/lib/core-app/finishedNflWeeks', () => ({ loadFinishedNflWeeks: async () => h.finished }))
vi.mock('@/lib/core-app/seasonPhase', () => ({ getFirstStatedKickoff: async () => null }))
vi.mock('@/lib/core-app/eliminationSettleLoader', () => ({ loadEliminationSettle: h.settle }))
vi.mock('@/lib/prisma', () => ({ prisma: { leagueTeam: {
  findMany: async ({ where }: { where: { claimedByUserId?: string } }) =>
    where.claimedByUserId ? h.teams.filter((t) => t.claimedByUserId === where.claimedByUserId) : h.teams,
} } }))

import { finishedWeekKey } from '@/lib/core-app/finishedNflWeeks.types'
import { rowsForThisWeek } from '@/lib/core-app/thisWeekRows'
import { getHomeWeekBoard, getWeekBoard } from '@/lib/core-app/weekBoard'

/** Repeatable "random": the same seed always builds the same portfolio. */
function dice(seed: number) {
  let s = seed
  const next = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648)
  return { chance: (p: number) => next() < p, below: (n: number) => Math.floor(next() * n), points: () => Math.round((60 + next() * 90) * 100) / 100 }
}

const SEASON = 2026
const TEAMS = ['1', '2', '3', '4', '5', '6']

/** Leagues in every state this reader has to survive: no stated week, gaps, one-sided games, shared ids, odd formats. */
function portfolio(seed: number) {
  const roll = dice(seed)
  const leagues: Array<{ id: string; name: string; platform: string; platformLeagueId: string; leagueType: string; sport: string }> = []
  const results: WeeklyResultRow[] = []
  const facts: MatchupFactRow[] = []
  h.teams = []
  h.metadata = []
  h.finished = new Set(roll.chance(0.5) ? [finishedWeekKey(SEASON, 5), finishedWeekKey(SEASON, 2)] : [])
  for (let l = 0; l < 9; l += 1) {
    const shared = l === 8 && roll.chance(0.5) // Two providers, one id: neither may claim its rows.
    const league = {
      id: `L${l}`, name: `League ${l}`, platform: shared ? 'yahoo' : 'sleeper', platformLeagueId: shared ? 'p0' : `p${l}`,
      leagueType: roll.chance(0.15) ? 'guillotine' : roll.chance(0.1) ? 'roto' : 'redraft', sport: roll.chance(0.8) ? 'NFL' : 'NBA',
    }
    leagues.push(league)
    for (const externalId of TEAMS) h.teams.push({
      externalId, teamName: `Team ${externalId}`, ownerName: null, avatarUrl: null, wins: 0, losses: 0, ties: 0,
      claimedByUserId: externalId === '1' && !roll.chance(0.1) ? 'me' : null, league,
    })
    const young = roll.chance(0.25) // Its first season, two weeks in: too little history to call a game.
    const now = young ? 2 : 5
    const week = roll.chance(0.75) ? now : null
    if (!roll.chance(0.1)) h.metadata.push({
      id: league.id, platformLeagueId: league.platformLeagueId, season: roll.chance(0.9) ? SEASON : null,
      status: 'in_season', sport: league.sport, settings: { leg: week == null ? null : String(week) },
      // A Fantrax league shows its own calendar's week, whatever the last sync said.
      ...(roll.chance(0.25) ? { calendarWeek: 1 + roll.below(8) } : {}),
    })
    for (const season of young ? [SEASON] : [SEASON, SEASON - 1, SEASON - 2]) {
      const live = season === SEASON ? !roll.chance(0.15) : roll.chance(0.3)
      const imported = roll.chance(0.7)
      const copies = roll.chance(0.2) ? 2 : 1
      for (let w = 1; w <= 8; w += 1) {
        const order = [...TEAMS].sort(() => (roll.chance(0.5) ? 1 : -1))
        for (let g = 0; g < 3; g += 1) {
          const [a, b] = [order[g * 2], order[g * 2 + 1]]
          const played = season < SEASON || w < now || (w === now && roll.chance(0.5))
          const [x, y] = played ? [roll.points(), roll.chance(0.05) ? 0 : roll.points()] : [0, 0]
          const row = (rosterId: string, pointsFor: number, pointsAgainst: number): WeeklyResultRow => ({
            leagueId: league.platformLeagueId, seasonYear: season, week: w, rosterId, pointsFor, pointsAgainst,
            matchupId: league.leagueType === 'guillotine' ? null : g + 1, win: pointsFor > pointsAgainst ? 1 : 0,
          })
          if (live && !roll.chance(0.05)) results.push(row(a, x, y))
          if (live && !roll.chance(0.05)) results.push(row(b, y, x))
          if (imported) for (let c = 0; c < copies; c += 1)
            facts.push({ leagueId: league.id, season, weekOrPeriod: w, teamA: a, teamB: b, scoreA: x, scoreB: y })
        }
      }
    }
  }
  h.results = results
  h.facts = facts
  return leagues
}

beforeEach(() => { h.settle.mockClear() })

describe('getHomeWeekBoard', () => {
  it('says exactly what the full board says about your games, in 300 mixed portfolios', async () => {
    const seen = { coinFlips: 0, leaning: 0, unprojected: 0, withoutSchedule: 0 }
    for (let seed = 1; seed <= 300; seed += 1) {
      const leagues = portfolio(seed)
      const home = await getHomeWeekBoard('me', leagues)
      const full = await getWeekBoard('me', leagues)
      for (const key of Object.keys(home) as Array<keyof typeof home>) expect(home[key], `${key}, portfolio ${seed}`).toEqual(full[key])
      for (const key of ['coinFlips', 'leaning', 'unprojected'] as const) seen[key] += home[key].length
      seen.withoutSchedule += home.withoutSchedule
    }
    // Each kind of answer has to have come up, or agreeing about it proves nothing.
    for (const [kind, count] of Object.entries(seen)) expect(count, kind).toBeGreaterThan(50)
  })

  it('offers only what it can answer, and skips the elimination reads the home never shows', async () => {
    for (let seed = 1; seed <= 20; seed += 1) await getHomeWeekBoard('me', portfolio(seed))
    expect(h.settle).not.toHaveBeenCalled()
    const board = await getHomeWeekBoard('me', portfolio(1))
    for (const key of ['model', 'eliminationWeeks', 'rivalryPlans', 'leagueBoard']) expect(board).not.toHaveProperty(key)
  })
})

describe('an imported game and the live one', () => {
  const league = { id: 'L0', name: 'League', platform: 'sleeper', platformLeagueId: 'p0', leagueType: 'redraft', sport: 'NBA' }
  const board = (liveRosters: string[]) => {
    h.teams = ['1', '2'].map((externalId) => ({ externalId, teamName: `Team ${externalId}`, claimedByUserId: externalId === '1' ? 'me' : null, league }))
    h.metadata = [{ id: 'L0', platformLeagueId: 'p0', season: SEASON, status: 'in_season', sport: 'NBA', settings: { leg: '9' } }]
    const game = (week: number, a: number, b: number) => ({ leagueId: 'L0', season: SEASON, weekOrPeriod: week, teamA: '1', teamB: '2', scoreA: a, scoreB: b })
    h.facts = [game(1, 100, 90), game(2, 110, 95), game(3, 120, 85), game(4, 999, 999), game(9, 0, 0)]
    h.results = liveRosters.map((rosterId) => (
      { leagueId: 'p0', seasonYear: SEASON, week: 4, rosterId, matchupId: 1, pointsFor: 105, pointsAgainst: 88, win: 1 }))
    return getHomeWeekBoard('me', [league])
  }

  it.each([['both teams', ['1', '2'], 4], ['only you', ['1'], 4], ['only your opponent', ['2'], 3]] as const)(
    'counts a week once when %s already have a live row for it',
    async (_who, live, weeks) => {
      const [game] = [...(await board([...live])).leaning, ...(await board([...live])).coinFlips]
      expect(game.yourSampleWeeks).toBe(weeks)
      expect(Math.max(game.projection!.you, game.projection!.them)).toBeLessThan(200) // 999 never got in.
    },
  )
})

describe('rowsForThisWeek', () => {
  const result = (rosterId: string, season: number, week: number, matchupId: number): WeeklyResultRow =>
    ({ leagueId: 'p1', seasonYear: season, week, rosterId, matchupId, pointsFor: 100, pointsAgainst: 90, win: 1 })
  const narrow = (over: Partial<Parameters<typeof rowsForThisWeek>[0]> = {}) => {
    const results: WeeklyResultRow[] = []
    for (const season of [2024, 2025, 2026]) for (let week = 1; week <= 10; week += 1)
      TEAMS.forEach((id, i) => results.push(result(id, season, week, 1 + Math.floor(i / 2))))
    return rowsForThisWeek({
      results, facts: [], scopeOfResult: () => 'sleeper:p1', scopeOfFact: () => 'sleeper:p1',
      markers: new Map([['sleeper:p1', { season: 2026, weeks: [5, 6] }]]), mine: new Set(['sleeper:p1:1']), ...over,
    }).results
  }

  it('keeps your season, your opponent’s, and this week; nothing about anyone else', () => {
    const kept = narrow()
    expect(kept.filter((r) => r.rosterId === '1')).toHaveLength(30)
    expect(kept.filter((r) => r.rosterId === '2')).toHaveLength(30)
    expect(kept.filter((r) => !['1', '2'].includes(r.rosterId)).map((r) => [r.seasonYear, r.week]))
      .toEqual([5, 6].flatMap((week) => TEAMS.slice(2).map(() => [2026, week])))
  })

  it('keeps a whole league when its week is unknown, or it runs on AllFantasy', () => {
    expect(narrow({ markers: new Map() })).toHaveLength(180)
    expect(narrow({ scopeOfResult: () => 'native:L1', markers: new Map([['native:L1', { season: 2026, weeks: [5, 6] }]]) })).toHaveLength(180)
  })
})
