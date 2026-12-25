// @vitest-environment node
/**
 * The rail's week boards outlive a deploy (lib/af-projections/leagueRosterWeek.ts, 2026-11-22). A board built by
 * another process — or before a deploy — is read back from Postgres instead of rebuilt; one up to three hours old is
 * served at once and rebuilt behind it; an older one is rebuilt first. Who is ruled out is never cached.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const lastRun = vi.fn()
vi.mock('@/lib/prisma', () => ({ prisma: { aFProjectionSnapshot: { findFirst: (...a: unknown[]) => lastRun(...a) } } }))
/** Jobs handed to Next's `after()`: they run when the test says the response has been sent. */
const afterJobs: Array<() => unknown> = []
const afterMode = { inRequest: false }
vi.mock('next/server', () => ({
  after: (job: () => unknown) => {
    if (!afterMode.inRequest) throw new Error('`after` was called outside a request scope.')
    afterJobs.push(job)
  },
}))
const responseSent = () => { for (const job of afterJobs.splice(0)) void job() }
const metrics = vi.fn()
vi.mock('@/lib/af-projections/leaguePlayerMetrics', () => ({ loadLeaguePlayerMetrics: (...a: unknown[]) => metrics(...a) }))
const unavailable = vi.fn()
vi.mock('@/lib/core-app/unavailableStarters', () => ({ loadUnavailableBySport: (...a: unknown[]) => unavailable(...a) }))

type Envelope = { data: unknown; fetchedAt: number; source: string; staleAfterMs: number | null }
const table = new Map<string, Envelope>()
const tier = {
  read: vi.fn(async (key: string) => table.get(key) ?? null),
  write: vi.fn(async (key: string, entry: Envelope) => { table.set(key, JSON.parse(JSON.stringify(entry))) }),
}
vi.mock('@/lib/sports-os/durableTier', () => ({ sportsDataCacheTier: () => tier }))

import { setSharedReadCacheForTests } from '@/lib/af-projections/sharedReadCache'
import {
  loadLeagueRosterWeeks,
  rosterWeekBoardKey,
  ROSTER_WEEK_BOARD_KEEP_MS,
  ROSTER_WEEK_BOARD_SERVE_STALE_MS,
  ROSTER_WEEK_BOARD_TTL_MS,
} from '@/lib/af-projections/leagueRosterWeek'

const board = (points: number) => ({
  leagueId: 'L1', sport: 'NFL', season: 2026, week: 11, unit: 'fantasy points',
  rows: [{ rosterPlayerId: 's1', weekly: points, team: 'BUF', availabilityId: 's1' }],
})
const request = [{ leagueId: 'L1', season: 2026, week: 11, ids: ['s1'] }]
const key = rosterWeekBoardKey('L1', 11, ['s1'])
const stored = (points: number, ageMs: number) =>
  table.set(key, { data: board(points), fetchedAt: Date.now() - ageMs, source: 'live', staleAfterMs: ROSTER_WEEK_BOARD_TTL_MS })

beforeEach(() => {
  setSharedReadCacheForTests(true)
  table.clear()
  tier.read.mockClear(); tier.write.mockClear()
  metrics.mockReset().mockResolvedValue(board(20))
  unavailable.mockReset().mockResolvedValue(new Map())
  lastRun.mockReset().mockResolvedValue(null)
  afterJobs.length = 0
  afterMode.inRequest = false
})
afterEach(() => setSharedReadCacheForTests(false))

