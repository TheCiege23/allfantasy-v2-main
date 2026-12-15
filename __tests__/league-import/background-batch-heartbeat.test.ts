import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  $executeRaw: vi.fn(),
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
  platformNotification: { upsert: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))

import { HEARTBEAT_INTERVAL_MS, startLeaseHeartbeat, tick } from '@/lib/league-import/backgroundBatch'

const sql = (call: unknown[]) => (call[0] as TemplateStringsArray).join('?')
const isLeaseHeartbeat = (call: unknown[]) => /UPDATE af_import_worker_health[\s\S]*EXISTS/.test(sql(call))
const leaseHeartbeats = () => db.$executeRaw.mock.calls.filter(isLeaseHeartbeat)

const job = {
  id: 'job-1', owner_id: 'u', provider: 'sleeper', attempts: 0, outcomes: [],
  items: [{ sourceId: '1313587080630140928', name: 'Nfl Dreaming 2!' }], interrupted: false,
}

/** Returns a commit whose response arrives after `ms` of (fake) time. */
function slowCommit(ms: number, result: () => Response | Promise<Response> = () => Response.json({ leagueId: 'l1' })) {
  return vi.fn(() => new Promise<Response>((resolve, reject) => {
    setTimeout(() => Promise.resolve().then(result).then(resolve, reject), ms)
  }))
}

let leaseHeld: boolean
beforeEach(() => {
  vi.useFakeTimers()
  leaseHeld = true
  db.$executeRaw.mockReset().mockImplementation(async (...call: unknown[]) =>
    isLeaseHeartbeat(call) ? (leaseHeld ? 1 : 0) : 1)
  db.$queryRaw.mockReset().mockResolvedValue([job])
  db.$transaction.mockReset().mockImplementation(fn => fn(db))
  db.platformNotification.upsert.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('worker heartbeat during long imports', () => {
  it('keeps the worker fresh through a 280-second import and stops when it finishes', async () => {
    const commit = slowCommit(280_000)
    const run = tick(commit)
    await vi.advanceTimersByTimeAsync(280_000)
    expect(await run).toBe(true)
    // 60, 120, 180, 240 s: the 3-minute readiness window never lapses.
    expect(leaseHeartbeats()).toHaveLength(4)
    // Each refresh names this job and this tick's lease token.
    const [, jobId, token] = leaseHeartbeats()[0]
    expect(jobId).toBe('job-1')
    expect(token).toEqual(expect.any(String))
    await vi.advanceTimersByTimeAsync(10 * HEARTBEAT_INTERVAL_MS)
    expect(leaseHeartbeats()).toHaveLength(4)
    expect(commit).toHaveBeenCalledTimes(1)
    expect(db.platformNotification.upsert).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('survives one failed refresh without retrying the import', async () => {
    let n = 0
    db.$executeRaw.mockImplementation(async (...call: unknown[]) => {
      if (!isLeaseHeartbeat(call)) return 1
      n += 1
      if (n === 1) throw new Error('connection reset')
      return 1
    })
    const commit = slowCommit(181_000)
    const run = tick(commit)
    await vi.advanceTimersByTimeAsync(181_000)
    await run
    expect(n).toBe(3) // the failure at 60 s did not stop the refreshes at 120 and 180 s
    expect(commit).toHaveBeenCalledTimes(1)
    expect(db.platformNotification.upsert.mock.calls[0][0].create.meta).toMatchObject({ ready: 1, issues: 0 })
  })

  it('stops refreshing as soon as the lease is no longer this tick’s', async () => {
    const commit = slowCommit(600_000)
    const run = tick(commit)
    await vi.advanceTimersByTimeAsync(130_000)
    expect(leaseHeartbeats()).toHaveLength(2)
    leaseHeld = false
    await vi.advanceTimersByTimeAsync(60_000) // the refresh at 180 s finds no lease
    expect(leaseHeartbeats()).toHaveLength(3)
    await vi.advanceTimersByTimeAsync(410_000)
    expect(leaseHeartbeats()).toHaveLength(3)
    await run
    expect(commit).toHaveBeenCalledTimes(1)
  })

  it('starts no heartbeat for an interrupted job it will not resend', async () => {
    db.$queryRaw.mockResolvedValue([{ ...job, interrupted: true }])
    const commit = vi.fn()
    await tick(commit)
    await vi.advanceTimersByTimeAsync(5 * HEARTBEAT_INTERVAL_MS)
    expect(commit).not.toHaveBeenCalled()
    expect(leaseHeartbeats()).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('clears the timer when the import throws', async () => {
    const commit = slowCommit(90_000, () => { throw new Error('provider exploded') })
    const run = tick(commit)
    await vi.advanceTimersByTimeAsync(90_000)
    await run
    expect(leaseHeartbeats()).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
    expect(db.platformNotification.upsert.mock.calls[0][0].create.meta).toMatchObject({ ready: 0, issues: 1 })
  })

  it('never runs two refreshes at once when the database is slow', async () => {
    let active = 0
    let peak = 0
    db.$executeRaw.mockImplementation(async (...call: unknown[]) => {
      if (!isLeaseHeartbeat(call)) return 1
      active += 1
      peak = Math.max(peak, active)
      await new Promise(r => setTimeout(r, 150_000)) // slower than the interval
      active -= 1
      return 1
    })
    const stop = startLeaseHeartbeat('job-1', 'token', HEARTBEAT_INTERVAL_MS)
    await vi.advanceTimersByTimeAsync(600_000)
    stop()
    stop() // idempotent
    expect(peak).toBe(1)
    expect(leaseHeartbeats().length).toBeGreaterThan(1)
  })
})
