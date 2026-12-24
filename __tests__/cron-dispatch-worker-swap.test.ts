// @vitest-environment node
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { GET as deployMarker } from '../app/api/af-debug/sha/route'
// @ts-expect-error -- .mjs script, no types. Importing it fires nothing (`invokedDirectly` guard).
import { RERUN_LOCKS, looksKilled, rerunDelayMs, rerunsAfterSwap } from '../scripts/cron-dispatch.mjs'

/*
 * 2026-12-23: a worker deploy replaced the container 50 s into the 07:00 UTC multi-sport stats job.
 * The dispatcher got Railway's 502, assumed the handler was still running, and nothing ran the job
 * again until the next night. These run the REAL dispatcher against a server that plays the worker.
 */

const SCRIPT = path.resolve('scripts/cron-dispatch.mjs')
const RAILWAY_DEAD = '{"status":"error","code":502,"message":"Application failed to respond","request_id":"x"}'
const NIGHTLY = ['--path', '/api/cron/import-projections'] // daily, and registered once
const MULTI_SPORT = '/api/cron/import-player-game-stats?multiSport=1&days=2'

type Worker = { deployment: string; jobs: string[] }
type OnJob = (args: { n: number; req: http.IncomingMessage; res: http.ServerResponse; worker: Worker }) => void

function ok(res: http.ServerResponse) {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end('{"ok":true}')
}
function dead(res: http.ServerResponse, body = RAILWAY_DEAD) {
  res.writeHead(502, { 'content-type': 'application/json' })
  res.end(body)
}

/** `marker` answers the deployment question; by default the worker's current deployment. */
function dispatch(
  onJob: OnJob,
  args: string[] = NIGHTLY,
  marker: (worker: Worker) => string | null = (w) => w.deployment,
): Promise<{ jobs: string[]; code: number | null; out: string }> {
  return new Promise((resolve, reject) => {
    const worker: Worker = { deployment: 'old', jobs: [] }
    const srv = http.createServer((req, res) => {
      if (req.url === '/api/af-debug/sha') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, deploymentId: marker(worker) }))
        return
      }
      worker.jobs.push(req.url ?? '')
      onJob({ n: worker.jobs.length, req, res, worker })
    })
    srv.listen(0, '127.0.0.1', () => {
      const child = spawn(process.execPath, [SCRIPT, ...args, '--retry-window-ms', '100', '--rerun-settle-ms', '150'], {
        env: {
          ...process.env,
          APP_URL: `http://127.0.0.1:${(srv.address() as { port: number }).port}`,
          CRON_SECRET: 'test-secret-never-a-real-one',
        },
      })
      let out = ''
      child.stdout.on('data', (d) => { out += String(d) })
      child.stderr.on('data', (d) => { out += String(d) })
      child.on('error', reject)
      child.on('close', (code) => {
        srv.close()
        resolve({ jobs: worker.jobs, code, out })
      })
    })
  })
}

describe('a daily job killed by a worker deploy', () => {
  it('is run again once, and the night counts as a success', async () => {
    const { jobs, code, out } = await dispatch(({ n, res, worker }) => {
      if (n > 1) return ok(res)
      setTimeout(() => { worker.deployment = 'new'; dead(res) }, 300)
    })
    expect(jobs).toEqual([NIGHTLY[1], NIGHTLY[1]])
    expect(code).toBe(0)
    expect(out).toContain('A worker deploy killed')
    expect(out).toContain('1/1 succeeded')
  }, 30_000)

  it('is run again when the connection drops instead of answering 502', async () => {
    const { jobs, code } = await dispatch(({ n, req, res, worker }) => {
      if (n > 1) return ok(res)
      setTimeout(() => { worker.deployment = 'new'; req.socket.destroy() }, 300)
    })
    expect(jobs).toHaveLength(2)
    expect(code).toBe(0)
  }, 30_000)

  it('is run again when an old replica still answers just after the kill', async () => {
    let asks = 0
    const { jobs, code } = await dispatch(
      ({ n, res }) => (n > 1 ? ok(res) : void setTimeout(() => dead(res), 300)),
      NIGHTLY,
      () => ((asks += 1) > 3 ? 'new' : 'old'),
    )
    expect(jobs).toHaveLength(2)
    expect(code).toBe(0)
  }, 30_000)

  it('is not retried at once when killed in its first seconds, only after the swap settles', async () => {
    const at: number[] = []
    const { jobs, code } = await dispatch(({ n, res, worker }) => {
      at.push(Date.now())
      if (n > 1) return ok(res)
      worker.deployment = 'new'
      dead(res)
    }, [...NIGHTLY, '--retry-window-ms', '5000'])
    expect(jobs).toHaveLength(2)
    expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(140)
    expect(code).toBe(0)
  }, 30_000)

  it('the 2026-12-23 night: the 07:00 stats job is run again after the other 07:00 job', async () => {
    const { jobs, code } = await dispatch(({ n, res, worker }) => {
      if (n > 1) return ok(res)
      setTimeout(() => { worker.deployment = 'new'; dead(res) }, 300)
    }, ['--schedule', '0 7 * * *'])
    expect(jobs).toEqual([MULTI_SPORT, '/api/cron/import-schedules?sport=all', MULTI_SPORT])
    expect(code).toBe(0)
  }, 30_000)

  it('is not chased: killed a second time, it is reported as a failure', async () => {
    const { jobs, code } = await dispatch(({ n, res, worker }) => {
      setTimeout(() => { worker.deployment = `new-${n}`; dead(res) }, 300)
    })
    expect(jobs).toHaveLength(2)
    expect(code).toBe(1)
  }, 30_000)
})

