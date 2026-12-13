import { afterEach, describe, expect, it, vi } from 'vitest'
import { pruneSyncJobRuns, SYNC_JOB_RUN_RETENTION } from '@/lib/production-health/pruneSyncJobRuns'

/** Approved retention for sync_job_runs (work order 2026-12-12 §2f). */
type Call = { sql: string; values: unknown[] }
function fakePrisma(answer: (call: Call, i: number) => number | Error) {
  const calls: Call[] = []
  const prisma = {
    $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const call = { sql: strings.join('$'), values }
      calls.push(call)
      const r = answer(call, calls.length - 1)
      if (r instanceof Error) throw r
      return r
    }),
  }
  return { prisma: prisma as never, calls }
}
const NOW = new Date('2026-12-13T00:00:00Z')
const daysBefore = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString()

afterEach(() => { delete process.env.SYNC_JOB_RUNS_PRUNE_DISABLED })

describe('pruneSyncJobRuns', () => {
  it('keeps clean runs 30 days and failed/partial/timed_out 90, and never names running', async () => {
    const { prisma, calls } = fakePrisma(() => 0)
    const out = await pruneSyncJobRuns(prisma, { now: NOW })
    expect(out).toMatchObject({ available: true, deleted: 0, capped: false })
    const seen = calls.map((c) => [c.values[0], (c.values[1] as Date).toISOString()])
    expect(seen).toEqual([
      ['success', daysBefore(30)], ['skipped', daysBefore(30)], ['no_work', daysBefore(30)], ['waiting', daysBefore(30)],
      ['failed', daysBefore(90)], ['partial', daysBefore(90)], ['timed_out', daysBefore(90)],
    ])
    expect(SYNC_JOB_RUN_RETENTION.map((r) => r.status)).not.toContain('running')
  })

  it("never deletes a job's newest row, one status at a time, oldest first", async () => {
    const { prisma, calls } = fakePrisma(() => 0)
    await pruneSyncJobRuns(prisma, { now: NOW })
    const sql = calls[0].sql.replace(/\s+/g, ' ')
    expect(sql).toContain('n.job_name = r.job_name AND n.started_at > r.started_at')
    expect(sql).toContain('r.status = $ AND r.started_at < $')
    expect(sql).toContain('ORDER BY r.started_at')
  })

  it('repeats a full batch until a short one, then moves on, and totals by status', async () => {
    const answers = [3, 3, 1] // success: full, full, short; every later status: 0
    const { prisma, calls } = fakePrisma((_c, i) => answers[i] ?? 0)
    const out = await pruneSyncJobRuns(prisma, { now: NOW, batchSize: 3 })
    expect(out.deleted).toBe(7)
    expect(out.byStatus).toEqual({ success: 7 })
    expect(calls.slice(0, 4).map((c) => c.values[0])).toEqual(['success', 'success', 'success', 'skipped'])
  })

  it('stops at its budget and says so', async () => {
    let t = 0
    const { prisma } = fakePrisma(() => { t += 6_000; return 5 })
    const out = await pruneSyncJobRuns(prisma, { now: NOW, batchSize: 5, budgetMs: 15_000, clock: () => t })
    expect(out.capped).toBe(true)
    expect(out.batches).toBe(3)
  })

  it('reports a database error instead of throwing, and can be switched off', async () => {
    const { prisma } = fakePrisma(() => new Error('boom'))
    expect(await pruneSyncJobRuns(prisma, { now: NOW })).toMatchObject({ available: false, error: 'boom' })
    process.env.SYNC_JOB_RUNS_PRUNE_DISABLED = 'true'
    const off = fakePrisma(() => 0)
    expect(await pruneSyncJobRuns(off.prisma, { now: NOW })).toMatchObject({ available: false, error: 'disabled' })
    expect(off.calls).toHaveLength(0)
  })
})
