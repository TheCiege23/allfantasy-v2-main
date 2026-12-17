import { expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'
import { GET } from '@/app/api/cron/import-backfill-sweeper/route'

const db = vi.hoisted(() => ({
  findMany: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), repair: vi.fn(),
}))
vi.mock('@/app/api/cron/_auth', () => ({ requireCronAuth: () => true }))
vi.mock('@/lib/prisma', () => ({ prisma: { league: db } }))
vi.mock('@/lib/production-health/syncJobRunTelemetry', () => ({ recordSyncJobRun: vi.fn() }))
vi.mock('@/lib/league-import/sleeper/SleeperHistoricalBackfillService', () => ({
  syncSleeperHistoricalBackfillAfterImport: db.repair,
}))

it('selects pending history before limiting, skips live runs and requires an exclusive claim', async () => {
  const settings = { historicalBackfillStatus: 'pending', historicalBackfillStartedAt: '2020-01-01T00:00:00Z' }
  const old = { id: 'old', platform: 'sleeper', settings }
  db.findMany.mockResolvedValue([old, { ...old, id: 'raced' }, { ...old, id: 'live',
    settings: { ...settings, historicalBackfillStartedAt: new Date().toISOString() } }])
  db.updateMany.mockImplementation(async ({ where }) => ({ count: where.id === 'old' ? 1 : 0 }))
  db.findUnique.mockResolvedValue(old)
  db.update.mockResolvedValue({})
  db.repair.mockResolvedValue({ historyStatus: 'partial', backfill: { success: false } })
  const response = await GET({} as NextRequest)
  expect(db.findMany.mock.calls[0][0]).toMatchObject({
    where: { settings: { path: ['historicalBackfillStatus'], equals: 'pending' } }, take: 500,
  })
  expect(db.updateMany).toHaveBeenCalledTimes(2)
  expect(db.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'old', settings: { equals: settings } } }))
  expect(db.repair).toHaveBeenCalledExactlyOnceWith({ leagueId: 'old', isDynasty: false })
  expect(await response.json()).toMatchObject({ stale: 2, attempted: 1, outcomes: [{ status: 'partial' }] })
})
