// @vitest-environment node
/**
 * `/api/cron/adp-refresh` records a `sync_job_runs` heartbeat, because its output table cannot
 * serve as one.
 *
 * `adp_data` is unique per calendar week, so only the first run of a week inserts. Measured
 * 2026-09-29: `providerRowsRead: 3550, providerRowsWritten: 0`, HTTP 200 — and the freshness
 * probe, reading `adp_data.created_at`, reported the job STALE hourly.
 *
 * Pins: a zero-write run still beats (success), a zero-READ run beats as FAILED so a feed outage
 * still alarms, a thrown import beats as failed, and a hand run scoped with `?sport=` does not beat.
 */
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  runAdpImporter: vi.fn(),
  recordSyncJobRun: vi.fn(),
}))

vi.mock('@/app/api/cron/_auth', () => ({ requireCronAuth: () => true }))
vi.mock('@/lib/workers/adp-importer', () => ({ runAdpImporter: h.runAdpImporter }))
vi.mock('@/lib/production-health/syncJobRunTelemetry', () => ({ recordSyncJobRun: h.recordSyncJobRun }))
vi.mock('@/lib/player-values/ingestPlayerValues', () => ({ ingestPlayerValues: vi.fn(async () => ({})) }))
vi.mock('@/lib/ai-adp-engine', () => ({ runAiAdpJob: vi.fn(async () => ({})) }))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/values/canonicalDefenderBoardCache', () => ({
  refreshCanonicalDefenderBoardCache: vi.fn(async () => ({ ok: false, reason: 'test' })),
}))
vi.mock('@/lib/player-valuation-sync', () => ({
  PLAYER_VALUATION_SPORTS: ['nfl'],
  syncPlayerValuations: vi.fn(async () => ({ total: 0, written: {}, failed: {}, skipped: [] })),
}))

import { GET } from '@/app/api/cron/adp-refresh/route'
import { FANTRAX_ACCESS_REQUIRED } from '@/lib/league-import/fantrax/accessMessage'
import { PROBES } from '../../scripts/cron-freshness-check.mjs'

const call = (query = '') => GET(new NextRequest(`https://af.test/api/cron/adp-refresh${query}`))

function importResult(read: number, written: number) {
  return {
    imported: written,
    sports: ['NFL'],
    season: 2026,
    week: 40,
    providerRowsRead: read,
    providerRowsWritten: written,
    consensusRowsAttempted: 0,
    consensusRowsWritten: 0,
    skippedRows: 0,
    providerRowsWrittenBySport: {},
    consensusRowsBySport: {},
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  h.recordSyncJobRun.mockResolvedValue(undefined)
})

