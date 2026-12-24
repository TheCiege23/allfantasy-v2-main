/**
 * The NCAAB devy pool phase on the `?intel=1` tick.
 *
 * Since 2026-12-12 the Rolling Insights seed behind it is stopped: it never wrote a row (all ~21,900 provider
 * rows rejected on a name-key mismatch), and `espn-ncaab-rosters` is the pool's writer. What is pinned:
 *   - the seed is never called, so no provider fetch is spent;
 *   - the `ncaab-devy-pool` heartbeat still writes a clean row that says why;
 *   - the intel sweep and the Sleeper trade-fact rotation behind it still run.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  ingest: vi.fn(),
  refresh: vi.fn(async () => ({ sleeperLeagues: 0, picked: 0, slot: 1, historyFactsWritten: null, ingest: null, errors: [] })),
  intel: vi.fn(async () => ({ feeds: 'inside cadence' })),
  heartbeats: [] as Array<{ jobName: string; outcome: Record<string, unknown> | null; threw: boolean }>,
  remainingMs: null as number | null,
}))

vi.mock('@/app/api/cron/_auth', () => ({ requireCronAuth: () => true }))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/workers/sports-data-importer', () => ({
  runSportsDataImporter: vi.fn(async () => {
    throw new Error('the main run must not be reached by an intel tick')
  }),
}))
vi.mock('@/lib/league-import/sleeper/sleeperTradeFactRotation', () => ({ rotateSleeperTradeFacts: h.refresh }))
vi.mock('@/lib/devy/devyIntelRefresh', () => ({ refreshDevyIntelSources: h.intel }))
vi.mock('@/lib/devy/ingestFantraxDevyAdp', () => ({
  ingestFantraxDevyAdp: vi.fn(async () => ({ priced: 0, withSchool: 0, updated: 0, unmatched: 0, ambiguous: 0, teamEntries: 0 })),
}))
vi.mock('@/lib/devy/devyHeadshotRefresh', () => ({
  refreshDevyHeadshots: vi.fn(async () => ({ refreshed: 0 })),
  refreshCollegeSportsPlayerHeadshots: vi.fn(async () => ({ refreshed: 0 })),
  refreshLinkedCollegeDefenderHeadshots: vi.fn(async () => ({ checked: 0, written: 0, missing: 0, errors: 0, deferred: false })),
}))
vi.mock('@/lib/espn/ncaabEspnIngest', () => ({
  isNcaabRosterSeason: vi.fn(() => false),
  syncEspnNcaabTeamMapIfDue: vi.fn(),
  syncEspnNcaabRosters: vi.fn(),
}))
vi.mock('@/lib/player-identity/ingestMlbFantraxIdentities', () => ({
  ingestMlbFantraxIdentities: vi.fn(async () => ({ skipped: 'weekly cadence', updated: 0 })),
}))
vi.mock('@/lib/player-identity/ingestNcaafFantraxIdentities', () => ({
  ingestNcaafFantraxIdentities: vi.fn(async () => ({ skipped: 'weekly cadence', updated: 0 })),
}))
vi.mock('@/lib/devy/ingestNcaabDevyPool', () => ({ ingestNcaabDevyPoolIfDue: h.ingest }))

/* Faithful to the real contract: run fn, derive the outcome from its result, record, rethrow. */
vi.mock('@/lib/production-health/syncJobRunTelemetry', () => ({
  withSyncJobRun: async <T,>(
    ctx: { jobName: string },
    fn: () => Promise<T>,
    extract?: (r: T) => Record<string, unknown>,
  ): Promise<T> => {
    try {
      const result = await fn()
      h.heartbeats.push({ jobName: ctx.jobName, outcome: extract ? extract(result) : {}, threw: false })
      return result
    } catch (err) {
      h.heartbeats.push({ jobName: ctx.jobName, outcome: null, threw: true })
      throw err
    }
  },
}))

vi.mock('@/lib/cron/runBudget', async () => {
  const actual = await vi.importActual<typeof import('@/lib/cron/runBudget')>('@/lib/cron/runBudget')
  return {
    ...actual,
    createRunBudget: (...args: Parameters<typeof actual.createRunBudget>) => {
      const real = actual.createRunBudget(...args)
      if (h.remainingMs == null) return real
      return { ...real, remainingMs: () => h.remainingMs as number, exhausted: () => false }
    },
  }
})

import { GET } from '@/app/api/cron/import-players/route'

const JOB = 'ncaab-devy-pool'
const intelTick = () => GET(new NextRequest('http://localhost/api/cron/import-players?intel=1'))

beforeEach(() => {
  h.ingest.mockReset()
  h.refresh.mockClear()
  h.intel.mockClear()
  h.heartbeats.length = 0
  h.remainingMs = null
})

afterEach(() => vi.restoreAllMocks())

describe('the stopped Rolling Insights NCAAB seed', () => {
  it('is never called, whatever the budget', async () => {
    h.remainingMs = 230_000
    const body = await (await intelTick()).json()
    expect(h.ingest).not.toHaveBeenCalled()
    expect(body.ncaabDevyPool).toMatchObject({ skipped: expect.stringMatching(/^superseded: espn-ncaab-rosters/) })
  })

  it('still leaves a clean heartbeat row that names why', async () => {
    await intelTick()
    const row = h.heartbeats.find((b) => b.jobName === JOB)
    // The row must EXIST; without this, a missing heartbeat would satisfy the checks below.
    expect(row).toBeDefined()
    expect(row!.threw).toBe(false)
    expect(row!.outcome?.warnings ?? []).toEqual([])
    expect(row!.outcome?.metadata).toMatchObject({ skipped: expect.stringMatching(/superseded/) })
  })

  it('does not stop the intel sweep or the trade-fact rotation', async () => {
    const res = await intelTick()
    expect(res.status).toBe(200)
    expect(h.intel).toHaveBeenCalledTimes(1)
    expect(h.refresh).toHaveBeenCalledTimes(1)
  })
})
