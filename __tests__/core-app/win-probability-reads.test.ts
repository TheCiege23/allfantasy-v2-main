// @vitest-environment node
/**
 * What the home page's win probability waits for (2026-12-26). Four matchups are priced at once, and each one ran the
 * season-wide "defense against position" query for itself, scored about 1,900 players to price forty, read the two
 * rosters it had just read, and asked who was out only after the prices were in. The numbers are the same; these pin
 * that the work is not repeated.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const h = vi.hoisted(() => ({
  settings: { scoring_settings: { rec: 1 } } as unknown,
  metricsArgs: [] as Array<Record<string, unknown>>,
  /** What happened, in order. */
  order: [] as string[],
  releasePrices: null as null | (() => void),
  rosterReads: 0,
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    roster: {
      findMany: vi.fn(async () => {
        h.rosterReads++
        return ROSTERS.filter((r) => r.platformUserId !== 'someone-else')
      }),
    },
    league: { findUnique: vi.fn(async () => ({ settings: h.settings, platform: 'sleeper', sport: 'NFL' })) },
    sportsPlayer: { findMany: vi.fn(async () => { h.order.push('who is out: asked'); return [] }) },
  },
}))
vi.mock('@/lib/af-projections/leaguePlayerMetrics', () => ({
  loadLeaguePlayerMetrics: async (args: Record<string, unknown>) => {
    h.metricsArgs.push(args)
    h.order.push('prices: asked')
    if (h.releasePrices === null) await new Promise<void>((resolve) => { h.releasePrices = resolve })
    h.order.push('prices: in')
    return {
      season: 2026, week: 16, unit: 'fantasy points',
      rows: (args.rosterIds as string[]).map((rosterPlayerId, i) => ({ rosterPlayerId, weekly: 10 + i })),
    }
  },
}))

const ROSTERS = [
  { id: 'r1', platformUserId: 'you', playerData: { starters: ['a', 'b'] } },
  { id: 'r2', platformUserId: 'someone-else', playerData: { starters: ['x', 'y'] } },
  { id: 'r3', platformUserId: 'them', playerData: { starters: ['c', 'd'] } },
]

import { loadSideProjections } from '@/lib/core-app/matchupProjections'
import { createRenderTimer } from '@/lib/core-app/renderTiming'
import { clearNflRosterOutlookCache, loadDefenseVsPositionRanks } from '@/lib/redraft/nflRosterOutlook'

const sides = (extra: Partial<Parameters<typeof loadSideProjections>[0]> = {}) =>
  loadSideProjections({ leagueId: 'lg', season: 2026, week: 16, yourPlatformUserId: 'you', opponentPlatformUserId: 'them', ...extra })

beforeEach(() => {
  h.settings = { scoring_settings: { rec: 1 } }
  h.metricsArgs = []
  h.order = []
  h.releasePrices = () => {}
  h.rosterReads = 0
  clearNflRosterOutlookCache()
})

