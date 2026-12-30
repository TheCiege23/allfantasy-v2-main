/**
 * The nightly projection run answered HTTP 502 at 300 s on 2026-12-22, 12-26 and 12-29. Its budget is
 * checked between sports, so a large sport admitted just before 240 s ran past the edge limit.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const writeAfProjectionSnapshots = vi.fn()

vi.mock('server-only', () => ({}))
vi.mock('@/lib/af-projections/writeAfProjectionSnapshots', () => ({
  writeAfProjectionSnapshots: (...a: unknown[]) => writeAfProjectionSnapshots(...a),
}))
vi.mock('@/app/api/cron/_auth', () => ({ requireCronAuth: () => true }))
vi.mock('@/lib/production-health/syncJobRunTelemetry', () => ({
  withSyncJobRun: async (_ctx: unknown, fn: () => Promise<unknown>) => fn(),
}))
vi.mock('@/lib/sport-scope', () => ({ SUPPORTED_SPORTS: ['NCAAF', 'NBA', 'NFL'] }))

import { GET } from '@/app/api/cron/compute-projections/route'

const written = {
  written: 10, refused: 0, statLinesRead: 10, sourceSeason: 2026, targetSeason: 2026, scoringFormat: 'ppr',
  idpPreset: 'balanced', refusalsByReason: {}, basisCounts: {}, confidenceCounts: {}, errors: [],
}
let secondsFor: Record<string, number>
const started = () => writeAfProjectionSnapshots.mock.calls.map((c) => (c[0] as { sport: string }).sport)

function fire(query = '') {
  const state: { res?: Response } = {}
  void GET(new Request(`https://example.test/api/cron/compute-projections${query}`) as never).then((r) => { state.res = r })
  return state
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.useFakeTimers({ now: new Date('2026-12-29T07:50:00Z') })
  writeAfProjectionSnapshots.mockImplementation(
    ({ sport }: { sport: string }) =>
      new Promise((resolve) => setTimeout(() => resolve(written), secondsFor[sport]! * 1000)),
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('compute-projections and the 300s edge limit', () => {
  it('answers before the limit with what finished, and defers the sport still running', async () => {
    secondsFor = { NFL: 40, NCAAF: 400, NBA: 400 }
    const run = fire()
    await vi.advanceTimersByTimeAsync(275_000)

    expect(run.res, 'no answer by 275 s').toBeDefined()
    expect(run.res!.status).toBe(200)
    const body = await run.res!.json()
    expect(body.ok).toBe(true)
    expect(body.sports.map((s: { sport: string }) => s.sport)).toEqual(['NFL'])
    expect([...body.deferredForBudget].sort()).toEqual(['NBA', 'NCAAF'])

    // The sport in progress runs to its end; the one behind it is never started.
    await vi.advanceTimersByTimeAsync(600_000)
    expect(started()).toHaveLength(2)
  })

  it('is not a success when no sport finished', async () => {
    secondsFor = { NFL: 400, NCAAF: 1, NBA: 1 }
    const run = fire()
    await vi.advanceTimersByTimeAsync(275_000)
    expect(run.res, 'no answer by 275 s').toBeDefined()
    expect(run.res!.status).toBe(500)
    const body = await run.res!.json()
    expect(body.ok).toBe(false)
    expect([...body.deferredForBudget].sort()).toEqual(['NBA', 'NCAAF', 'NFL'])
  })

  it('leaves a run that fits as it was', async () => {
    secondsFor = { NFL: 40, NCAAF: 60, NBA: 20 }
    const run = fire()
    await vi.advanceTimersByTimeAsync(130_000)
    const body = await run.res!.json()
    expect(run.res!.status).toBe(200)
    expect(body.sports).toHaveLength(3)
    expect(body.deferredForBudget).toBeUndefined()
  })
})
