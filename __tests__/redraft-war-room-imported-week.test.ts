// @vitest-environment node
/**
 * The War Room printed "W1" for every imported league all season. An imported season's stored
 * `currentWeek` is 1 and nothing maintains it; every other surface resolves the week at read time
 * (`resolveEffectiveRedraftWeek`), and this one read the column. It also picked week-1 projections.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ platform: 'fantrax' as string | null, storedWeek: 1, projectionWeeks: [] as unknown[] }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => {
  const overrides: Record<string, Record<string, (args?: any) => Promise<unknown>>> = {
    league: { findUnique: async () => ({ settings: {}, sport: 'NBA', platform: state.platform }) },
    redraftSeason: {
      findFirst: async () => ({
        id: 's1', sport: 'NBA', season: 2026, status: 'in_season', currentWeek: state.storedWeek, totalWeeks: 21, playoffStartWeek: 20,
        schedule: [],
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