describe('rail week boards kept across deploys', () => {
  it('reads a fresh board another process stored instead of rebuilding it', async () => {
    stored(12.5, 60_000)
    const result = await loadLeagueRosterWeeks(request)
    expect(result.get('L1')?.get('s1')?.points).toBe(12.5)
    expect(metrics).not.toHaveBeenCalled()
  })

  it('reads a fresh projection for a recheck even when a previous board is cached', async () => {
    stored(12.5, 60_000)
    expect((await loadLeagueRosterWeeks(request)).get('L1')?.get('s1')?.points).toBe(12.5)
    expect((await loadLeagueRosterWeeks(request, { fresh: true })).get('L1')?.get('s1')?.points).toBe(20)
    expect(metrics).toHaveBeenCalledOnce()
  })

  it('serves a board past three minutes old at once, and rebuilds it behind the view', async () => {
    stored(12.5, ROSTER_WEEK_BOARD_TTL_MS + 60_000)
    const result = await loadLeagueRosterWeeks(request)
    expect(result.get('L1')?.get('s1')?.points).toBe(12.5)
    await vi.waitFor(() => expect(tier.write).toHaveBeenCalledTimes(1))
    expect(metrics).toHaveBeenCalledTimes(1)
    expect((table.get(key)!.data as ReturnType<typeof board>).rows[0].weekly).toBe(20)
  })

  /*
   * 2026-12-24: a return visit found 42-66 stale boards and rebuilt every one of them at once, on the thread that was
   * rendering the page. They now take turns, and a board already waiting its turn is not queued again.
   */
  it('rebuilds many stale boards one at a time, never in a burst, and each only once', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ leagueId: `B${i}`, season: 2026, week: 11, ids: ['s1'] }))
    for (const r of many) {
      table.set(rosterWeekBoardKey(r.leagueId, 11, ['s1']), {
        data: { ...board(12.5), leagueId: r.leagueId }, fetchedAt: Date.now() - ROSTER_WEEK_BOARD_TTL_MS - 60_000, source: 'live', staleAfterMs: null,
      })
    }
    let running = 0
    let most = 0
    metrics.mockImplementation(async () => {
      most = Math.max(most, ++running)
      await new Promise((r) => setTimeout(r, 2))
      running -= 1
      return board(20)
    })
    const result = await loadLeagueRosterWeeks(many)
    expect([...result.values()].map((m) => m.get('s1')?.points)).toEqual(Array(12).fill(12.5))
    // A second view before they are done: another process's cache state, the same stale rows.
    setSharedReadCacheForTests(true)
    await loadLeagueRosterWeeks(many)
    await vi.waitFor(() => expect(tier.write).toHaveBeenCalledTimes(12))
    await new Promise((r) => setTimeout(r, 30))
    expect(most).toBe(1)
    expect(metrics).toHaveBeenCalledTimes(12)
  })

  it('one failed rebuild does not stop the ones behind it', async () => {
    const many = ['X', 'Y', 'Z'].map((leagueId) => ({ leagueId, season: 2026, week: 11, ids: ['s1'] }))
    for (const r of many) {
      table.set(rosterWeekBoardKey(r.leagueId, 11, ['s1']), { data: board(12.5), fetchedAt: Date.now() - ROSTER_WEEK_BOARD_TTL_MS - 60_000, source: 'live', staleAfterMs: null })
    }
    metrics.mockRejectedValueOnce(new Error('down'))
    await loadLeagueRosterWeeks(many)
    await vi.waitFor(() => expect(tier.write).toHaveBeenCalledTimes(2))
  })

  it('waits for a rebuild when the stored board is older than that', async () => {
    stored(12.5, ROSTER_WEEK_BOARD_TTL_MS + ROSTER_WEEK_BOARD_SERVE_STALE_MS + 60_000)
    const result = await loadLeagueRosterWeeks(request)
    expect(result.get('L1')?.get('s1')?.points).toBe(20)
  })

  it('stores a board it builds, so the next process can use it', async () => {
    await loadLeagueRosterWeeks(request)
    expect(tier.write).toHaveBeenCalledWith(key, expect.objectContaining({ data: board(20), source: 'live' }))
  })

  it('still reads who is ruled out on every call, even for a stored board', async () => {
    stored(12.5, 60_000)
    unavailable.mockResolvedValueOnce(new Map([['NFL', new Set(['s1'])]]))
    const result = await loadLeagueRosterWeeks(request)
    expect(result.get('L1')?.get('s1')).toEqual({ points: 0, team: 'BUF', unavailable: true })
    expect((table.get(key)!.data as ReturnType<typeof board>).rows[0].weekly).toBe(12.5)
  })

  it('does not store a league with no board, and a broken Postgres tier never fails the rail', async () => {
    metrics.mockResolvedValueOnce(null)
    expect((await loadLeagueRosterWeeks(request)).has('L1')).toBe(false)
    expect(tier.write).not.toHaveBeenCalled()
    setSharedReadCacheForTests(true)
    tier.read.mockRejectedValueOnce(new Error('db down'))
    tier.write.mockRejectedValueOnce(new Error('db down'))
    expect((await loadLeagueRosterWeeks(request)).get('L1')?.get('s1')?.points).toBe(20)
  })
})

