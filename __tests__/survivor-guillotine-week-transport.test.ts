// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const limiter = vi.hoisted(() => ({ canCall: vi.fn(), recordCall: vi.fn() }))
vi.mock('@/lib/workers/rate-limit-manager', () => ({ rateLimitManager: limiter }))
import { fetchNflWeekPlayerMap } from '@/lib/workers/providers/survivorSleeper'

const request = vi.fn()
const line = () => new Response(JSON.stringify({ '100': { stats: { rec: 2 } } }))
beforeEach(() => {
  vi.stubEnv('AF_TTL_MEMO_IN_TESTS', '1')
  vi.stubGlobal('fetch', request.mockReset().mockImplementation(async () => line()))
  limiter.canCall.mockReset().mockResolvedValue(true)
  limiter.recordCall.mockReset().mockResolvedValue(undefined)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('weekly Sleeper transport', () => {
  it('shares concurrent and sequential reads, without sharing mutable maps or certifying cached stats', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const read = () => fetchNflWeekPlayerMap(2026, 11, 'regular', { liveRead: true })
    const results = await Promise.all(Array.from({ length: 10 }, read))
    results[0]!.clear()
    expect((await read())?.get('100')).toEqual({ rec: 2 })
    expect(request).toHaveBeenCalledTimes(1)
    await fetchNflWeekPlayerMap(2026, 11, 'regular')
    expect(request).toHaveBeenCalledTimes(2)
    vi.setSystemTime(Date.now() + 30_001)
    await read()
    expect(request).toHaveBeenCalledTimes(3)
  })

  it('keeps season, slate type and week separate and never memoizes an empty or failed response', async () => {
    request.mockResolvedValueOnce(new Response('{}')).mockResolvedValueOnce(new Response(null, { status: 503 }))
    const read = (season = 2026, week = 9, type = 'regular') => fetchNflWeekPlayerMap(season, week, type, { liveRead: true })
    expect((await read())?.size).toBe(0)
    expect(await read()).toBeNull()
    expect((await read())?.size).toBe(1)
    await read(2025)
    await read(2026, 8)
    await read(2026, 9, 'pre')
    expect(request).toHaveBeenCalledTimes(6)
    expect(limiter.recordCall).toHaveBeenCalledWith('sleeper', 'stats/nfl/week', 503, expect.any(Number), { cached: false })
  })

  it('reports an exhausted budget to Survivor without hitting the provider or breaking live readers', async () => {
    limiter.canCall.mockResolvedValue(false)
    await expect(fetchNflWeekPlayerMap(2026, 14, 'regular', { reportQuota: true })).rejects.toThrow('Sleeper quota exhausted')
    expect(await fetchNflWeekPlayerMap(2026, 14, 'regular')).toBeNull()
    expect(request).not.toHaveBeenCalled()
  })
})
