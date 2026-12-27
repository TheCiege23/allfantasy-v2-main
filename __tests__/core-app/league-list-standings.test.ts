// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Where each league stands, read end to end: the mistakes the owner's own list showed on 2026-12-26, one test each.
 */
vi.mock('server-only', () => ({}))
const db = vi.hoisted(() => ({
  leagues: [] as any[], teams: [] as any[], settings: new Map<string, unknown>(), structures: [] as any[],
  odds: [] as any[], weekly: [] as any[], survivors: [] as any[], native: [] as any[],
}))
vi.mock('@/lib/prisma', () => {
  const none = { findMany: vi.fn(async () => []), groupBy: vi.fn(async () => []) }
  return {
    prisma: {
      league: { findMany: vi.fn(async () => db.leagues) },
      leagueTeam: { findMany: vi.fn(async () => db.teams) },
      weeklyMatchup: { findMany: vi.fn(async () => db.weekly) },
      redraftSeason: { findMany: vi.fn(async () => db.native) },
      survivorPlayer: { findMany: vi.fn(async () => db.survivors) },
      bigBrotherCycle: none, tournamentLeagueParticipant: none, futureDraftPick: none, draftFact: none, roster: none,
      $queryRaw: vi.fn(async (sql: { sql?: string }) => (/league_odds_snapshots/.test(String(sql?.sql)) ? db.odds : db.structures)),
    },
  }
})
vi.mock('@/lib/dashboard/get-dashboard-league-list', () => ({ readListSettings: async () => db.settings }))
vi.mock('@/lib/core-app/finishedNflWeeks', () => ({ loadFinishedNflWeeks: async () => new Set() }))

import { firstPlaceStanding, getLeagueListRanks, playoffsOff, resetLeagueListRanksMemo } from '@/lib/core-app/leagueListOrder'

const NOW = new Date('2026-12-26T12:00:00Z')
function add(id: string, settings: Record<string, unknown>, over: Record<string, unknown> = {}) {
  db.leagues.push({
    id, platform: 'sleeper', platformLeagueId: `p-${id}`, sport: 'NFL', season: 2026, status: 'in_season', lifecycleState: null,
    leagueType: 'redraft', leagueVariant: null, isDynasty: false, guillotineMode: false, bestBallMode: false, playoffSeedingRule: null,
    bigBrotherConfig: null, survivorConfig: null, zombieConfig: null, ...over,
  })
  db.settings.set(id, settings)
}
/** Teams 1 to n, best record first unless the wins are given; "me" is one of them. */
function teams(leagueId: string, wins: number[], me: number, games = 15) {
  wins.forEach((w, i) => db.teams.push({
    leagueId, externalId: String(i + 1), claimedByUserId: i + 1 === me ? 'me' : null, wins: w, losses: games - w, ties: 0,
    pointsFor: 2000 - i, currentRank: null, divisionId: null, eliminatedAt: null,
  }))
}
const ranks = async () => (await getLeagueListRanks('me', db.leagues.map((l) => l.id), NOW)).byLeague
const odds = (id: string, playoff: number) =>
  Array.from({ length: 4 }, (_, i) => ({ scope: `sleeper:p-${id}`, team: String(i + 1), title: 25, playoff }))

beforeEach(() => {
  resetLeagueListRanksMemo()
  db.settings = new Map()
  for (const key of ['leagues', 'teams', 'structures', 'odds', 'weekly', 'survivors', 'native'] as const) db[key] = []
  // A league in its playoffs, so the list is in playoff order.
  add('playoffs', { playoff_start_week: 15, playoff_teams: 4, leg: 16 }, { status: 'post_season' })
  teams('playoffs', [12, 10, 8, 6], 1)
})

describe('a league that re-seeds each playoff round', () => {
  it('🛑 keeps a round-1 winner in the hunt, and gives a round-1 loser the places still open', async () => {
    for (const [id, me] of [['won', 3], ['lost', 6]] as const) {
      add(id, { playoff_start_week: 15, playoff_teams: 6, leg: 16 }, { status: 'post_season' })
      teams(id, [13, 12, 12, 9, 8, 8, 5, 3], me, 14)
      db.structures.push({ leagueId: id, ps: { playoffWeekStart: 15, playoffTeams: 6, winnersBracket: [
        { round: 1, matchup: 1, team1: 4, team2: 5, winner: 4, loser: 5 },
        { round: 1, matchup: 2, team1: 3, team2: 6, winner: 3, loser: 6 },
        { round: 2, matchup: 3, team1: 1, team2: null }, { round: 2, matchup: 4, team1: 2, team2: null },
        { round: 2, matchup: 5, team1: null, team2: null, placement: 5 },
        { round: 3, matchup: 6, placement: 1, team1From: { w: 3 }, team2From: { w: 4 } },
        { round: 3, matchup: 7, placement: 3, team1From: { l: 3 }, team2From: { l: 4 } },
      ] } })
    }
    const by = await ranks()
    expect(by.won).toMatchObject({ group: 'hunt', fact: { kind: 'wins', wins: 2 } })
    expect(by.lost).toMatchObject({ group: 'place', fact: { kind: 'place', best: 5, worst: 6 } })
  })
})

