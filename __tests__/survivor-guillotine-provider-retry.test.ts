import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Work order 2026-12-12 §2e: Survivor provider feeds failed 21–23% of runs. */
const db = vi.hoisted(() => ({ $transaction: vi.fn(), $executeRaw: vi.fn(), $queryRaw: vi.fn(), playerWeeklyScore: { deleteMany: vi.fn() } }))
const provider = vi.hoisted(() => ({ fetch: vi.fn(), coverage: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/workers/providers/survivorSleeper', () => ({ fetchNflWeekPlayerMap: provider.fetch }))
vi.mock('@/lib/sports-data/statCoverage', () => ({ recordNflWeeklyCoverage: provider.coverage, statCoverageCorrectionsReady: () => true }))
import { syncSGNflWeek } from '@/lib/survivor-guillotine/providerNflSnapshot'
import { sgNbaBoxStillExpected, SG_NBA_FINAL_GRACE_MS, SG_NBA_LIVE_GRACE_MS } from '@/lib/survivor-guillotine/nbaBoxGrace'

beforeEach(() => {
  vi.resetAllMocks()
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) => fn(db))
  provider.coverage.mockResolvedValue(true)
  db.$queryRaw.mockResolvedValue([{ recordedAt: new Date() }])
  db.$executeRaw.mockResolvedValue(1)
  db.playerWeeklyScore.deleteMany.mockResolvedValue({ count: 0 })
})

describe('NFL weekly stats fetch retries', () => {
  it('retries a failed fetch and succeeds on a later attempt', async () => {
    provider.fetch.mockResolvedValueOnce(null).mockResolvedValueOnce(new Map()).mockResolvedValueOnce(new Map([['123', { rec: 1 }]]))
    const result = await syncSGNflWeek(2026, 14, new Date(), [0, 0])
    expect(provider.fetch).toHaveBeenCalledTimes(3)
    expect(result.fetched).toBe(1)
  })

  it('does not retry a fetch that answered', async () => {
    provider.fetch.mockResolvedValue(new Map([['123', { rec: 1 }]]))
    await syncSGNflWeek(2026, 14, new Date(), [0, 0])
    expect(provider.fetch).toHaveBeenCalledTimes(1)
  })

  it('fails after the last attempt and says how many were made', async () => {
    provider.fetch.mockResolvedValue(null)
    await expect(syncSGNflWeek(2026, 14, new Date(), [0, 0])).rejects.toThrow('NFL weekly stats could not be fetched (3 attempts)')
    expect(provider.fetch).toHaveBeenCalledTimes(3)
    expect(db.$transaction).not.toHaveBeenCalled()
  })
})

describe('NBA box certification grace', () => {
  const now = new Date('2026-12-12T04:00:00Z')
  const ago = (ms: number) => new Date(now.getTime() - ms)
  it('waits for a game still being played', () => {
    expect(sgNbaBoxStillExpected({ status: 'in_progress', startTime: ago(2 * 3600_000) }, now)).toBe(true)
  })
  it('waits for a game that went final recently', () => {
    expect(sgNbaBoxStillExpected({ status: 'final', startTime: ago(3 * 3600_000) }, now)).toBe(true)
  })
  it('counts a final game past its grace as missing', () => {
    expect(sgNbaBoxStillExpected({ status: 'final', startTime: ago(SG_NBA_FINAL_GRACE_MS + 60_000) }, now)).toBe(false)
  })
  it('counts a game stuck short of final past its grace as missing', () => {
    expect(sgNbaBoxStillExpected({ status: 'in_progress', startTime: ago(SG_NBA_LIVE_GRACE_MS + 60_000) }, now)).toBe(false)
  })
})
