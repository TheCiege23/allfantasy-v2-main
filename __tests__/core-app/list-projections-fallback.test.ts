// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Every league in the list shows a projection when one is on file (owner's report, 2026-12-24: "not all leagues
 * show a projected points"). AllFantasy's week board prices nobody in a league whose scoring rules are not stored,
 * and the row then drew "PROJ —" while the standard projection for the same starters sat in the database.
 */
const h = vi.hoisted(() => ({
  raw: vi.fn(),
  boards: new Map<string, Map<string, { points: number | null }>>(),
  feed: [] as Array<{ playerId: string; season: string; week: number; projectedPoints: number }>,
  asked: [] as Array<{ playerId: { in: string[] }; week: number }>,
}))
vi.mock('@/lib/af-projections/leagueRosterWeek', () => ({ loadLeagueRosterWeeks: vi.fn(async () => h.boards) }))
vi.mock('@/lib/core-app/byeWeeks', () => ({ getByeWeeks: vi.fn(async () => null) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRawUnsafe: h.raw,
    fantasyProjection: {
      findMany: vi.fn(async ({ where }: { where: { playerId: { in: string[] }; season: string; week: number; source: unknown } }) => {
        if (where.source === 'allfantasy') return []
        h.asked.push(where)
        return h.feed
          .filter((r) => where.playerId.in.includes(r.playerId) && r.season === where.season && r.week === where.week)
          .map((r) => ({ ...r, stats: {}, source: 'sleeper' }))
      }),
      // The newest week on file, which the standard reader falls back to.
      findFirst: vi.fn(async () => {
        const last = h.feed.at(-1)
        return last ? { season: last.season, week: last.week } : null
      }),
    },
    aFProjectionSnapshot: { findMany: vi.fn(async () => []), findFirst: vi.fn(async () => null) },
    sportsPlayer: { findMany: vi.fn(async () => []) },
    sportsInjury: { findMany: vi.fn(async () => []) },
  },
}))

import { loadListProjections } from '@/lib/core-app/railMatchups'

type L = { id: string; sport?: string; leagueType?: string; starters: string[]; week?: number; sportWeek?: number }

function load(leagues: L[]) {
  // Two reads per pass (the rules, then the lineups), each asked for some of the leagues.
  h.raw.mockReset().mockImplementation(async (sql: string, ids: string[]) => {
    const some = leagues.filter((l) => ids.includes(l.id))
    if (sql.includes('FROM rosters')) return some.map((l) => ({ leagueId: l.id, platformUserId: 'user', starters: l.starters }))
    return some.map((l) => ({
      id: l.id, sport: l.sport ?? 'NFL', platform: 'sleeper', scoring_settings: null, scoringSettings: null, yahoo_settings: null,
      confirmedType: null, leagueType: l.leagueType ?? 'redraft', guillotineMode: false, formatSettings: {},
    }))
  })
  return loadListProjections({
    afIntelligence: true, season: 2026, week: 16,
    fixtures: leagues.map((l) => ({ dbLeagueId: l.id, platformLeagueId: l.id, rosterIds: ['team'], week: l.week, sportWeek: l.sportWeek })),
    teamByKey: new Map(leagues.map((l) => [`${l.id}:team`, { externalId: 'team', rosterKeys: ['user'] }])),
  })
}

beforeEach(() => {
  h.boards = new Map()
  h.asked = []
  h.feed = [
    { playerId: '11', season: '2026', week: 16, projectedPoints: 18.5 },
    { playerId: '12', season: '2026', week: 16, projectedPoints: 9 },
  ]
})

describe('a league AllFantasy’s board has nothing for', () => {
  it('shows the standard projection, and does not call it AllFantasy’s own', async () => {
    const r = await load([{ id: 'NO_RULES', starters: ['11', '12'] }])
    const side = r.byLeague.get('NO_RULES')!.sides.get('team')!
    expect(side).toMatchObject({ projected: 27.5, afProjected: null, pricedFrom: 2, starterCount: 2 })
    expect(side.afEngine ?? null).toBeNull()
    expect(r.projectionWeek).toEqual({ season: '2026', week: 16 })
  })

  it('leaves a league the board did price alone, and asks only about the other one', async () => {
    h.boards = new Map([['PRICED', new Map([['11', { points: 21 }]])]])
    const r = await load([{ id: 'PRICED', starters: ['11'] }, { id: 'NO_RULES', starters: ['12'] }])
    expect(r.byLeague.get('PRICED')!.sides.get('team')).toMatchObject({ afEngine: 21 })
    expect(r.byLeague.get('NO_RULES')!.sides.get('team')).toMatchObject({ projected: 9 })
    expect(h.asked.flatMap((w) => w.playerId.in)).toEqual(['12'])
  })

  it('reads nothing more when every league is priced', async () => {
    h.boards = new Map([['PRICED', new Map([['11', { points: 21 }]])]])
    await load([{ id: 'PRICED', starters: ['11'] }])
    expect(h.asked).toEqual([])
  })

  it('never shows another week’s number', async () => {
    h.feed = h.feed.map((r) => ({ ...r, week: 17 }))
    const r = await load([{ id: 'NO_RULES', starters: ['11', '12'] }])
    expect(r.byLeague.get('NO_RULES')).toBeUndefined()
  })

  it('prices a league that numbers its weeks differently on the sport’s week', async () => {
    const r = await load([{ id: 'OWN_CALENDAR', starters: ['11'], week: 15, sportWeek: 16 }])
    expect(r.byLeague.get('OWN_CALENDAR')!.sides.get('team')).toMatchObject({ projected: 18.5 })
    expect(h.asked.map((w) => w.week)).toEqual([16])
  })

  it('keeps a league that is not played for points, or not NFL, without a number', async () => {
    const r = await load([{ id: 'ROTO', leagueType: 'roto', starters: ['11'] }, { id: 'NBA', sport: 'NBA', starters: ['11'] }])
    expect(r.byLeague.get('ROTO')).toBeUndefined()
    expect(r.byLeague.get('NBA')).toBeUndefined()
    expect([...(r.byCategory ?? [])]).toEqual(['ROTO'])
  })
})