describe('a league with no playoffs', () => {
  const off = { playoff_start_week: 0, playoff_teams: 4, leg: 16 }

  it('is known by Sleeper’s start week 0, never by a missing one', () => {
    expect(playoffsOff({ platform: 'sleeper', settings: { playoff_start_week: 0 } }, {})).toBe(true)
    expect(playoffsOff({ platform: 'sleeper', settings: {} }, { playoffWeekStart: 0 })).toBe(true)
    expect(playoffsOff({ platform: 'sleeper', settings: {} }, {})).toBe(false)
    expect(playoffsOff({ platform: 'sleeper', settings: { playoff_start_week: 0 } }, { playoffWeekStart: 15 })).toBe(false)
    expect(playoffsOff({ platform: 'espn', settings: { playoff_start_week: 0 } }, {})).toBe(false)
  })

  it('🛑 never says "100% to make the playoffs": it says how far first place is', async () => {
    for (const [id, me] of [['leader', 1], ['close', 2], ['tied', 3], ['far', 4]] as const) {
      add(id, off)
      teams(id, id === 'tied' ? [11, 11, 11, 2] : [11, 10, 9, 2], me)
      db.odds.push(...odds(id, 100))
    }
    const by = await ranks()
    expect(by.leader).toMatchObject({ group: 'hunt', fact: { kind: 'first', behind: 0, tied: false } })
    expect(by.close).toMatchObject({ group: 'hunt', fact: { kind: 'first', behind: 1, tied: false } })
    expect(by.tied).toMatchObject({ group: 'hunt', fact: { kind: 'first', behind: 0, tied: true } })
    // Nine wins back with three weeks left: out of it, whatever the odds say.
    expect(by.far!.group).toBe('redraft')
    expect(by.leader!.score).toBeGreaterThan(by.close!.score)
  })

  it('counts two games a week where a league plays them, and settles the places when the season is over', () => {
    const row = (i: number, wins: number, games: number) => ({
      leagueId: 'x', externalId: String(i), claimedByUserId: null, wins, losses: games - wins, ties: 0, pointsFor: 100 - i,
      currentRank: null, divisionId: null, eliminatedAt: null,
    })
    const single = [row(1, 12, 16), row(2, 8, 16)]
    const double = [row(1, 24, 32), row(2, 20, 32)]
    expect(firstPlaceStanding(single, single[1]!, false, 16).alive).toBe(false)
    expect(firstPlaceStanding(double, double[1]!, false, 16).alive).toBe(true)
    expect(firstPlaceStanding(single, single[1]!, true, 18)).toMatchObject({ stage: 'over', place: { best: 2, worst: 2, final: true } })
  })
})

describe('a survivor league that has not started', () => {
  it('does not say who is still alive', async () => {
    add('new', {}, { platform: 'manual', platformLeagueId: 'manual-1', status: 'setup', leagueType: 'survivor', survivorConfig: { id: 'c' } })
    db.survivors = Array.from({ length: 16 }, (_, i) => ({ leagueId: 'new', userId: i ? `u${i}` : 'me', playerState: 'active' }))
    expect((await ranks()).new).toMatchObject({ group: 'redraft', fact: null })
    resetLeagueListRanksMemo()
    db.leagues.at(-1)!.status = 'in_season'
    expect((await ranks()).new).toMatchObject({ group: 'hunt', fact: { kind: 'alive', alive: 16 } })
  })
})

describe('a league made early for next season', () => {
  const native = (wins: number) => ({
    leagueId: 'early', season: 2027, status: 'active', currentWeek: 1, playoffStartWeek: 15, playoffSeeds: [], playoffMatchups: [],
    rosters: ['me', 'them'].map((ownerId, i) => ({ id: `r${i}`, ownerId, managerUserId: null, wins, losses: 0, ties: 0, pointsFor: wins * 100, isEliminated: false })),
  })
  const early = () => add('early', {}, { platform: 'manual', platformLeagueId: 'manual-2', season: 2027, status: 'in_season', isDynasty: true, leagueType: 'dynasty' })

  it('🛑 does not hide this season’s playoffs once its draft is done', async () => {
    early()
    db.native = [native(0)]
    const ranks = await getLeagueListRanks('me', ['playoffs', 'early'], NOW)
    expect(ranks.started).toEqual(['NFL'])
    expect(ranks.byLeague.early!.group).toBe('picks')
    // January: still a league for the season to come.
    resetLeagueListRanksMemo()
    expect((await getLeagueListRanks('me', ['playoffs', 'early'], new Date('2027-01-05T12:00:00Z'))).started).toEqual(['NFL'])
  })

  it('takes over when its own season begins', async () => {
    early()
    db.native = [native(1)]
    expect((await getLeagueListRanks('me', ['playoffs', 'early'], NOW)).started).toEqual([])
    resetLeagueListRanksMemo()
    db.native = [native(0)]
    expect((await getLeagueListRanks('me', ['playoffs', 'early'], new Date('2027-09-10T12:00:00Z'))).started).toEqual([])
  })
})
