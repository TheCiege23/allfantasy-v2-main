// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const db = vi.hoisted(() => ({ teams: [] as any[], weekly: [] as any[], season: null as any }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    leagueTeam: { findMany: vi.fn(async () => db.teams) },
    weeklyMatchup: { findMany: vi.fn(async () => db.weekly) },
    leagueDynastySeason: { findUnique: vi.fn(async () => db.season) },
  },
}))
vi.mock('@/lib/core-app/finishedNflWeeks', () => ({ loadFinishedNflWeeks: async () => new Set() }))

import { getPlayoffBoard } from '@/lib/core-app/playoffBoard'
import type { LeagueContext } from '@/lib/core-app/leagueContext'

const team = (n: number, over: Record<string, unknown> = {}) => ({
  externalId: String(n), teamName: `Team ${n}`, ownerName: null, avatarUrl: null, wins: 12 - n, losses: n, ties: 0, pointsFor: 1000 - n, currentRank: null, divisionId: null, ...over,
})
const league = (over: Record<string, unknown> = {}) => ({
  id: 'L', platform: 'sleeper', platformLeagueId: 'P', season: 2026, sport: 'NFL', status: 'in_season', playoffSeedingRule: null,
  settings: { playoff_week_start: 15, playoff_teams: 4, leg: 12 }, ...over,
})
const read = (over: Record<string, unknown> = {}, mine = '2') => {
  const row = league(over)
  return getPlayoffBoard('L', 'u', {
    leagueId: 'L', userId: 'u', league: async () => row, claimedTeam: async () => ({ externalId: mine }), claimedTeams: async () => [],
  } as unknown as LeagueContext)
}
const stored = (winnersBracket: unknown[], losersBracket: unknown[] = []) => ({ platformLeagueId: 'P', metadata: { playoffStructure: { playoffWeekStart: 15, playoffTeams: 4, winnersBracket, losersBracket } } })
const wk = (week: number, matchupId: number | null, rosterId: string, pointsFor = 0) => ({ week, matchupId, rosterId, pointsFor })

beforeEach(() => {
  db.teams = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => team(n))
  db.weekly = []
  db.season = null
})

describe('before the playoffs', () => {
  it('seeds today’s standings: best against worst, marked as a projection', async () => {
    const b = (await read())!
    expect([b.state, b.published, b.teamCount]).toEqual(['projected', false, 4])
    expect(b.championship.rounds[0]!.games.map((g) => [g.a.team?.seed, g.b.team?.seed])).toEqual([[1, 4], [2, 3]])
    expect(b.you).toMatchObject({ in: 'championship', seed: 2 })
  })

  it('trusts the platform’s own order when every team has one, and the record when one is missing', async () => {
    db.teams = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => team(n, { currentRank: 9 - n }))
    expect((await read())!.you!.seed).toBe(7)
    db.teams[0].currentRank = null
    expect((await read())!.you!.seed).toBe(2)
  })

  it('🛑 never projects a league with divisions, where a winner can pass a better record', async () => {
    expect(await read({ settings: { playoff_week_start: 15, playoff_teams: 4, leg: 12, divisions: 2 } })).toBeNull()
    db.teams = db.teams.map((t, i) => ({ ...t, divisionId: i % 2 ? 'a' : 'b' }))
    expect(await read()).toBeNull()
  })

  it('has nothing to say before a game is played, or without a start week', async () => {
    db.teams = db.teams.map((t) => ({ ...t, wins: 0, losses: 0 }))
    expect(await read()).toBeNull()
    db.teams = [1, 2, 3, 4].map((n) => team(n))
    expect(await read({ settings: { playoff_teams: 4, leg: 12 } })).toBeNull()
  })
})

describe('during them', () => {
  const during = (leg: number, over: Record<string, unknown> = {}) => ({ settings: { playoff_week_start: 15, playoff_teams: 4, leg, ...over } })
  const winners = [
    { round: 1, matchup: 1, team1: 1, team2: 4 }, { round: 1, matchup: 2, team1: 2, team2: 3 },
    { round: 2, matchup: 3, placement: 1, team1From: { w: 1 }, team2From: { w: 2 } },
    { round: 2, matchup: 4, placement: 3, team1From: { l: 1 }, team2From: { l: 2 } },
  ]

  it('draws the published bracket, and moves winners on from the scores the night a round ends', async () => {
    db.season = stored(winners)
    db.weekly = [wk(15, 1, '1', 100), wk(15, 1, '4', 90), wk(15, 2, '2', 120), wk(15, 2, '3', 80)]
    const live = (await read(during(15)))!
    expect([live.state, live.published]).toEqual(['live', true])
    expect(live.championship.rounds[1]!.games[0]!.a.team).toBeNull()
    const next = (await read(during(16)))!
    expect([next.championship.rounds[1]!.games[0]!.a.team?.id, next.championship.rounds[1]!.games[0]!.b.team?.id]).toEqual(['1', '2'])
    expect(next.you).toMatchObject({ status: 'playing', winsToTitle: 1 })
  })

  it('a division league’s published bracket is drawn, with no seed numbers', async () => {
    db.season = stored(winners)
    const b = (await read(during(15, { divisions: 2 })))!
    expect(b.championship.rounds[0]!.games[0]!.a.team).toMatchObject({ id: '1', seed: null })
  })

  it('a stored bracket is still a projection until the playoffs start', async () => {
    db.season = stored(winners)
    expect((await read(during(12)))!.state).toBe('projected')
  })

  it('reads who played whom where the platform publishes no bracket, and drops it when that contradicts the standings', async () => {
    const espn = { platform: 'espn', ...during(15) }
    db.weekly = [wk(15, 1, '1', 60), wk(15, 1, '4', 50), wk(15, 2, '2', 40), wk(15, 2, '3', 30), wk(15, 3, '5', 20), wk(15, 3, '6', 10)]
    const b = (await read(espn))!
    expect([b.state, b.published]).toEqual(['live', false])
    expect(b.championship.rounds[0]!.games.map((g) => [g.a.team?.id, g.b.team?.id])).toEqual([['1', '4'], ['2', '3']])
    db.weekly = [wk(15, 1, '1', 60), wk(15, 1, '5', 50), wk(15, 2, '2', 40), wk(15, 2, '3', 30)]
    expect(await read(espn)).toBeNull()
  })
})
