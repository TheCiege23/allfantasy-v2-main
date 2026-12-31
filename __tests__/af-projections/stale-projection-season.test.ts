/**
 * Every shared reader of the season projections takes the season calculated LAST, never the highest number.
 *
 * Production on 2026-12-30: 7,983 college basketball and 1,050 hockey rows named 2027, written once weeks
 * before and never refreshed, sat above the morning's 2026 rows and were what these readers returned.
 * The store below sorts and filters for real, so a reader that goes back to `season: 'desc'` fails here.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, any>
const store = vi.hoisted(() => ({ rows: [] as Record<string, any>[] }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => {
  const matches = (row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([key, want]) => {
      if (key === 'OR') return (want as Row[]).some((w) => matches(row, w))
      if (key === 'AND') return ([] as Row[]).concat(want as any).every((w) => matches(row, w))
      if (want == null || typeof want !== 'object') return row[key] === want
      if ('in' in want) return want.in.includes(row[key])
      if ('gt' in want) return row[key] > want.gt
      if ('equals' in want) return String(row[key]).toLowerCase() === String(want.equals).toLowerCase()
      return true
    })
  const sorted = (rows: Row[], orderBy: any) => {
    const keys = ([] as Row[]).concat(orderBy ?? []).map((o) => Object.entries(o)[0]!)
    return [...rows].sort((a, b) => {
      for (const [key, dir] of keys) {
        const way = (typeof dir === 'string' ? dir : dir.sort) === 'desc' ? -1 : 1
        if (a[key] == null || b[key] == null) { if (a[key] !== b[key]) return a[key] == null ? 1 : -1; continue }
        if (+a[key] !== +b[key] && a[key] !== b[key]) return a[key] < b[key] ? -way : way
      }
      return 0
    })
  }
  const findMany = async (args: any = {}) => sorted(store.rows.filter((r) => matches(r, args.where)), args.orderBy).slice(0, args.take ?? Infinity)
  const playerIdentityMap = { findMany: async (args: any) => args.where.rollingInsightsId.in.map((ri: string) => ({ id: ri.replace('ri-', ''), rollingInsightsId: ri })) }
  return { prisma: { playerIdentityMap, aFProjectionSnapshot: { findMany, findFirst: async (args: any) => (await findMany(args))[0] ?? null } } }
})

import { prisma } from '@/lib/prisma'
import { currentProjectionSeason, currentSeasonBySport } from '@/lib/af-projections/currentProjectionSeason'
import * as readers from '@/lib/af-projections/readAfProjections'
import { loadBaselineIndex, baselineFor } from '@/lib/chimmy/afBaselineIndex'
import { newestSeasonRateSeason } from '@/lib/waivers/seasonRatePool'

const row = (playerId: string, season: number, computedAt: string, afProjection: number, over: Row = {}): Row => ({
  playerId, playerName: `Player ${playerId}`, position: 'C', sport: 'NHL', season, week: null, afProjection,
  baselineProjection: afProjection, weatherAdjustment: 0, rosProjection: afProjection * 43, rosWeeksRemaining: 43,
  confidenceLevel: 'high', adjustmentReason: null, isOutdoorGame: false, computedAt: new Date(computedAt), ...over,
})

beforeEach(() => {
  store.rows = [
    row('mcdavid', 2027, '2026-10-18T07:53:00Z', 19.13),
    row('mcdavid', 2026, '2026-12-30T07:53:00Z', 17.56),
  ]
})

describe('a leftover season does not hide the current one', () => {
  it('for the projections page', async () => {
    const out = await readers.listAfProjections({ sport: 'NHL' })
    expect(out.season).toBe(2026)
    expect(out.rows.map((r) => r.afProjection)).toEqual([17.56])
  })

  it('for a player Chimmy looks up by name', async () => {
    const out = await readers.findAfProjectionsByName({ playerName: 'Player mcdavid', sport: 'NHL' })
    expect(out.season).toBe(2026)
    expect(out.rows.map((r) => r.afProjection)).toEqual([17.56])
  })

  it('for Chimmy’s per-game index', async () => {
    const index = await loadBaselineIndex('NHL')
    expect(index.season).toBe(2026)
    expect(baselineFor(index, 'Player mcdavid')?.perGame).toBe(17.6)
  })

  it('for the waiver board', async () => {
    expect(await newestSeasonRateSeason(prisma as any, 'NHL')).toBe(2026)
  })

  it('for a batch of players by id', async () => {
    const byId = await readers.loadAfBaselineProjectionsByRollingInsightsIds({ sport: 'NHL', rollingInsightsIds: ['ri-mcdavid'] })
    expect(byId.get('ri-mcdavid')).toMatchObject({ afProjection: 17.56, season: 2026 })
  })
})

describe('the season calculated last', () => {
  it('is next year’s once that is what the job writes, as baseball does in winter', async () => {
    store.rows = [row('judge', 2026, '2026-11-02T07:53:00Z', 9.8, { sport: 'MLB' }), row('judge', 2027, '2026-12-30T07:53:00Z', 10.01, { sport: 'MLB' })]
    expect(await currentProjectionSeason(prisma as any, 'MLB')).toBe(2027)
  })

  it('reads the season rows only, and every name a sport is filed under', async () => {
    store.rows = [
      row('a', 2026, '2026-12-29T07:53:00Z', 20, { sport: 'NCAABB' }),
      row('a', 2025, '2026-12-30T07:53:00Z', 20, { sport: 'NCAAB', week: 3 }),
    ]
    expect(await currentProjectionSeason(prisma as any, ['NCAAB', 'NCAABB'])).toBe(2026)
    expect(await currentProjectionSeason(prisma as any, 'NCAAB')).toBeNull()
  })

  it('is chosen the same way from grouped rows', () => {
    const groups = [
      { sport: 'NHL', season: 2027, _max: { computedAt: new Date('2026-10-18T07:53:00Z') } },
      { sport: 'NHL', season: 2026, _max: { computedAt: new Date('2026-12-30T07:53:00Z') } },
      { sport: 'MLB', season: 2026, _max: { computedAt: new Date('2026-11-02T07:53:00Z') } },
      { sport: 'MLB', season: 2027, _max: { computedAt: new Date('2026-12-30T07:53:00Z') } },
      { sport: 'EMPTY', season: 2027, _max: { computedAt: null } },
    ]
    expect([...currentSeasonBySport(groups)]).toEqual([['NHL', 2026], ['MLB', 2027]])
  })
})
