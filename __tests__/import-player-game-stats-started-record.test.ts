import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The multi-sport sweep's heartbeat must exist from the moment it starts: on 2026-12-23 a worker
 * redeploy killed a run and, because the row was written only at the end, the day looked unfired.
 * The telemetry module is the real one; only prisma and the providers are faked.
 */
const db = vi.hoisted(() => ({
  create: vi.fn(async (_args: { data: Record<string, unknown> }) => ({ id: 'run-1' })),
  update: vi.fn(async (_args: { where: { id: string }; data: Record<string, unknown> }) => ({})),
  updateMany: vi.fn(async () => ({ count: 0 })),
}))
const ingest = vi.hoisted(() => vi.fn())
const schemaReady = vi.hoisted(() => vi.fn(async () => true))

vi.mock('@/lib/prisma', () => ({ prisma: { syncJobRun: db } }))
vi.mock('@/app/api/cron/_auth', () => ({ requireCronAuth: () => true }))
vi.mock('@/lib/player-game-stats/importPlayerGameStats', () => ({ isPlayerGameStatsSchemaReady: schemaReady }))
vi.mock('@/lib/sports-data/rollingInsightsGameLogs', () => ({
  ingestRollingInsightsGameLogs: ingest,
  recentDates: () => ['2026-12-22'],
  dateRange: () => [],
  lateIdentityBoxDates: async () => [],
}))
vi.mock('@/lib/projections/dailySportFormStore', () => ({ writeDailySportFormCache: async () => ({}) }))

import { GET } from '@/app/api/cron/import-player-game-stats/route'

const run = () =>
  GET(new Request('http://worker.test/api/cron/import-player-game-stats?multiSport=1&sport=MLB&dryRun=true') as never)

beforeEach(() => {
  vi.clearAllMocks()
  schemaReady.mockResolvedValue(true)
})

describe('import-player-game-stats?multiSport=1', () => {
  it('has a running row while it works, and closes that same row when it finishes', async () => {
    let finish!: (v: unknown) => void
    ingest.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    const response = run()
    await vi.waitFor(() => expect(ingest).toHaveBeenCalled())

    // A container killed here leaves exactly this behind.
    expect(db.create).toHaveBeenCalledTimes(1)
    expect(db.create.mock.calls[0][0].data).toMatchObject({
      jobName: 'cron-import-player-game-stats-multisport', jobScope: 'MLB', status: 'running',
    })
    expect(db.update).not.toHaveBeenCalled()

    finish({ written: 7, errors: [] })
    expect((await response).status).toBe(200)
    expect(db.create).toHaveBeenCalledTimes(1)
    expect(db.update).toHaveBeenCalledTimes(1)
    expect(db.update.mock.calls[0][0]).toMatchObject({ where: { id: 'run-1' }, data: { status: 'success', rowsWritten: 7 } })
  })

  it('closes the row as failed when a sport failed', async () => {
    ingest.mockResolvedValue({ written: 0, errors: ['provider down'] })
    await run()
    expect(db.update.mock.calls[0][0].data).toMatchObject({ status: 'failed', errorMessage: 'MLB: provider down' })
  })

  it('does not record success for a run that never reached the sweep', async () => {
    schemaReady.mockResolvedValue(false)
    await run()
    expect(ingest).not.toHaveBeenCalled()
    expect(db.update.mock.calls[0][0].data).toMatchObject({ status: 'failed' })
  })
})