describe('adp-refresh heartbeat', () => {
  it('🛑 beats as SUCCESS when it read feeds but every row was a same-week duplicate', async () => {
    h.runAdpImporter.mockResolvedValue(importResult(3550, 0))
    const res = await call()
    expect(res.status).toBe(200)

    expect(h.recordSyncJobRun).toHaveBeenCalledTimes(1)
    const [ctx, outcome] = h.recordSyncJobRun.mock.calls[0]!
    // Against the REAL probe map: a mismatch leaves the probe on CONFIG forever, silently.
    expect(ctx.jobName).toBe((PROBES as Record<string, { heartbeat?: string }>)['/api/cron/adp-refresh']!.heartbeat)
    expect(outcome.rowsRead).toBe(3550)
    expect(outcome.rowsWritten).toBe(0)
    expect(outcome.rowsSkipped).toBe(3550)
    expect(outcome.errors).toEqual([])
  })

  it('⚠ beats as FAILED when the import read nothing, so a feed outage still alarms', async () => {
    h.runAdpImporter.mockResolvedValue(importResult(0, 0))
    await call()
    const [, outcome] = h.recordSyncJobRun.mock.calls[0]!
    expect(outcome.errors).toEqual(['ADP import read 0 provider rows'])
  })

  it('fails when the NFL market board is missing or predates the newest draft class', async () => {
    const coverage = { expectedClass: 2026, cohortSize: 35, present: 28, presentPct: 80, coversExpectedClass: true, indeterminate: false }
    const errorsFor = async (nflMarketBoard: unknown) => {
      h.recordSyncJobRun.mockClear()
      h.runAdpImporter.mockResolvedValue({ ...importResult(3550, 0), nflMarketBoard })
      await call()
      return h.recordSyncJobRun.mock.calls[0]![1].errors
    }
    expect(await errorsFor({ season: 2026, players: 900, coverage })).toEqual([])
    expect(await errorsFor(null)).toEqual(['NFL market board (Sleeper) unavailable'])
    expect(await errorsFor({ season: 2025, players: 900, coverage: { ...coverage, present: 0, presentPct: 0, coversExpectedClass: false } }))
      .toEqual(['NFL market board lists only 0% of the 2026 draft class'])
  })

  it('records an old FFC sample as a WARNING in draft season, not an error', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-08-20T10:00:00Z'))
    h.runAdpImporter.mockResolvedValue({
      ...importResult(5589, 48),
      ffcByFormat: {
        ppr: { rows: 200, observedThrough: '2026-11-18T00:00:00.000Z', fresh: true },
        dynasty: { rows: 200, observedThrough: '2026-10-20T00:00:00.000Z', fresh: false },
        '2qb': { rows: 150, observedThrough: null, fresh: false },
      },
    })
    await call()
    const [, outcome] = h.recordSyncJobRun.mock.calls[0]!
    expect(outcome.errors).toEqual([])
    expect(outcome.warnings).toEqual([
      'FFC dynasty draft sample is stale or undated',
      'FFC 2qb draft sample is stale or undated',
    ])
    expect(outcome.metadata.ffcByFormat.dynasty.observedThrough).toBe('2026-10-20T00:00:00.000Z')
    vi.useRealTimers()
  })

  it('does not warn about stale FFC samples outside draft season (partial twice in a row alerts)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-12T10:00:00Z'))
    h.runAdpImporter.mockResolvedValue({
      ...importResult(6149, 0),
      ffcByFormat: { ppr: { rows: 193, observedThrough: '2026-09-15T00:00:00.000Z', fresh: false, answered: true } },
    })
    await call()
    vi.useRealTimers()
    const [, outcome] = h.recordSyncJobRun.mock.calls[0]!
    expect(outcome.errors).toEqual([])
    expect(outcome.warnings).toEqual([])
  })

  it('notes an FFC format that answered with no players (production dynasty, 2026-12) instead of failing', async () => {
    h.runAdpImporter.mockResolvedValue({
      ...importResult(6149, 0),
      ffcByFormat: {
        ppr: { rows: 193, observedThrough: '2026-09-15T00:00:00.000Z', fresh: false, answered: true },
        dynasty: { rows: 0, observedThrough: '2026-10-05T00:00:00.000Z', fresh: false, answered: true },
      },
    })
    await call()
    const [, outcome] = h.recordSyncJobRun.mock.calls[0]!
    expect(outcome.errors).toEqual([])
    expect(outcome.metadata.ffcEmptyButAnswered).toEqual(['dynasty'])
  })

  it('⚠ FAILS when every FFC format answered but none published players', async () => {
    h.runAdpImporter.mockResolvedValue({
      ...importResult(6000, 0),
      ffcByFormat: {
        ppr: { rows: 0, observedThrough: '2026-09-15T00:00:00.000Z', fresh: false, answered: true },
        dynasty: { rows: 0, observedThrough: '2026-10-05T00:00:00.000Z', fresh: false, answered: true },
      },
    })
    await call()
    const [, outcome] = h.recordSyncJobRun.mock.calls[0]!
    expect(outcome.errors).toEqual(['FFC answered but published no players in any format (ppr, dynasty)'])
  })

  it('⚠ still FAILS when an FFC format got no answer — that is the feed down, not ageing', async () => {
    h.runAdpImporter.mockResolvedValue({
      ...importResult(5000, 0),
      ffcByFormat: { standard: { rows: 0, observedThrough: null, fresh: false } },
    })
    await call()
    const [, outcome] = h.recordSyncJobRun.mock.calls[0]!
    expect(outcome.errors).toEqual(['FFC standard feed did not answer'])
    expect(outcome.warnings).toEqual([])
  })

  it('records Fantrax refusing the integration as a known gap, and still FAILS on any other Fantrax failure', async () => {
    h.runAdpImporter.mockResolvedValue({
      ...importResult(3795, 0),
      fantraxBySport: {
        NBA: { ok: false, reason: FANTRAX_ACCESS_REQUIRED },
        NHL: { ok: false, reason: 'Fantrax is having trouble answering (HTTP 503).' },
        MLB: { ok: true },
      },
    })
    await call()
    const [, outcome] = h.recordSyncJobRun.mock.calls[0]!
    expect(outcome.knownGaps).toEqual(['Fantrax NBA ADP: Fantrax requires API access'])
    expect(outcome.errors).toEqual(['Fantrax NHL ADP: Fantrax is having trouble answering (HTTP 503).'])
    expect(outcome.warnings).toEqual([])
  })

  it('beats as FAILED when the import throws', async () => {
    h.runAdpImporter.mockRejectedValue(new Error('provider down'))
    const res = await call()
    expect(res.status).toBe(500)
    expect(h.recordSyncJobRun).toHaveBeenCalledTimes(1)
    expect(h.recordSyncJobRun.mock.calls[0]![1].errors).toEqual(['provider down'])
  })

  it('does not beat for a hand run scoped with ?sport=', async () => {
    h.runAdpImporter.mockResolvedValue(importResult(10, 10))
    await call('?sport=NFL')
    expect(h.recordSyncJobRun).not.toHaveBeenCalled()
  })

  it('does not beat on a dry run', async () => {
    await call('?dryRun=true')
    expect(h.recordSyncJobRun).not.toHaveBeenCalled()
  })
})