describe('the boards timing line says where each board came from (2026-11-22)', () => {
  /*
   * 🛑 TIMING ALONE COULD NOT TELL A STORED BOARD FROM A REBUILT ONE. The first version called anything slower than
   * 5 ms "rebuilt"; once boards came from Postgres, a stored read is slower than that, and production logged
   * "47 of 47 rebuilt" for boards that were read, not built. These read the line a real load writes.
   */
  async function sourcesOf(run: () => Promise<unknown>) {
    const { __setBoardTimingThresholdForTests } = await import('@/lib/af-projections/leagueRosterWeek')
    __setBoardTimingThresholdForTests(0)
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      await run()
      const line = info.mock.calls.find(([tag]) => tag === '[rail-boards-timing]') as [string, string] | undefined
      return JSON.parse(line![1]) as Record<string, number>
    } finally {
      info.mockRestore()
      __setBoardTimingThresholdForTests(1500)
    }
  }

  it('a fresh stored board is "stored", not "built"', async () => {
    stored(12.5, 60_000)
    const line = await sourcesOf(() => loadLeagueRosterWeeks(request))
    expect(line).toMatchObject({ boards: 1, stored: 1, built: 0, stale: 0, memory: 0 })
  })

  it('a board between 3 minutes and 3 hours old is "stale"', async () => {
    stored(12.5, ROSTER_WEEK_BOARD_TTL_MS + 60_000)
    const line = await sourcesOf(() => loadLeagueRosterWeeks(request))
    expect(line).toMatchObject({ stale: 1, built: 0 })
    await vi.waitFor(() => expect(tier.write).toHaveBeenCalled())
  })

  it('a fresh recheck (#4093) builds past every cache and is "built"', async () => {
    stored(12.5, 60_000)
    const line = await sourcesOf(() => loadLeagueRosterWeeks(request, { fresh: true }))
    expect(line).toMatchObject({ built: 1, stored: 0 })
  })

  it('no board anywhere is "built", and the next call in this process is "memory"', async () => {
    expect(await sourcesOf(() => loadLeagueRosterWeeks(request))).toMatchObject({ built: 1, stored: 0 })
    expect(await sourcesOf(() => loadLeagueRosterWeeks(request))).toMatchObject({ memory: 1, built: 0 })
  })
})

describe('the stale window is three hours (owner\'s OK, 2026-11-22)', () => {
  it('serves a two-hour-old board at once instead of making the view wait for 64 rebuilds', async () => {
    stored(12.5, 2 * 60 * 60_000)
    const result = await loadLeagueRosterWeeks(request)
    expect(result.get('L1')?.get('s1')?.points).toBe(12.5)
    await vi.waitFor(() => expect(tier.write).toHaveBeenCalledTimes(1))
  })

  it('still rebuilds first past three hours and three minutes', async () => {
    stored(12.5, 3 * 60 * 60_000 + ROSTER_WEEK_BOARD_TTL_MS + 60_000)
    expect((await loadLeagueRosterWeeks(request)).get('L1')?.get('s1')?.points).toBe(20)
  })
})

/*
 * 2026-12-25: a visitor who came back four hours later waited 28 s while 65 boards were rebuilt, although nothing they
 * are built from had been recomputed in between. AF projections are recomputed once a day.
 */
