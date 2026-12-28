// @vitest-environment node
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ college: vi.fn(), nba: vi.fn(), release: vi.fn() }))

vi.mock('@/app/api/cron/_auth', () => ({ requireCronAuth: () => true }))
vi.mock('@/lib/prisma', () => ({
  prisma: { sportsDataCache: { createMany: vi.fn(async () => ({ count: 1 })), deleteMany: h.release } },
}))
vi.mock('@/lib/production-health/syncJobRunTelemetry', () => ({
  withSyncJobRun: (_ctx: unknown, run: () => Promise<unknown>) => run(),
}))
vi.mock('@/lib/af-projections/collegeRosterRecheck.cjs', () => ({ runCollegeProjectionRecheck: h.college }))
vi.mock('@/lib/af-projections/nbaFantraxRecheck', () => ({ runNbaFantraxProjectionRecheck: h.nba }))

import { GET } from '@/app/api/cron/college-weekly-projections/route'

const NBA_OK = {
  sport: 'NBA', week: 10, checked: 62, projected: 0, weeklyWindow: true, warnings: [],
  writer: [{ seasonLinesWritten: 0, written: 0 }],
}
const call = () => GET(new NextRequest('http://localhost/api/cron/college-weekly-projections'))
let log: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  h.college.mockReset().mockResolvedValue([])
  h.nba.mockReset().mockResolvedValue(NBA_OK)
  h.release.mockReset().mockResolvedValue({ count: 1 })
  log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => vi.restoreAllMocks())

describe('/api/cron/college-weekly-projections when a part throws', () => {
  it('logs why the NBA part failed, without the credential, and keeps it out of the response', async () => {
    h.nba.mockRejectedValue(new Error('NBA feed down at https://feed.test/x?RSC_token=not-a-real-value'))
    const res = await call()
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ ok: false, runs: [{ sport: 'NBA', failed: true }] })
    expect(log).toHaveBeenCalledTimes(1)
    const line = String(log.mock.calls[0][0])
    expect(line).toContain('[college-weekly-projections] nba-fantrax failed: NBA feed down')
    expect(line).not.toContain('not-a-real-value')
    expect(h.release).toHaveBeenCalledTimes(1)
  })

  it('logs why the college part failed and still reports the NBA part', async () => {
    h.college.mockRejectedValue(new Error('no cohort'))
    const res = await call()
    expect(res.status).toBe(503)
    expect((await res.json()).runs).toMatchObject([{ sport: 'college', failed: true }, { sport: 'NBA', failed: false }])
    expect(log.mock.calls.map((c: unknown[]) => c[0])).toEqual(['[college-weekly-projections] college failed: no cohort'])
  })

  // A part can also come back with a warning, or an error it caught itself. Both make the route answer 503.
  it('logs the warnings and the caught error that make it answer 503, without the credential', async () => {
    h.college.mockResolvedValue([
      { sport: 'NCAAF', warnings: ['QB One: official school https://feed.test/x?RSC_token=not-a-real-value timed out'] },
      { sport: 'NCAAB', error: 'roster parity' },
    ])
    h.nba.mockResolvedValue({ ...NBA_OK, warnings: ['NBA AF projection board was unavailable'] })
    const res = await call()
    expect(res.status).toBe(503)
    expect(JSON.stringify(await res.json())).not.toMatch(/official school|roster parity|unavailable/)
    const lines = log.mock.calls.map((c: unknown[]) => String(c[0]))
    expect(lines).toHaveLength(3)
    expect(lines).toContain('[college-weekly-projections] NCAAB failed: roster parity')
    expect(lines).toContain('[college-weekly-projections] NBA 1 warning(s): NBA AF projection board was unavailable')
    expect(lines.find((l) => l.includes('NCAAF 1 warning(s): QB One: official school'))).toBeTruthy()
    expect(lines.join()).not.toContain('not-a-real-value')
  })

  it('logs nothing when both parts work', async () => {
    expect((await call()).status).toBe(200)
    expect(log).not.toHaveBeenCalled()
  })
})
