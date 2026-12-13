import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  $transaction: vi.fn(async (ops: unknown[]) => ops),
  tradeAgentSuggestion: { findMany: vi.fn(), findFirst: vi.fn(), deleteMany: vi.fn((a: unknown) => ({ op: 'delete', a })), createMany: vi.fn((a: unknown) => ({ op: 'create', a })) },
  sportsDataCache: { findUnique: vi.fn(), upsert: vi.fn() },
}))
const agent = vi.hoisted(() => ({ runTradeAgentForLeague: vi.fn(), tradeAgentLeagueIds: vi.fn() }))
const telemetry = vi.hoisted(() => ({ recordSyncJobRun: vi.fn(async () => undefined) }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/decision-os/trade/tradeAgent', () => agent)
vi.mock('@/lib/production-health/syncJobRunTelemetry', () => telemetry)

import {
  leaguesVisitedTonight,
  markLeaguesVisited,
  readTradeAgentSuggestions,
  resetTradeAgentTableCache,
  saveTradeAgentSuggestions,
  tradeAgentTableReady,
} from '@/lib/decision-os/trade/tradeAgentStore'
import { runTradeAgentPass } from '@/lib/decision-os/trade/tradeAgentPass'

const NIGHT = new Date('2026-09-28T05:00:00Z')

beforeEach(() => {
  vi.clearAllMocks()
  resetTradeAgentTableCache()
  db.$queryRaw.mockResolvedValue([{ n: 1 }])
  db.tradeAgentSuggestion.findMany.mockResolvedValue([])
  agent.tradeAgentLeagueIds.mockResolvedValue(['L1', 'L2', 'L3'])
  agent.runTradeAgentForLeague.mockResolvedValue({ leagueId: 'x', managers: 1, graded: 4, saved: 2, partial: false })
  db.sportsDataCache.findUnique.mockResolvedValue(null)
  db.sportsDataCache.upsert.mockResolvedValue({})
})

describe('tradeAgentTableReady — nothing runs before the migration', () => {
  it('reads not-ready while the table is missing, re-checks after ten minutes, and never throws', async () => {
    db.$queryRaw.mockResolvedValueOnce([{ n: 0 }])
    expect(await tradeAgentTableReady({ now: () => 0 })).toBe(false)
    expect(await tradeAgentTableReady({ now: () => 60_000 })).toBe(false)
    expect(db.$queryRaw).toHaveBeenCalledTimes(1)
    db.$queryRaw.mockRejectedValueOnce(new Error('down'))
    expect(await tradeAgentTableReady({ now: () => 11 * 60_000 })).toBe(false)
    expect(await tradeAgentTableReady({ now: () => 22 * 60_000 })).toBe(true)
  })

  it('the Trades screen reads nothing — no query against the missing table — until it exists', async () => {
    db.$queryRaw.mockResolvedValue([{ n: 0 }])
    expect(await readTradeAgentSuggestions('L1', 'u1')).toEqual([])
    expect(db.tradeAgentSuggestion.findFirst).not.toHaveBeenCalled()
  })
})

describe('saveTradeAgentSuggestions', () => {
  it('replaces the manager’s whole list in the league — tonight’s, even when empty', async () => {
    await saveTradeAgentSuggestions({ leagueId: 'L1', userId: 'u1', rosterId: 'r1', runDate: '2026-09-28', suggestions: [] })
    expect(db.tradeAgentSuggestion.deleteMany).toHaveBeenCalledWith({ where: { leagueId: 'L1', userId: 'u1' } })
    expect(db.tradeAgentSuggestion.createMany).toHaveBeenCalledWith({ data: [], skipDuplicates: true })
  })
})

describe('runTradeAgentPass', () => {
  it('does nothing outside the nightly window, or before the migration', async () => {
    expect(await runTradeAgentPass({ now: new Date('2026-09-28T15:00:00Z'), budgetMs: 200_000 })).toMatchObject({ ran: false, reason: /window/ })
    db.$queryRaw.mockResolvedValue([{ n: 0 }])
    expect(await runTradeAgentPass({ now: NIGHT, budgetMs: 200_000 })).toMatchObject({ ran: false, reason: expect.stringMatching(/migration is not applied/) })
    expect(agent.runTradeAgentForLeague).not.toHaveBeenCalled()
  })

  it('visits only the leagues not done tonight, isolates a failing league, and records its run', async () => {
    db.tradeAgentSuggestion.findMany.mockResolvedValue([{ leagueId: 'L2' }])
    agent.runTradeAgentForLeague.mockImplementation(async (id: string) => {
      if (id === 'L3') throw new Error('boom')
      return { leagueId: id, managers: 1, graded: 4, saved: 2, partial: false }
    })
    const out = await runTradeAgentPass({ now: NIGHT, budgetMs: 200_000 })
    expect(out).toMatchObject({ ran: true, runDate: '2026-09-28', eligible: 3, alreadyDone: 1, visited: 2, failed: 1, saved: 2 })
    expect(agent.runTradeAgentForLeague.mock.calls.map((c) => c[0]).sort()).toEqual(['L1', 'L3'])
    expect(telemetry.recordSyncJobRun).toHaveBeenCalledWith(
      { jobName: 'cron-trade-agent', trigger: 'cron' },
      expect.objectContaining({ status: 'partial', errors: [expect.stringContaining('L3: boom')] }),
      expect.any(Number),
    )
  })

  it('a pass the time budget stops is a SUCCESS with a named warning, not an unnamed partial (2026-12-12)', async () => {
    let t = 1_000_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => t)
    agent.runTradeAgentForLeague.mockImplementation(async (id: string) => {
      t += 60_000
      return { leagueId: id, managers: 1, graded: 4, saved: 2, partial: false }
    })
    await runTradeAgentPass({ now: NIGHT, budgetMs: 90_000 })
    spy.mockRestore()
    const [, outcome] = telemetry.recordSyncJobRun.mock.calls.at(-1)! as unknown as [unknown, { status: string; warnings: string[]; metadata: { remaining: number } }]
    expect(outcome.status).toBe('success')
    expect(outcome.warnings).toEqual([expect.stringMatching(/time budget reached: \d+ of 3 leagues left for the next hourly pass/)])
    expect(outcome.metadata.remaining).toBeGreaterThan(0)
  })

  it('a pass with almost no time left does not start', async () => {
    expect(await runTradeAgentPass({ now: NIGHT, budgetMs: 3_000 })).toMatchObject({ ran: false })
    expect(agent.tradeAgentLeagueIds).not.toHaveBeenCalled()
  })
})

describe('a league is graded once a night — after one full visit it is skipped', () => {
  it('skips leagues an earlier pass visited in full, even with no suggestion saved', async () => {
    db.sportsDataCache.findUnique.mockResolvedValue({ data: { leagueIds: ['L1', 'L3'] } })
    const out = await runTradeAgentPass({ now: NIGHT, budgetMs: 200_000 })
    expect(agent.runTradeAgentForLeague.mock.calls.map((c) => c[0])).toEqual(['L2'])
    expect(out).toMatchObject({ ran: true, alreadyVisited: 2, visited: 1, marked: 1 })
  })

  it('marks only complete visits: a budget-interrupted or failing league is retried next hour', async () => {
    agent.runTradeAgentForLeague.mockImplementation(async (id: string) => {
      if (id === 'L2') return { leagueId: id, managers: 1, graded: 3, saved: 0, partial: true }
      if (id === 'L3') throw new Error('boom')
      return { leagueId: id, managers: 1, graded: 4, saved: 0, partial: false }
    })
    const out = await runTradeAgentPass({ now: NIGHT, budgetMs: 200_000 })
    expect(out).toMatchObject({ ran: true, marked: 1 })
    const written = db.sportsDataCache.upsert.mock.calls[0]![0] as { where: { cacheKey: string }; create: { data: { leagueIds: string[] }; expiresAt: Date } }
    expect(written.where.cacheKey).toBe('trade-agent:visited:2026-09-28')
    expect(written.create.data.leagueIds).toEqual(['L1'])
    // Expires two days on, so the hourly reaper's cache purge removes it on its own.
    expect(written.create.expiresAt.toISOString()).toBe('2026-09-30T05:00:00.000Z')
  })

  it('adds to tonight’s list rather than replacing it', async () => {
    db.sportsDataCache.findUnique.mockResolvedValue({ data: { leagueIds: ['L9'] } })
    await markLeaguesVisited('2026-09-28', ['L1'], NIGHT)
    const written = db.sportsDataCache.upsert.mock.calls[0]![0] as { update: { data: { leagueIds: string[] } } }
    expect(written.update.data.leagueIds.sort()).toEqual(['L1', 'L9'])
  })

  it('fails safe both ways: an unreadable list hides nothing, and a lost write is reported, not thrown', async () => {
    db.sportsDataCache.findUnique.mockRejectedValue(new Error('down'))
    expect(await leaguesVisitedTonight('2026-09-28')).toEqual(new Set())
    db.sportsDataCache.findUnique.mockResolvedValue(null)
    db.sportsDataCache.upsert.mockRejectedValue(new Error('down'))
    const out = await runTradeAgentPass({ now: NIGHT, budgetMs: 200_000 })
    expect(out).toMatchObject({ ran: true, visited: 3, marked: 0 })
    expect(telemetry.recordSyncJobRun).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ warnings: [expect.stringMatching(/graded again next pass/)] }),
      expect.any(Number),
    )
  })
})
