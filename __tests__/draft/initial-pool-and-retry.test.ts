import { afterEach, describe, expect, it, vi } from 'vitest'
import { readDraftPoolResponse } from '@/lib/draft-room/readDraftPoolResponse'
import { draftPoolSeedWithinBudget } from '@/lib/draft-room/readDraftPoolSeed'

const { findFirst, context, gate } = vi.hoisted(() => ({
  findFirst: vi.fn(), context: vi.fn(), gate: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: { draftPoolCache: { findFirst } } }))
vi.mock('@/lib/core-app/afIntelligenceGate', () => ({ withAfIntelligence: gate }))
vi.mock('@/lib/draft-room/ensureDraftPoolReady', () => ({ DRAFT_POOL_MAX_STALE_MS: 21600000, resolveDraftPoolCacheContext: context }))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe('authorized first render', () => {
  const seed = () => draftPoolSeedWithinBudget('league', 'viewer', 'NFL')
  const cached = () => ({
    expiresAt: new Date(Date.now() + 30000), syncedAt: new Date(),
    payload: { sport: 'NFL', entries: [{ name: 'Player', position: 'QB', aiAdp: 10 }] },
  })

  it('uses the exact league and roster key and returns only the gated response', async () => {
    context.mockResolvedValue({ effectiveLeagueTemplate: {}, standardCacheKey: 'roster-key' })
    findFirst.mockResolvedValue({ ...cached(), expiresAt: new Date(Date.now() - 1000) })
    gate.mockResolvedValue({ entries: [{ name: 'Player', position: 'QB' }], afIntelligenceLock: { unlocked: false } })
    const json = await seed()
    expect(findFirst.mock.calls[0][0].where).toMatchObject({ leagueId: 'league', cacheKey: 'roster-key' })
    expect(gate).toHaveBeenCalledWith(expect.objectContaining({ sport: 'NFL' }), 'viewer')
    expect(json).toContain('afIntelligenceLock')
    expect(json).not.toContain('aiAdp')
  })

  it('leaves bound tournaments, over-age data and misses to the authenticated endpoint', async () => {
    context.mockResolvedValueOnce({ effectiveLeagueTemplate: { hasSeasonTournamentBinding: true } })
      .mockResolvedValue({ effectiveLeagueTemplate: {}, standardCacheKey: 'exact' })
    expect(await seed()).toBeNull()
    expect(findFirst).not.toHaveBeenCalled()
    findFirst.mockResolvedValueOnce({ ...cached(), expiresAt: new Date(0) }).mockResolvedValueOnce(null)
    expect(await seed()).toBeNull()
    expect(await seed()).toBeNull()
    expect(gate).not.toHaveBeenCalled()
  })

  it('falls back on a failed plan check or a slow cache', async () => {
    vi.useFakeTimers()
    context.mockResolvedValue({ effectiveLeagueTemplate: {}, standardCacheKey: 'exact' })
    findFirst.mockResolvedValueOnce(cached()).mockReturnValueOnce(new Promise(() => {}))
    gate.mockRejectedValue(new Error('unavailable'))
    expect(await seed()).toBeNull()
    const pending = seed()
    await vi.advanceTimersByTimeAsync(1801)
    expect(await pending).toBeNull()
  })
})

describe('pool read recovery', () => {
  it('recovers from a timeout once and never resubmits a pick', async () => {
    vi.useFakeTimers()
    const get = vi.fn().mockRejectedValueOnce(new DOMException('Timeout', 'TimeoutError'))
      .mockResolvedValueOnce(Response.json({ entries: [] }))
    vi.stubGlobal('fetch', get)
    const result = readDraftPoolResponse(() => fetch('/draft/pool', { cache: 'no-store' }), () => true)
    await vi.advanceTimersByTimeAsync(800)
    expect(await result).toMatchObject({ res: { ok: true }, data: { entries: [] } })
    expect(get).toHaveBeenCalledTimes(2)
    for (const [url, opts] of get.mock.calls) {
      expect(url).toBe('/draft/pool')
      expect(opts.method).toBeUndefined()
    }
  })

  it.each([401, 403, 409, 429])('never retries HTTP %i', async status => {
    const get = vi.fn().mockResolvedValue(new Response(null, { status }))
    vi.stubGlobal('fetch', get)
    expect(await readDraftPoolResponse(() => fetch('/draft/pool', { cache: 'no-store' }), () => true)).toBeNull()
    expect(get).toHaveBeenCalledOnce()
  })

  it('stops a stale read during backoff', async () => {
    vi.useFakeTimers()
    const get = vi.fn().mockResolvedValue(new Response(null, { status: 503 }))
    vi.stubGlobal('fetch', get)
    let active = true
    const result = readDraftPoolResponse(() => fetch('/draft/pool', { cache: 'no-store' }), () => active)
    await vi.advanceTimersByTimeAsync(10)
    active = false
    await vi.advanceTimersByTimeAsync(800)
    expect(await result).toBeNull()
    expect(get).toHaveBeenCalledOnce()
  })
})
