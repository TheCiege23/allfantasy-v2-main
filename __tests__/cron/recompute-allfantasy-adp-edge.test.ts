/**
 * The daily ADP fire also rebuilds the trade market, and together they grew to 256-300 s. It answered 502
 * or timed out on 10 of the 17 days to 2026-12-31. The answer has to go out before the 300 s edge limit;
 * the work itself still runs to its end.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ recompute: vi.fn(), heartbeat: vi.fn(), tradeMarket: vi.fn() }))
vi.mock('@/lib/adp/recomputeAllFantasyAdp', () => ({ recomputeAllFantasyAdp: m.recompute }))
vi.mock('@/app/api/cron/_auth', () => ({ requireCronAuth: () => true }))
vi.mock('@/lib/production-health/syncJobRunTelemetry', () => ({
  recordSyncJobRun: m.heartbeat,
  withSyncJobRun: async (_ctx: unknown, fn: () => Promise<unknown>) => fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/trade-market/scheduledMarketRecalc', () => ({ runScheduledMarketRecalc: m.tradeMarket }))
vi.mock('@/lib/draft-archive/ingestion/referenceWriter', () => ({
  syncMarketReferences: async () => ({ failed: 0 }),
  captureCachedReferences: async () => ({}),
  captureProviderAdp: async () => ({ unavailable: false }),
}))

import { GET } from '@/app/api/cron/recompute-allfantasy-adp/route'

let secondsFor: Record<string, number>
let sportErrors: Record<string, string[]>
let marketSeconds: number
const marketDone = vi.fn()
const after = <T,>(seconds: number, value: () => T) =>
  new Promise<T>((resolve) => setTimeout(() => resolve(value()), seconds * 1000))

function fire() {
  const state: { res?: Response } = {}
  void GET(new Request('https://example.test/api/cron/recompute-allfantasy-adp?sport=NFL,NBA,NHL') as never).then(
    (r) => { state.res = r },
  )
  return state
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.useFakeTimers({ now: new Date('2026-12-31T09:00:00Z') })
  secondsFor = { NFL: 20, NBA: 10, NHL: 10 }
  sportErrors = {}
  marketSeconds = 60
  m.recompute.mockImplementation(({ sport }: { sport: string }) =>
    after(secondsFor[sport]!, () => ({ sport, snapshotsWritten: 10, errors: sportErrors[sport] ?? [] })))
  m.tradeMarket.mockImplementation(() =>
    after(marketSeconds, () => {
      marketDone()
      return { written: 5, published: 5, tradesUsed: 9, sinceSeason: 2026, medianAdjustment: 0, attempts: [] }
    }))
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('recompute-allfantasy-adp and the 300s edge limit', () => {
  it('answers before the limit while the trade market rebuild runs on to its end', async () => {
    marketSeconds = 400
    const run = fire()
    await vi.advanceTimersByTimeAsync(275_000)

    expect(run.res, 'no answer by 275 s').toBeDefined()
    expect(run.res!.status).toBe(200)
    const body = await run.res!.json()
    expect(body.ok).toBe(true)
    expect(Object.keys(body.reports)).toEqual(['NFL', 'NBA', 'NHL'])
    expect(body.tradeMarket).toMatchObject({ ran: 'pending' })
    expect(body.stillRunning).toBeUndefined()

    expect(marketDone).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(300_000)
    expect(marketDone).toHaveBeenCalledTimes(1)
  })

  it('still reports a sport error when the rebuild is the slow part', async () => {
    sportErrors = { NHL: ['bad row'] }
    marketSeconds = 400
    const run = fire()
    await vi.advanceTimersByTimeAsync(275_000)
    expect(run.res, 'no answer by 275 s').toBeDefined()
    expect(run.res!.status).toBe(207)
    expect((await run.res!.json()).ok).toBe(false)
  })

  it('names the sports still running, and finishes them after the answer', async () => {
    secondsFor.NBA = 400
    const run = fire()
    await vi.advanceTimersByTimeAsync(275_000)
    expect(run.res, 'no answer by 275 s').toBeDefined()
    const body = await run.res!.json()
    expect(body.stillRunning).toEqual(['NBA', 'NHL'])
    expect(body.tradeMarket).toBeNull()

    await vi.advanceTimersByTimeAsync(600_000)
    expect(m.recompute).toHaveBeenCalledTimes(3)
    expect(m.heartbeat.mock.calls[0]![1]).toMatchObject({ rowsWritten: 30 })
  })

  it('is not a success when no sport finished', async () => {
    secondsFor.NFL = 400
    const run = fire()
    await vi.advanceTimersByTimeAsync(275_000)
    expect(run.res, 'no answer by 275 s').toBeDefined()
    expect(run.res!.status).toBe(500)
    expect((await run.res!.json()).ok).toBe(false)
  })

  it('leaves a run that fits as it was', async () => {
    const run = fire()
    await vi.advanceTimersByTimeAsync(110_000)
    const body = await run.res!.json()
    expect(run.res!.status).toBe(200)
    expect(body.tradeMarket).toMatchObject({ ran: true, result: { written: 5 } })
  })
})