describe('defense against position, for several matchups at once', () => {
  // Three weeks, because a defense with fewer games is left unranked.
  const rows = [1, 2, 3].flatMap((week) => [
    { defense: 'KC', position: 'QB', week, points: 30 },
    { defense: 'BUF', position: 'QB', week, points: 10 },
  ])

  it('🛑 four matchups that ask together run the query once, and all get the answer', async () => {
    const waiting: Array<(value: typeof rows) => void> = []
    const $queryRaw = vi.fn(() => new Promise<typeof rows>((resolve) => { waiting.push(resolve) }))
    const db = { $queryRaw } as never
    const four = Array.from({ length: 4 }, () => loadDefenseVsPositionRanks(db, 2026, 16))
    expect($queryRaw).toHaveBeenCalledTimes(1)
    waiting.forEach((answer) => answer(rows))
    const answers = await Promise.all(four)
    expect(answers[0].get('KC|QB')).toMatchObject({ rank: 2, of: 2, allowedPerGame: 30 })
    for (const answer of answers) expect(answer).toBe(answers[0])
    // Another week is another question.
    void loadDefenseVsPositionRanks(db, 2026, 15)
    expect($queryRaw).toHaveBeenCalledTimes(2)
    waiting.forEach((answer) => answer(rows))
  })

  it('a failed read is not kept: everyone waiting hears of it, and the next matchup asks again', async () => {
    const $queryRaw = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(rows)
    const db = { $queryRaw } as never
    const both = await Promise.allSettled([loadDefenseVsPositionRanks(db, 2026, 16), loadDefenseVsPositionRanks(db, 2026, 16)])
    expect(both.map((r) => r.status)).toEqual(['rejected', 'rejected'])
    expect((await loadDefenseVsPositionRanks(db, 2026, 16)).get('BUF|QB')).toMatchObject({ rank: 1, of: 2 })
    expect($queryRaw).toHaveBeenCalledTimes(2)
  })

  it('is asked for again after half an hour', async () => {
    const $queryRaw = vi.fn(async () => rows)
    const db = { $queryRaw } as never
    await loadDefenseVsPositionRanks(db, 2026, 16, 0)
    await loadDefenseVsPositionRanks(db, 2026, 16, 29 * 60_000)
    expect($queryRaw).toHaveBeenCalledTimes(1)
    await loadDefenseVsPositionRanks(db, 2026, 16, 31 * 60_000)
    expect($queryRaw).toHaveBeenCalledTimes(2)
  })
})

describe('pricing the two sides', () => {
  it('🛑 scores the players in the lineups, not the whole season', async () => {
    await sides()
    expect(h.metricsArgs).toHaveLength(1)
    expect(h.metricsArgs[0]).toMatchObject({ rosterOnly: true, rosterIds: ['a', 'b', 'c', 'd'], limit: 4 })
  })

  it('uses the rosters it is handed, reads none, and prices the same two teams', async () => {
    const read = await sides()
    expect(h.rosterReads).toBe(1)
    const handed = await sides({ rosters: ROSTERS })
    expect(h.rosterReads).toBe(1)
    expect(handed).toEqual(read)
    expect(handed?.you.lineup.map((s) => s.playerId)).toEqual(['a', 'b'])
    expect(handed?.opponent.lineup.map((s) => s.playerId)).toEqual(['c', 'd'])
  })

  it('is still nothing when one of the two is not among the rosters handed over', async () => {
    expect(await sides({ rosters: ROSTERS.slice(0, 2) })).toBeNull()
    expect(h.metricsArgs).toHaveLength(0)
  })

  it('asks who is out while the prices are being worked out, not after', async () => {
    h.releasePrices = null
    const pending = sides()
    await vi.waitFor(() => expect(h.order).toContain('who is out: asked'))
    expect(h.order).not.toContain('prices: in')
    await vi.waitFor(() => expect(h.releasePrices).not.toBeNull())
    h.releasePrices!()
    expect((await pending)?.you.projectedRemaining).toBe(21)
    expect(h.order.filter((o) => o === 'who is out: asked')).toHaveLength(1)
  })

  it('a league with no rules of its own waits for the prices before it asks, as before', async () => {
    h.settings = {}
    h.releasePrices = null
    const pending = sides()
    await vi.waitFor(() => expect(h.releasePrices).not.toBeNull())
    expect(h.order).toEqual(['prices: asked'])
    h.releasePrices!()
    await pending
    expect(h.order).toEqual(['prices: asked', 'prices: in', 'who is out: asked'])
  })

  it('names its slow steps on the screen’s timing line', async () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {})
    const timer = createRenderTimer('matchup', 0)
    await sides({ timer })
    timer.done()
    const line = String(log.mock.calls.find(([tag]) => tag === '[render-timing]')?.[1])
    log.mockRestore()
    expect(Object.keys(JSON.parse(line).reads).sort()).toEqual(['sideAvailability', 'sidePrices'])
  })
})
