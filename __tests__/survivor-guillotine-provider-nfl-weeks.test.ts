import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Production, 2026-12-22: week 16 was unplayed, its empty fetch threw, and week 15 stopped getting stat corrections. */
const db = vi.hoisted(() => ({ $queryRaw: vi.fn(), sportsDataCache: { createMany: vi.fn(), updateMany: vi.fn() } }))
const deps = vi.hoisted(() => ({ state: vi.fn(), catalog: vi.fn(), schedule: vi.fn(), week: vi.fn(), health: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/workers/providers/survivorSleeper', () => ({ fetchSGNflState: deps.state }))
vi.mock('@/lib/survivor-guillotine/providerCatalog', () => ({ syncSGProviderCatalog: deps.catalog }))
vi.mock('@/lib/survivor-guillotine/providerSchedule', async original => ({
  ...await original<typeof import('@/lib/survivor-guillotine/providerSchedule')>(), syncSGProviderSchedule: deps.schedule,
}))
vi.mock('@/lib/survivor-guillotine/providerNflSnapshot', () => ({ syncSGNflWeek: deps.week }))
vi.mock('@/lib/survivor-guillotine/providerHealth', () => ({ saveSGProviderHealth: deps.health }))
import { ingestSGProviderData } from '@/lib/survivor-guillotine/providerIngestion'

const past = new Date(Date.now() - 86400_000), future = new Date(Date.now() + 86400_000)
const row = (week: number, status: string, startTime: Date) => ({ externalId: week + status, homeTeam: 'KC', awayTeam: 'BUF', week, status, startTime })
const snapshot = (week: number) => ({ week, fetched: 1, changed: 0, removed: 0, complete: true, correctionsReady: true })

beforeEach(() => {
  vi.resetAllMocks()
  db.sportsDataCache.createMany.mockResolvedValue({ count: 1 })
  db.sportsDataCache.updateMany.mockResolvedValue({ count: 1 })
  db.$queryRaw.mockResolvedValue([])
  deps.health.mockResolvedValue(undefined)
  deps.catalog.mockResolvedValue({ skipped: true, players: 0 })
  deps.state.mockResolvedValue({ season: '2026', season_type: 'regular', week: 16 })
  deps.week.mockImplementation(async (_season: number, week: number) => snapshot(week))
})

describe('NFL weeks in one ingestion run', () => {
  it('skips an unplayed week with a replaced game and still refreshes the week before', async () => {
    deps.schedule.mockResolvedValue({ games: 3, rows: [row(16, 'scheduled', future), row(16, 'cancelled', future), row(15, 'final', past)] })
    const result = await ingestSGProviderData({ sport: 'NFL' })
    expect(result).toMatchObject({ ok: true, waitingForWeeks: [16], snapshots: [{ week: 15 }] })
    expect(deps.week.mock.calls.map(([, week]) => week)).toEqual([15])
  })

  it('refreshes the other weeks when one fails, and still reports the run as failed', async () => {
    deps.schedule.mockResolvedValue({ games: 2, rows: [row(16, 'live', past), row(15, 'final', past)] })
    deps.week.mockImplementation(async (_season: number, week: number) => {
      if (week === 16) throw Error('NFL weekly stats could not be fetched (3 attempts)')
      return snapshot(week)
    })
    const result = await ingestSGProviderData({ sport: 'NFL' })
    expect(deps.week.mock.calls.map(([, week]) => week)).toEqual([16, 15])
    expect(result).toMatchObject({ ok: false, error: 'NFL weekly stats could not be fetched (3 attempts)' })
    expect(deps.health).toHaveBeenCalledWith('NFL', 2026, expect.objectContaining({ status: 'failed' }))
  })
})