describe('a board is kept for the day while its projections are still the current ones', () => {
  const HOUR = 60 * 60_000
  const runAgo = (ms: number) => lastRun.mockResolvedValue({ computedAt: new Date(Date.now() - ms) })
  const points = async () => (await loadLeagueRosterWeeks(request)).get('L1')?.get('s1')?.points

  it('serves a ten-hour-old board at once when no projection run has happened since, and rebuilds it behind the view', async () => {
    stored(12.5, 10 * HOUR)
    runAgo(12 * HOUR)
    expect(await points()).toBe(12.5)
    await vi.waitFor(() => expect(tier.write).toHaveBeenCalledTimes(1))
    expect(lastRun.mock.calls[0]![0]).toMatchObject({ where: { sport: 'NFL', season: 2026, week: null }, orderBy: { computedAt: 'desc' } })
  })

  it('rebuilds first when projections were recomputed after it was built', async () => {
    stored(12.5, 10 * HOUR)
    runAgo(5 * HOUR)
    expect(await points()).toBe(20)
  })

  it('does not trust a board built while the run was still writing', async () => {
    stored(12.5, 10 * HOUR)
    runAgo(10 * HOUR + 5 * 60_000)
    expect(await points()).toBe(20)
  })

  it('rebuilds first past the longest it is kept, and when the last run cannot be read', async () => {
    stored(12.5, ROSTER_WEEK_BOARD_KEEP_MS + 60_000)
    runAgo(48 * HOUR)
    expect(await points()).toBe(20)
    for (const unknown of [() => lastRun.mockRejectedValue(new Error('db down')), () => lastRun.mockResolvedValue(null)]) {
      setSharedReadCacheForTests(true)
      stored(12.5, 10 * HOUR)
      unknown()
      expect(await points()).toBe(20)
    }
  })

  it('asks for the last run once for a whole account, and not at all for recent boards', async () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ leagueId: `K${i}`, season: 2026, week: 11, ids: ['s1'] }))
    const put = (ageMs: number) => {
      for (const r of many) table.set(rosterWeekBoardKey(r.leagueId, 11, ['s1']), { data: { ...board(12.5), leagueId: r.leagueId }, fetchedAt: Date.now() - ageMs, source: 'live', staleAfterMs: null })
    }
    runAgo(12 * HOUR)
    put(2 * HOUR)
    await loadLeagueRosterWeeks(many)
    expect(lastRun).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(tier.write).toHaveBeenCalledTimes(8))
    setSharedReadCacheForTests(true)
    put(10 * HOUR)
    await loadLeagueRosterWeeks(many)
    expect(lastRun).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(tier.write).toHaveBeenCalledTimes(16)) // Leave no rebuild running into the next test.
  })
})

describe('no board is rebuilt behind a page that is still being sent (2026-12-25)', () => {
  it('waits for the response, then rebuilds', async () => {
    afterMode.inRequest = true
    stored(12.5, ROSTER_WEEK_BOARD_TTL_MS + 60_000)
    expect((await loadLeagueRosterWeeks(request)).get('L1')?.get('s1')?.points).toBe(12.5)
    await new Promise((r) => setTimeout(r, 30))
    expect(metrics).not.toHaveBeenCalled()
    responseSent()
    await vi.waitFor(() => expect(tier.write).toHaveBeenCalledTimes(1))
  })

  it('one page finishing does not start the rebuilds another page is waiting to queue', async () => {
    afterMode.inRequest = true
    const at = (leagueId: string) => {
      table.set(rosterWeekBoardKey(leagueId, 11, ['s1']), { data: { ...board(12.5), leagueId }, fetchedAt: Date.now() - ROSTER_WEEK_BOARD_TTL_MS - 60_000, source: 'live', staleAfterMs: null })
      return loadLeagueRosterWeeks([{ leagueId, season: 2026, week: 11, ids: ['s1'] }])
    }
    await at('A')
    const pageA = afterJobs.splice(0)
    await at('B')
    for (const job of pageA) void job()
    await vi.waitFor(() => expect(tier.write).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 30))
    expect(metrics.mock.calls.map(([a]) => (a as { leagueId: string }).leagueId)).toEqual(['A'])
    responseSent()
    await vi.waitFor(() => expect(tier.write).toHaveBeenCalledTimes(2))
  })
})
