// @vitest-environment node
/**
 * The War Room printed "W1" for every imported league all season. An imported season's stored
 * `currentWeek` is 1 and nothing maintains it; every other surface resolves the week at read time
 * (`resolveEffectiveRedraftWeek`), and this one read the column. It also picked week-1 projections.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ platform: 'fantrax' as string | null, storedWeek: 1, projectionWeeks: [] as unknown[], settings: {} as Record<string, unknown>, leagueSeason: 2026, schedule: [] as unknown[] }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => {
  const overrides: Record<string, Record<string, (args?: any) => Promise<unknown>>> = {
    league: { findUnique: async () => ({ settings: state.settings, sport: 'NBA', platform: state.platform, season: state.leagueSeason }) },
    redraftSeason: {
      findFirst: async () => ({
        id: 's1', sport: 'NBA', season: 2026, status: 'in_season', currentWeek: state.storedWeek, totalWeeks: 21, playoffStartWeek: 20,
        schedule: state.schedule,
        rosters: [{
          id: 'r1', ownerId: 'u1', ownerName: 'Me', teamName: 'Mine', wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0,
          players: [{ playerId: 'p1', playerName: 'Player One', position: 'PG', team: 'DAL', slotType: 'PG', injuryStatus: null, byeWeek: null }],
        }],
      }),
    },
    fantasyProjection: { findMany: async (args) => { state.projectionWeeks.push(args.where.week); return [] } },
  }
  const model = (name: string) => new Proxy({}, {
    get: (_t, method: string) => overrides[name]?.[method] ?? (async () => (method === 'findMany' ? [] : method === 'count' ? 0 : null)),
  })
  return { prisma: new Proxy({}, { get: (_t, name: string) => model(name) }) }
})
vi.mock('@/lib/league-access', () => ({ resolveLeagueAccess: vi.fn(async () => ({ isMember: true, isCommissioner: false })) }))
vi.mock('@/lib/league/getEffectiveLeagueRosterTemplate', () => ({ getEffectiveLeagueRosterTemplate: vi.fn(async () => ({ template: { slots: [] } })) }))
vi.mock('@/lib/redraft-war-room/redraftFreeAgentPool', () => ({
  fetchAdpByPlayerKey: vi.fn(async () => new Map()),
  rosteredPlayerKeys: vi.fn(() => new Set()),
  fetchRedraftFreeAgentPool: vi.fn(async () => []),
}))
vi.mock('@/lib/injuries/injuryReadPort', () => ({
  listInjuryFacts: vi.fn(async () => ({ facts: [], newestFetchedAt: null, feedStale: false, coverage: { sourceAvailable: true, reason: null } })),
}))
vi.mock('@/lib/season-week/seasonWeekService', () => ({
  resolveSeasonWeekForRedraftSeason: vi.fn(async () => ({ ok: true, fantasyWeek: 10 })),
}))

import { buildRedraftWarRoomContext } from '@/lib/redraft-war-room/redraftWarRoomContext'

async function context() {
  const res = await buildRedraftWarRoomContext({ leagueId: 'L', userId: 'u1' })
  if (!res.ok) throw new Error(res.error)
  return res.context
}

beforeEach(() => {
  state.platform = 'fantrax'
  state.storedWeek = 1
  state.projectionWeeks = []
  state.settings = {}
  state.leagueSeason = 2026
  state.schedule = []
})

describe('the War Room week', () => {
  it('an imported league reads the week its sport is on, for the label and the projections', async () => {
    expect(await context()).toMatchObject({ currentWeek: 10, totalWeeks: 21 })
    expect(state.projectionWeeks).toContain(10)
    expect(state.projectionWeeks).not.toContain(1)
  })

  it.each(['allfantasy', null])('a native league (%s) keeps its stored week, preseason 0 included', async (platform) => {
    state.platform = platform
    state.storedWeek = 6
    expect((await context()).currentWeek).toBe(6)
    state.storedWeek = 0
    expect((await context()).currentWeek).toBe(0)
  })
})

/**
 * The sport's week is not a late-starting league's week. In NBA week 10 a Fantrax league that opened on
 * November 2 was in its period 8, and the War Room showed W10 against its 22 periods and week-20 playoffs.
 */
describe('a Fantrax league that started after its sport did', () => {
  // Fantrax's own date format, each period ending a second before the next begins.
  const DAY = 86_400_000
  const stamp = (ms: number) => new Date(ms - 5 * 3_600_000).toISOString().replace('.000Z', '.0-0500')
  const FIRST = Date.parse('2026-11-02T19:00:00-05:00')
  const scoringPeriods = Array.from({ length: 22 }, (_, i) => ({
    number: i + 1,
    startDate: stamp(FIRST + i * 7 * DAY),
    endDate: stamp(FIRST + (i + 1) * 7 * DAY - 1000),
  }))

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-24T05:00:00Z'), toFake: ['Date'] })
    state.settings = { fantrax_settings: { scoringPeriods } }
  })
  afterEach(() => vi.useRealTimers())

  it("shows Fantrax's period, and still reads projections by the sport's week", async () => {
    expect((await context()).currentWeek).toBe(8)
    expect(state.projectionWeeks).toEqual([10])
  })

  it.each([
    ['before its first period', '2026-10-25T12:00:00Z', 1],
    ['on a Monday night, when Fantrax has already turned the week', '2026-12-22T01:00:00Z', 8],
    ['in the second between two periods', '2026-12-21T23:59:59.500Z', 7],
    ['after its last period', '2027-06-01T12:00:00Z', 22],
  ])('%s', async (_label, now, expected) => {
    vi.setSystemTime(new Date(now))
    expect((await context()).currentWeek).toBe(expected)
  })

  it.each([
    ['has no stored periods', () => { state.settings = {} }],
    ['has periods with no dates', () => { state.settings = { fantrax_settings: { scoringPeriods: [{ number: 1 }, { number: 2 }] } } }],
    ['has periods from another season', () => { state.leagueSeason = 2025 }],
    ['was not imported from Fantrax', () => { state.platform = 'sleeper' }],
    ['is official on AllFantasy', () => { state.settings = { ...state.settings, switching: { official: { at: 'x' } } } }],
    ['plays an AllFantasy schedule', () => { state.schedule = [{ id: 'm', week: 1, status: 'final', homeRosterId: 'a', awayRosterId: 'b', homeScore: 0, awayScore: 0 }] }],
  ])("keeps the sport's week when the league %s", async (_label, change) => {
    change()
    expect((await context()).currentWeek).toBe(10)
  })
})
