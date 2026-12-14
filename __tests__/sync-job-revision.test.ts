import { afterEach, expect, it, vi } from 'vitest'
import { withSyncJobRun } from '@/lib/production-health/syncJobRunTelemetry'

const db = vi.hoisted(() => ({
  create: vi.fn().mockResolvedValue({ id: 'j' }), update: vi.fn(), updateMany: vi.fn().mockResolvedValue({ count: 0 }),
}))
vi.mock('@/lib/prisma', () => ({ prisma: { syncJobRun: db } }))
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

it.each([false, true])('links a running job to its executing revision even on failure (%s)', async fail => {
  const sha = 'ab'.repeat(20)
  vi.stubEnv('RAILWAY_GIT_COMMIT_SHA', sha)
  const task = withSyncJobRun({ jobName: 'cron-redraft-score-sync' }, async () => {
    if (fail) throw new Error('test failure')
    return 3
  }, n => ({ rowsWritten: n, metadata: { releaseSha: 'not a real revision' } }))
  if (fail) await expect(task).rejects.toThrow('test failure')
  else expect(await task).toBe(3)
  expect(db.create.mock.calls[0]![0].data.metadata.releaseSha).toBe(sha)
  expect(db.update.mock.calls[0]![0].data.metadata.releaseSha).toBe(sha)
})

it('does not persist arbitrary environment values', async () => {
  vi.stubEnv('RAILWAY_GIT_COMMIT_SHA', 'invalid value')
  await withSyncJobRun({ jobName: 'demo' }, async () => 1)
  expect(db.create.mock.calls[0]![0].data.metadata).not.toHaveProperty('releaseSha')
  expect(db.update.mock.calls[0]![0].data.metadata).not.toHaveProperty('releaseSha')
})