describe('a job that may still be running, or finished, is never run twice', () => {
  it('same deployment: the 502 alone is not proof', async () => {
    const { jobs, code, out } = await dispatch(({ res }) => void setTimeout(() => dead(res), 300))
    expect(jobs).toHaveLength(1)
    expect(code).toBe(1)
    expect(out).toContain('NOT retried')
  }, 30_000)

  it('the deployment cannot be read: no second run', async () => {
    const { jobs, code } = await dispatch(({ res }) => void setTimeout(() => dead(res), 300), NIGHTLY, () => null)
    expect(jobs).toHaveLength(1)
    expect(code).toBe(1)
  }, 30_000)

  it("the edge's own cut says `upstream error`, even across a deploy", async () => {
    const { jobs } = await dispatch(({ res, worker }) => {
      setTimeout(() => { worker.deployment = 'new'; dead(res, 'upstream error') }, 300)
    })
    expect(jobs).toHaveLength(1)
  }, 30_000)

  it('it finished, and a deploy happened anyway', async () => {
    const { jobs, code } = await dispatch(({ res, worker }) => {
      worker.deployment = 'new'
      ok(res)
    })
    expect(jobs).toHaveLength(1)
    expect(code).toBe(0)
  }, 30_000)

  it('an hourly job is left to its next run', async () => {
    const { jobs } = await dispatch(({ res, worker }) => {
      setTimeout(() => { worker.deployment = 'new'; dead(res) }, 300)
    }, ['--path', '/api/cron/fantasycalc-warm'])
    expect(jobs).toHaveLength(1)
  }, 30_000)

  it('a dead connection at the 5-minute cut is not a kill', () => {
    expect(looksKilled({ ok: false, status: null, dropped: true, elapsedMs: 300_008 })).toBe(false)
    expect(looksKilled({ ok: false, status: null, dropped: true, elapsedMs: 50_542 })).toBe(true)
  })
})

describe('what the rerun relies on', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('only schedules that are not hourly', () => {
    expect(rerunsAfterSwap('0 7 * * *')).toBe(true)
    expect(rerunsAfterSwap('0 */6 * * *')).toBe(true)
    expect(rerunsAfterSwap('45 * * * *')).toBe(false)
  })

  it('waits out the lock a killed run leaves behind, using the thresholds in the code', () => {
    const minutes = (file: string, re: RegExp) => Number(re.exec(fs.readFileSync(file, 'utf8'))?.[1]) * 60_000
    const nfl = minutes('lib/player-game-stats/importPlayerGameStats.ts', /const STALE_RUN_THRESHOLD_MS = (\d+) \* 60 \* 1000/)
    const adp = minutes('app/api/cron/recompute-allfantasy-adp/route.ts', /const TRADE_MARKET_SINGLE_FLIGHT_MS = (\d+) \* 60_000/)
    expect(RERUN_LOCKS.map((l: { holdMs: number }) => l.holdMs)).toEqual([nfl, adp])
    expect(rerunDelayMs('/api/cron/import-player-game-stats')).toBeGreaterThan(nfl)
    expect(rerunDelayMs('/api/cron/recompute-allfantasy-adp?sport=NFL')).toBeGreaterThan(adp)
    // The nightly multi-sport mode takes no lock, so it does not wait for one.
    expect(rerunDelayMs(MULTI_SPORT)).toBeLessThan(60_000)
  })

  it('the worker reports its Railway deployment id at the address the dispatcher asks', async () => {
    vi.stubEnv('RAILWAY_DEPLOYMENT_ID', 'dep-123')
    expect((await (await deployMarker()).json()).deploymentId).toBe('dep-123')
  })
})
