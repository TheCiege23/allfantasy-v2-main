import { spawn } from 'node:child_process'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { firesAtMostOnceADay } from '../scripts/cron-dispatch.mjs'
import { readCronSchedule } from '../scripts/cron-tier.mjs'

/**
 * 2026-12-23: `/api/cron/import-player-game-stats?multiSport=1&days=2` started at 07:00:02, the worker
 * was redeployed at 07:00:51, the edge answered 502 after 50,542ms, and nothing ran the job again until
 * the next day. The 502 body below is the one that run logged.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DAILY_JOB = '/api/cron/import-player-game-stats?multiSport=1&days=2'
const SIBLING = '/api/cron/import-schedules?sport=all'
const EDGE_502 = '{"status":"error","code":502,"message":"Application failed to respond","request_id":"x"}'

type Worker = { deployment: string | null; calls: string[] }

/** Runs the real dispatcher against a fake worker. `job` answers every cron request. */
function dispatch(
  schedule: string,
  job: (req: http.IncomingMessage, res: http.ServerResponse, worker: Worker) => void,
  { edgeCutMs = 285_000, waitMs = 400, deployment = 'old' as string | null } = {},
): Promise<{ calls: string[]; code: number | null; out: string }> {
  return new Promise((resolve, reject) => {
    const worker: Worker = { deployment, calls: [] }
    const srv = http.createServer((req, res) => {
      if (req.url === '/api/af-debug/sha') {
        res.end(JSON.stringify({ ok: true, deploymentId: worker.deployment }))
        return
      }
      worker.calls.push(req.url ?? '')
      job(req, res, worker)
    })
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number }
      const child = spawn(
        process.execPath,
        ['scripts/cron-dispatch.mjs', '--schedule', schedule, '--retry-window-ms', '100', '--swap-timing', `${edgeCutMs},${waitMs},50,50`],
        { cwd: ROOT, env: { ...process.env, APP_URL: `http://127.0.0.1:${port}`, CRON_SECRET: 'test-secret-never-a-real-one' } },
      )
      let out = ''
      child.stdout.on('data', (d) => { out += String(d) })
      child.stderr.on('data', (d) => { out += String(d) })
      child.on('error', reject)
      child.on('close', (code) => {
        srv.close()
        resolve({ calls: worker.calls, code, out })
      })
    })
  })
}

const count = (calls: string[], url: string) => calls.filter((c) => c === url).length
const ok = (res: http.ServerResponse) => res.end('{"ok":true}')
/** Answer after the job has been running longer than the fast-retry window. */
const later = (fn: () => void) => setTimeout(fn, 300)

describe('a daily job cut off by a worker redeploy', () => {
  it('is run again once, and the other job on its schedule still runs once', async () => {
    const { calls, code, out } = await dispatch('0 7 * * *', (req, res, worker) => {
      if (req.url !== DAILY_JOB || worker.deployment === 'new') return void ok(res)
      later(() => {
        worker.deployment = 'new'
        res.writeHead(502).end(EDGE_502)
      })
    })
    expect(count(calls, DAILY_JOB)).toBe(2)
    expect(count(calls, SIBLING)).toBe(1)
    expect(out).toContain('the worker was redeployed under this job (old -> new)')
    expect(code).toBe(0)
  }, 30_000)

  it('is run again when the swap shows up as a dropped connection, and the new container answers late', async () => {
    const { calls, code } = await dispatch('0 7 * * *', (req, res, worker) => {
      if (req.url !== DAILY_JOB || worker.deployment === 'new') return void ok(res)
      later(() => {
        worker.deployment = null
        setTimeout(() => { worker.deployment = 'new' }, 150)
        req.socket.destroy()
      })
    }, { waitMs: 5_000 })
    expect(count(calls, DAILY_JOB)).toBe(2)
    expect(code).toBe(0)
  }, 30_000)

  it('is not run a third time when the rerun is cut off too', async () => {
    let n = 0
    const { calls, code } = await dispatch('0 7 * * *', (req, res, worker) => {
      if (req.url !== DAILY_JOB) return void ok(res)
      later(() => {
        n += 1
        worker.deployment = `new-${n}`
        res.writeHead(502).end(EDGE_502)
      })
    })
    expect(count(calls, DAILY_JOB)).toBe(2)
    expect(code).toBe(1)
  }, 30_000)
})

describe('what is never run again', () => {
  // The worker is redeployed during every one of these unless it says otherwise.
  const cases: [string, Parameters<typeof dispatch>[1], Parameters<typeof dispatch>[2]?][] = [
    ['a job that finished', (_q, res, w) => later(() => { w.deployment = 'new'; ok(res) })],
    ['a job that finished and reported its own failure', (_q, res, w) =>
      later(() => { w.deployment = 'new'; res.writeHead(503).end('{"ok":false}') })],
    ['a job that answered 502 itself', (_q, res, w) =>
      later(() => { w.deployment = 'new'; res.writeHead(502).end('{"ok":false,"error":"provider down"}') })],
    ['a job cut off while the same deployment is still up: it may be running', (_q, res) =>
      later(() => { res.writeHead(502).end(EDGE_502) })],
    ["a job cut by the edge's 5-minute limit: it is still running", (_q, res, w) =>
      later(() => { w.deployment = 'new'; res.writeHead(502).end(EDGE_502) }), { edgeCutMs: 200 }],
    ['a job whose worker could not be identified beforehand', (_q, res, w) =>
      later(() => { w.deployment = 'new'; res.writeHead(502).end(EDGE_502) }), { deployment: null }],
  ]
  it.each(cases)('%s', async (_name, job, opts) => {
    const { calls } = await dispatch('0 7 * * *', (req, res, worker) => {
      if (req.url !== DAILY_JOB) return void ok(res)
      job(req, res, worker)
    }, opts)
    expect(count(calls, DAILY_JOB)).toBe(1)
  }, 30_000)

  it('an hourly job: its next firing is the retry', async () => {
    const { calls } = await dispatch('45 * * * *', (_req, res, worker) => later(() => {
      worker.deployment = 'new'
      res.writeHead(502).end(EDGE_502)
    }))
    expect(calls).toEqual(['/api/cron/college-weekly-projections'])
  }, 30_000)
})

it('says so in the log when it could not identify the worker, instead of going quiet', async () => {
  const { out } = await dispatch('0 7 * * *', (_req, res) => void ok(res), { deployment: null })
  expect(out).toContain('worker deployment unreadable')
}, 30_000)

describe('firesAtMostOnceADay', () => {
  it.each(['0 7 * * *', '40 6 * * *', '0 11 * * 1', '0 4 * * 3'])('%s: yes', (s) => expect(firesAtMostOnceADay(s)).toBe(true))
  it.each(['0 * * * *', '0 */6 * * *', '10 3,9 * * *', '0 14-19 * * 2', '*/15 * * * *', '15,45 * * * *', ''])(
    '%s: no', (s) => expect(firesAtMostOnceADay(s)).toBe(false))

  it('covers the job that was lost', () => {
    const job = readCronSchedule(ROOT).find((c: { path: string }) => c.path === DAILY_JOB)
    expect(firesAtMostOnceADay(job.schedule)).toBe(true)
  })
})
