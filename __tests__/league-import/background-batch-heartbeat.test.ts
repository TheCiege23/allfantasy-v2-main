import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  $executeRaw: vi.fn(),
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
  platformNotification: { upsert: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))

import { importCanary, HEARTBEAT_INTERVAL_MS, startLeaseHeartbeat, tick } from '@/lib/league-import/backgroundBatch'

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

describe('isolated import canary', () => {
  const batchId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
  const scope = { batchId, owner: job.owner_id, leagueId: job.items[0].sourceId }
  afterEach(() => { vi.unstubAllEnvs() })

  it('requires explicit mode and a valid scope', () => {
    vi.stubEnv('AF_BACKGROUND_IMPORTS', 'canary')
    vi.stubEnv('AF_IMPORT_CANARY_OWNER', job.owner_id)
    vi.stubEnv('AF_IMPORT_CANARY_LEAGUE', scope.leagueId)
    vi.stubEnv('AF_IMPORT_CANARY_BATCH', '')
    expect(importCanary()).toBeNull()
    vi.stubEnv('AF_IMPORT_CANARY_BATCH', batchId)
    expect(importCanary()).toEqual(scope)
    vi.stubEnv('AF_BACKGROUND_IMPORTS', '0')
    expect(importCanary()).toBeNull()
  })

  it('filters before leasing and never signals public readiness or cleans other jobs', async () => {
    db.$queryRaw.mockResolvedValue([])
    expect(await tick(vi.fn(), scope)).toBe(false)
    const call = db.$queryRaw.mock.calls[0]
    expect(call.slice(1)).toEqual(expect.arrayContaining([false, batchId, scope.owner, scope.leagueId]))
    expect(sql(call)).toContain("provider = 'sleeper'")
    expect(db.$executeRaw).not.toHaveBeenCalled()
  })

  it('will not commit another owner, source, provider, deleted or multi-league job', async () => {
    const commit = vi.fn()
    for (const change of [{ owner_id: 'other' }, { id: 'other' }, { provider: 'fantrax' },
      { items: [{ sourceId: 'other' }] }, { items: [...job.items, ...job.items] },
      { items: [{ ...job.items[0], previouslyDeleted: true }] }]) {
      db.$queryRaw.mockResolvedValue([{ ...job, id: batchId, ...change }])
      expect(await tick(commit, scope)).toBe(false)
    }
    expect(commit).not.toHaveBeenCalled()
  })

  it('completes the matching job with one receipt and no public heartbeat', async () => {
    db.$queryRaw.mockResolvedValue([{ ...job, id: batchId }])
    const commit = slowCommit(90000)
    const run = tick(commit, scope)
    await vi.advanceTimersByTimeAsync(90000)
    expect(await run).toBe(true)
    expect(commit).toHaveBeenCalledWith(scope.owner, 'sleeper', job.items[0])
    expect(db.platformNotification.upsert).toHaveBeenCalledTimes(1)
    expect(db.$executeRaw.mock.calls.map(sql).join(' ')).not.toContain('af_import_worker_health')
  })
})
