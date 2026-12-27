// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * A Yahoo team is stored under its whole key ("470.l.1361311.t.10") and its weekly rows under the number at the end
 * of it ("10"). The list compared the two as they are, so every Yahoo league said "Matchup not available yet" and
 * showed no projection (found on the owner's account, 2026-12-25). And a league that really has no game on file for
 * you still has a lineup, so its row shows that lineup's total.
 */
const h = vi.hoisted(() => ({
  weekly: [] as Array<{ leagueId: string; seasonYear: number; week: number; rosterId: string; matchupId: number | null; pointsFor: number; pointsAgainst: number; updatedAt: Date }>,
  teams: [] as Array<Record<string, unknown>>,
  meta: [] as Array<Record<string, unknown>>,
  lineups: {} as Record<string, string[]>,
  boards: vi.fn(),
  sportWeek: vi.fn(),
  native: [] as Array<Record<string, unknown>>,
  players: [] as Array<{ rosterId: string; playerId: string; slotType: string }>,
}))
vi.mock('@/lib/af-projections/leagueRosterWeek', () => ({ loadLeagueRosterWeeks: h.boards }))
vi.mock('@/lib/core-app/afIntelligenceViewer', () => ({ viewerHasAfIntelligence: vi.fn(async () => true) }))
vi.mock('@/lib/core-app/leagueWeekMetadata', () => ({ readLeagueWeekMetadata: vi.fn(async (ids: string[], space?: string) =>
  h.meta.filter((m) => ids.includes(String(space === 'platform' ? m.platformLeagueId : m.id)))) }))
vi.mock('@/lib/season-week/seasonWeekService', () => ({ resolveSportWeek: h.sportWeek }))
vi.mock('@/lib/redraft/weekLineupSlots', () => ({ loadWeekLineups: vi.fn(async () => new Map()), weekSlotType: (p: { slotType: string }) => p.slotType }))
vi.mock('@/lib/prisma', () => {
  const weeksOf = (where: { OR?: unknown[]; pointsFor?: unknown }) => {
    const scored = Array.isArray(where.OR)
    const rows = h.weekly.filter((r) => (r.pointsFor > 0 || r.pointsAgainst > 0) === scored)
    return [...new Map(rows.map((r) => [`${r.leagueId}:${r.seasonYear}:${r.week}`, { leagueId: r.leagueId, seasonYear: r.seasonYear, week: r.week }])).values()]
  }
  return {
    prisma: {
      weeklyMatchup: {
        groupBy: vi.fn(async (args: { _max?: unknown; where: { OR?: unknown[] } }) => args._max
          ? [...new Set(h.weekly.map((r) => r.leagueId))].map((leagueId) => ({ leagueId, _max: { seasonYear: 2026 } }))
          : weeksOf(args.where)),
        findMany: vi.fn(async ({ where }: { where: { OR: Array<{ leagueId: string; week?: number }> } }) =>
          h.weekly.filter((r) => where.OR.some((w) => w.leagueId === r.leagueId && (w.week == null || w.week === r.week)))),
      },
      matchupFact: { findMany: vi.fn(async () => []) },
      leagueTeam: { findMany: vi.fn(async ({ where }: { where: { leagueId?: { in: string[] } } }) =>
        h.teams.filter((t) => !where.leagueId || (where.leagueId.in.includes(String(t.leagueId)) && t.claimedByUserId === 'me'))) },
      league: { findMany: vi.fn(async () => []) },
      redraftSeason: { findMany: vi.fn(async () => h.native) },
      redraftRosterPlayer: { findMany: vi.fn(async () => h.players) },
      $queryRawUnsafe: vi.fn(async (sql: string, ids: string[]) => sql.includes('FROM rosters')
        ? Object.entries(h.lineups).filter(([key]) => ids.includes(key.split('|')[0]!)).map(([key, starters]) => ({ leagueId: key.split('|')[0], platformUserId: key.split('|')[1], starters }))
        : ids.map((id) => ({ id, sport: h.meta.find((m) => m.id === id)?.sport ?? 'NFL', platform: 'yahoo', leagueType: 'redraft', formatSettings: {} }))),
    },
  }
})

import { getRailLineups } from '@/lib/core-app/railLineups'
import { getRailMatchups } from '@/lib/core-app/railMatchups'
import { rosterIdMapKeys, rosterIdsMatch, rowsUnderTeamIds } from '@/lib/core-app/rosterIdMatch'

const YAHOO = '470.l.1361311'
const team = (n: number, over: Record<string, unknown> = {}) => ({
  leagueId: 'yahoo', externalId: `${YAHOO}.t.${n}`, teamName: `Team ${n}`, ownerName: null, avatarUrl: null, platformUserId: `${YAHOO}.t.${n}`,
  claimedByUserId: n === 10 ? 'me' : null, league: { id: 'yahoo', platform: 'yahoo', platformLeagueId: YAHOO }, ...over,
})
const game = (rosterId: string, matchupId: number) => ({ leagueId: YAHOO, seasonYear: 2026, week: 16, rosterId, matchupId, pointsFor: 0, pointsAgainst: 0, updatedAt: new Date('2026-12-25T12:00:00Z') })
const leagues = [{ id: 'yahoo', platformLeagueId: YAHOO }]

beforeEach(() => {
  vi.clearAllMocks()
  h.weekly = [game('10', 1), game('3', 1), game('4', 2), game('5', 2)]
  h.teams = [team(3), team(4), team(5), team(10)]
  h.meta = [{ id: 'yahoo', platformLeagueId: YAHOO, season: 2026, status: 'in_season', sport: 'NFL', settings: { leg: 16 } }]
  h.lineups = { [`yahoo|${YAHOO}.t.10`]: ['a', 'b'], [`yahoo|${YAHOO}.t.3`]: ['c'] }
  h.boards.mockImplementation(async (asks: Array<{ leagueId: string; ids: string[] }>) =>
    new Map(asks.map((ask) => [ask.leagueId, new Map(ask.ids.map((id) => [id, { points: 10 }]))])))
  h.sportWeek.mockResolvedValue({ ok: true, state: 'live', sportWeek: 9, nextSportWeek: 10 })
  h.native = []
  h.players = []
})

describe('a team and its weekly rows', () => {
  it('match on the number at the end of a Yahoo key, and never across two keys', () => {
    expect(rosterIdsMatch(`${YAHOO}.t.10`, '10')).toBe(true)
    expect(rosterIdsMatch(`${YAHOO}.t.10`, `${YAHOO}.t.10`)).toBe(true)
    expect(rosterIdsMatch(`${YAHOO}.t.10`, '1')).toBe(false)
    expect(rosterIdsMatch(`${YAHOO}.t.10`, '470.l.99.t.10')).toBe(false)
    expect(rosterIdMapKeys(`${YAHOO}.t.10`)).toEqual([`${YAHOO}.t.10`, '10'])
  })

  it('leave every other platform’s ids alone', () => {
    expect(rosterIdMapKeys('0001')).toEqual(['0001', '1'])
    expect(rosterIdMapKeys('7')).toEqual(['7'])
    const rows = [{ rosterId: '7' }, { rosterId: '8' }]
    expect(rowsUnderTeamIds(rows, ['7', '8'])).toEqual(rows)
    expect(rowsUnderTeamIds([{ rosterId: '10' }], [`${YAHOO}.t.10`])).toEqual([{ rosterId: `${YAHOO}.t.10` }])
  })
})

describe('a Yahoo league in the list', () => {
  it('shows your game, your opponent’s name and both projections', async () => {
    const row = (await getRailMatchups('me', leagues)).byLeague.yahoo
    expect(row).toMatchObject({ yourTeam: 'Team 10', opponentTeam: 'Team 3', unpaired: false, week: 16 })
    expect(row?.yourProjection?.afEngine).toBe(20)
    expect(row?.opponentProjection?.afEngine).toBe(10)
  })
})

describe('a league with no game on file', () => {
  it('shows your projected lineup, priced on the week the sport is in', async () => {
    h.weekly = []
    h.meta[0]!.sport = 'NBA'
    const rail = await getRailMatchups('me', leagues)
    expect(rail.byLeague.yahoo).toBeUndefined()
    const row = (await getRailLineups('me', ['yahoo'], rail)).yahoo
    expect(row).toMatchObject({ noGame: true, yourTeam: 'Team 10', opponentTeam: null, scored: false, week: 9 })
    expect(row?.yourProjection?.afEngine).toBe(20)
    expect(h.boards.mock.calls.at(-1)![0]).toMatchObject([{ leagueId: 'yahoo', season: 2026, week: 9 }])
  })

  it.each(['complete', 'pre_draft', null])('shows nothing for a league that is not playing (%s)', async (status) => {
    h.weekly = []
    h.meta[0]!.status = status
    expect(await getRailLineups('me', ['yahoo'], { byLeague: {} })).toEqual({})
    expect(h.boards).not.toHaveBeenCalled()
  })

  it('leaves out a lineup nobody could price, and reads nothing for a league that has its game', async () => {
    h.boards.mockResolvedValue(new Map())
    h.meta[0]!.sport = 'NBA'
    expect(await getRailLineups('me', ['yahoo'], { byLeague: {} })).toEqual({})
    h.boards.mockClear()
    const rail = { byLeague: { yahoo: {} as never } }
    expect(await getRailLineups('me', ['yahoo'], rail)).toEqual({})
    expect(await getRailLineups('me', ['yahoo'], null)).toEqual({})
    expect(h.boards).not.toHaveBeenCalled()
  })

  it('covers a league hosted here that has no opponents, until your team is out', async () => {
    const mine = { id: 'r1', ownerId: 'me', ownerName: 'Me', teamName: 'Castaways', avatarUrl: null, isEliminated: false }
    h.native = [{ id: 's', leagueId: 'survivor', season: 2026, status: 'active', currentWeek: 9, playoffStartWeek: 0, sport: 'NBA', rosters: [mine] }]
    h.players = [{ rosterId: 'r1', playerId: 'a', slotType: 'PG' }, { rosterId: 'r1', playerId: 'b', slotType: 'bench' }]
    const row = (await getRailLineups('me', ['survivor'], { byLeague: {} })).survivor
    expect(row).toMatchObject({ noGame: true, yourTeam: 'Castaways', week: 9 })
    expect(row?.yourProjection?.afEngine).toBe(10)
    // Marked native, the list would poll it for a live game it does not have and call the league delayed.
    expect(row?.native).toBeUndefined()
    mine.isEliminated = true
    expect(await getRailLineups('me', ['survivor'], { byLeague: {} })).toEqual({})
  })
})
