// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'

const m = vi.hoisted(() => ({
  auth: vi.fn(), claim: vi.fn(), release: vi.fn(), check: vi.fn(), nba: vi.fn(), telemetry: vi.fn(),
}))
vi.mock('@/app/api/cron/_auth', () => ({ requireCronAuth: m.auth }))
vi.mock('@/lib/prisma', () => ({ prisma: { sportsDataCache: {
  createMany: m.claim, delete: m.release, deleteMany: m.release,
} } }))
vi.mock('@/lib/af-projections/collegeRosterRecheck.cjs', () => ({ runCollegeProjectionRecheck: m.check }))
vi.mock('@/lib/af-projections/nbaFantraxRecheck', () => ({ runNbaFantraxProjectionRecheck: m.nba }))
vi.mock('@/lib/production-health/syncJobRunTelemetry', () => ({ withSyncJobRun: m.telemetry }))
import { GET } from '@/app/api/cron/college-weekly-projections/route'

const req = new Request('https://example.test/api/cron/college-weekly-projections') as NextRequest
describe('hourly AF projection rechecks', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    m.auth.mockReturnValue(true)
    m.claim.mockResolvedValue({ count: 1 })
    m.nba.mockResolvedValue({
      sport: 'NBA', checked: 62, projected: 0, weeklyWindow: true, warnings: [],
      writer: [{ written: 0, seasonLinesWritten: 0 }],
    })
    m.telemetry.mockImplementation(async (_, check, extract) => {
      const runs = await check()
      extract(runs)
      return runs
    })
  })
  it('requires the scheduler secret before claiming an hour', async () => {
    m.auth.mockReturnValue(false)
    expect((await GET(req)).status).toBe(401)
    expect(m.auth).toHaveBeenCalledWith(req, 'CRON_SECRET')
    expect(m.claim).not.toHaveBeenCalled()
  })
  it('skips duplicate dispatches', async () => {
    m.claim.mockResolvedValue({ count: 0 })
    expect((await GET(req)).status).toBe(200)
    expect(m.check).not.toHaveBeenCalled()
    expect(m.nba).not.toHaveBeenCalled()
  })
  it('accepts verified missing projections as a completed check', async () => {
    m.check.mockResolvedValue([{ sport: 'NCAAF', checked: 10, projected: 0, warnings: [] }])
    const response = await GET(req)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ runs: [
      { sport: 'NCAAF', checked: 10, projected: 0, warnings: 0 },
      { sport: 'NBA', checked: 62, projected: 0, warnings: 0 },
    ] })
    expect(m.release).not.toHaveBeenCalled()
  })
  it('makes a parity failure or partial source read retryable', async () => {
    m.check.mockResolvedValue([{ sport: 'NCAAF', error: 'roster parity' }, { sport: 'NCAAB', warnings: ['feed unavailable'] }])
    expect((await GET(req)).status).toBe(503)
    expect(m.release).toHaveBeenCalledExactlyOnceWith({ where: { cacheKey: expect.stringMatching(/^af:college-weekly-recheck:hour:/) } })
  })
  it('records a source that refuses us as a known gap: not a warning, not retryable', async () => {
    m.check.mockResolvedValue([{ sport: 'NCAAF', checked: 10, warnings: [], blocked: ['NCAAF: player directory blocked'] }])
    let outcome: { warnings?: string[]; knownGaps?: string[] } = {}
    m.telemetry.mockImplementation(async ({ jobName }, check, extract) => {
      const runs = await check()
      if (jobName === 'cron-college-weekly-projections') outcome = extract(runs)
      return runs
    })
    const response = await GET(req)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, runs: [{ sport: 'NCAAF', warnings: 0, blocked: 1 }, { sport: 'NBA' }] })
    expect(outcome.warnings).toEqual([])
    expect(outcome.knownGaps).toEqual(['NCAAF: player directory blocked'])
    expect(m.release).not.toHaveBeenCalled()
  })
  it('still retries and warns when a real warning comes with a refused source', async () => {
    m.check.mockResolvedValue([{ sport: 'NCAAF', warnings: [], blocked: ['blocked'] }, { sport: 'NCAAB', warnings: ['feed unavailable'], blocked: ['blocked'] }])
    let outcome: { warnings?: string[] } = {}
    m.telemetry.mockImplementation(async ({ jobName }, check, extract) => {
      const runs = await check()
      if (jobName === 'cron-college-weekly-projections') outcome = extract(runs)
      return runs
    })
    expect((await GET(req)).status).toBe(503)
    expect(outcome.warnings).toEqual(['feed unavailable'])
  })
  it('retries a failed college check without repeating a successful NBA recheck', async () => {
    const claimed = new Set<string>()
    m.claim.mockImplementation(async ({ data }) => {
      const key = data[0].cacheKey
      if (claimed.has(key)) return { count: 0 }
      claimed.add(key)
      return { count: 1 }
    })
    m.release.mockImplementation(async ({ where }) => { claimed.delete(where.cacheKey) })
    m.check.mockResolvedValueOnce([{ sport: 'NCAAF', warnings: ['feed unavailable'] }])
    m.check.mockResolvedValueOnce([{ sport: 'NCAAF', checked: 10, projected: 1 }])

    expect((await GET(req)).status).toBe(503)
    const retry = await GET(req)
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ ok: true, runs: [{ sport: 'NCAAF', warnings: 0 }] })
    expect(m.nba).toHaveBeenCalledOnce()
    expect(await (await GET(req)).json()).toEqual({ skipped: 'hour-already-claimed' })
  })
})
