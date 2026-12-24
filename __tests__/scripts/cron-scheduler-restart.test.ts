// @vitest-environment node
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * `allfantasy-cron` redeploys on most cron merges, and stop() kills its dispatchers. A daily job still
 * waiting its turn used to be lost until the next day. These tests run the REAL scheduler and
 * dispatcher, as the image ships them, against a fake worker whose claim endpoint is the REAL route
 * over an in-memory table.
 */

const store = vi.hoisted(() => ({
  rows: new Map<string, { cacheKey: string; data: unknown; expiresAt: Date; createdAt: Date }>(),
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    sportsDataCache: {
      findUnique: async ({ where }: any) => store.rows.get(where.cacheKey) ?? null,
      upsert: async ({ where, create, update }: any) => {
        const row = store.rows.get(where.cacheKey)
        if (row) return Object.assign(row, update)
        store.rows.set(where.cacheKey, { createdAt: new Date(), ...create })
      },
      createMany: async ({ data }: any) => {
        const fresh = data.filter((d: any) => !store.rows.has(d.cacheKey))
        for (const d of fresh) store.rows.set(d.cacheKey, { createdAt: new Date(), ...d })
        return { count: fresh.length }
      },
    },
  },
}))

import { POST } from '../../app/api/cron/dispatch-claim/route'
import { catchUp, catchupKind, isDailyOrRarer, missableSlots, RECORD_UNREADABLE } from '../../scripts/cron-ledger.mjs'
import { compileCron, dispatchArgs } from '../../scripts/cron-scheduler.mjs'

const SECRET = 'test-secret-never-a-real-one'
const MINUTE = 60_000
const DAILY_A = '/api/cron/daily-a?x=1'
const DAILY_B = '/api/cron/daily-b'
const HOURLY = '/api/cron/hourly'

// The slot is three minutes ago, so every scheduler below starts after it, whatever the time of day.
const slot = new Date(Math.floor(Date.now() / MINUTE) * MINUTE - 3 * MINUTE)
const daily = `${slot.getUTCMinutes()} ${slot.getUTCHours()} * * *`

let root: string
let worker: http.Server
let url: string
let sent: string[]
let recordUp: boolean
let deployment: string
/** A worker from before intraday jobs had their own record: it ignores `kind` and does not answer with it. */
let oldWorker: boolean
/** What the fake worker does with a job request. Default: answer 200. */
let onJob: (url: string, res: http.ServerResponse) => void
const running = new Set<ChildProcess>()

beforeAll(async () => {
  vi.stubEnv('CRON_SECRET', SECRET)
  // The image, minus the route files: exactly the scripts Dockerfile.cron copies.
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cron-restart-'))
  fs.mkdirSync(path.join(root, 'scripts'))
  const docker = fs.readFileSync('Dockerfile.cron', 'utf8')
  for (const f of docker.match(/scripts\/[\w-]+\.mjs(?=[^"]*\.\/scripts\/)/g)!) fs.copyFileSync(f, path.join(root, f))
  worker = http.createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    if (req.url === '/api/cron/dispatch-claim') {
      if (!recordUp) return void res.writeHead(404).end('{"message":"Application not found"}')
      const answer = await POST(
        new NextRequest(`http://worker${req.url}`, {
          method: 'POST',
          headers: { authorization: req.headers.authorization ?? '' },
          body: oldWorker ? JSON.stringify({ ...JSON.parse(body), kind: undefined }) : body,
        }),
      )
      const text = await answer.text()
      return void res.writeHead(answer.status, { 'content-type': 'application/json' }).end(oldWorker ? text.replace(/,"kind":"\w+"/, '') : text)
    }
    // Asking which deployment is serving is not a job.
    if (req.url === '/api/af-debug/sha') return void res.writeHead(200).end(JSON.stringify({ deploymentId: deployment }))
    sent.push(req.url!)
    onJob(req.url!, res)
  })
  await new Promise<void>((r) => worker.listen(0, '127.0.0.1', r))
  url = `http://127.0.0.1:${(worker.address() as AddressInfo).port}`
})

afterAll(() => {
  vi.unstubAllEnvs()
  worker.closeAllConnections()
  worker.close()
  fs.rmSync(root, { recursive: true, force: true })
})

function schedule(at: Date) {
  const everyDay = `${at.getUTCMinutes()} ${at.getUTCHours()} * * *`
  const crons = [
    { path: DAILY_A, schedule: everyDay },
    { path: DAILY_B, schedule: everyDay },
    { path: HOURLY, schedule: `${at.getUTCMinutes()} * * * *` },
  ]
  fs.writeFileSync(path.join(root, 'cron-schedule.json'), JSON.stringify({ crons }))
}

beforeEach(() => {
  schedule(slot)
  store.rows.clear()
  sent = []
  recordUp = true
  deployment = 'one'
  oldWorker = false
  onJob = (_url, res) => void res.writeHead(200).end('{}')
})

afterEach(() => {
  for (const c of running) c.kill('SIGKILL')
  running.clear()
})

function start(script: string, args: string[] = [], nodeArgs: string[] = []) {
  const child = spawn(process.execPath, [...nodeArgs, path.join(root, 'scripts', script), ...args], {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      APP_URL: url,
      CRON_SECRET: SECRET,
      CRON_SCHEDULER_LIVE: '1',
      CRON_CATCHUP_DELAY_MS: '0',
    },
  })
  running.add(child)
  const run = { child, out: '', closed: new Promise<number | null>((r) => child.on('close', (code) => r(code))) }
  child.stdout.on('data', (d) => (run.out += d))
  child.stderr.on('data', (d) => (run.out += d))
  return run
}

const dispatch = (...extra: string[]) =>
  start('cron-dispatch.mjs', ['--schedule', daily, '--slot', slot.toISOString(), ...extra])

async function until(what: string, ok: () => boolean, out: () => string = () => '') {
  const giveUp = Date.now() + 15_000
  while (!ok()) {
    if (Date.now() > giveUp) throw new Error(`timed out waiting for ${what}\n${out()}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

/** A scheduler start, up to the end of its catch-up, then a stop. */
async function restartScheduler() {
  const s = start('cron-scheduler.mjs')
  await until('the catch-up to finish', () => s.out.includes('[catch-up] done'), () => s.out)
  s.child.kill('SIGTERM')
  // Its children are gone once the fast window has ended; the rest is a 10s grace with nothing in it.
  await until('its children to stop', () => s.out.includes('[fast] window ended'), () => s.out)
  s.child.kill('SIGKILL')
  await s.closed
  return s.out
}

/** The record as it stands once an earlier day's jobs have been claimed. */
function recordKeptSince(at: Date) {
  store.rows.set('cron-dispatch:v1:since', {
    cacheKey: 'cron-dispatch:v1:since',
    data: {},
    expiresAt: new Date(at.getTime() + 90 * 86_400_000),
    createdAt: at,
  })
}
/** The same for intraday jobs, which have a record of their own. */
function intradayKeptSince(at: Date) {
  const cacheKey = 'cron-dispatch:v1:intraday:since'
  store.rows.set(cacheKey, { cacheKey, data: {}, expiresAt: new Date(at.getTime() + 90 * 86_400_000), createdAt: at })
}
const yesterday = () => new Date(slot.getTime() - 86_400_000)
const count = (p: string) => sent.filter((u) => u === p).length

describe('a scheduler restart in the middle of a daily schedule', () => {
  it('sends the job that was still waiting, once, and not the one already sent and still running', async () => {
    recordKeptSince(yesterday())
    onJob = (u, res) => void (u === DAILY_A || res.writeHead(200).end('{}')) // A is still running
    const before = dispatch()
    await until('job A to be sent', () => count(DAILY_A) === 1, () => before.out)
    before.child.kill('SIGTERM') // what stop() does to every child
    await before.closed
    expect(sent).toEqual([DAILY_A])

    await restartScheduler()
    expect(count(DAILY_B)).toBe(1)
    expect(count(DAILY_A)).toBe(1)

    // And another redeploy minutes later sends neither.
    const out = await restartScheduler()
    expect(count(DAILY_B)).toBe(1)
    expect(count(DAILY_A)).toBe(1)
    expect(out).toContain('already sent')
  }, 60_000)

  it('sends every daily job of a firing no scheduler was running for, and leaves hourly jobs alone', async () => {
    recordKeptSince(yesterday())
    await restartScheduler()
    expect(count(DAILY_A)).toBe(1)
    expect(count(DAILY_B)).toBe(1)
    expect(count(HOURLY)).toBe(0)
  }, 60_000)

  it('sends nothing for a firing from before sent jobs were recorded: it may well have run', async () => {
    const out = await restartScheduler()
    expect(count(DAILY_A) + count(DAILY_B)).toBe(0)
    expect(out).toContain('due before sent jobs were recorded')
  }, 60_000)

  it('a job stopped while it was being claimed is still sent, so "claimed" always means "sent"', async () => {
    recordKeptSince(yesterday())
    const claims = vi.spyOn(store.rows, 'set')
    const run = dispatch()
    claims.mockImplementationOnce(function (this: unknown, k: string, v: any) {
      claims.mockRestore()
      run.child.kill('SIGTERM') // the claim is written; its answer has not left the worker
      return store.rows.set(k, v)
    } as never)
    expect(await run.closed).toBe(143)
    expect(sent).toEqual([DAILY_A])
    await restartScheduler()
    expect(count(DAILY_A)).toBe(1)
    expect(count(DAILY_B)).toBe(1)
  }, 60_000)
})

describe('a scheduler restart in the middle of a six-hourly schedule', () => {
  const SIX_A = '/api/cron/six-a'
  const SIX_B = '/api/cron/six-b?x=1'
  const h = slot.getUTCHours()
  const expr = `${slot.getUTCMinutes()} ${[h, h + 6, h + 12, h + 18].map((x) => x % 24).sort((a, b) => a - b).join(',')} * * *`
  const sixHourly = () => start('cron-dispatch.mjs', ['--schedule', expr, '--slot', slot.toISOString()])
  beforeEach(() => {
    const crons = [SIX_A, SIX_B].map((p) => ({ path: p, schedule: expr }))
    fs.writeFileSync(path.join(root, 'cron-schedule.json'), JSON.stringify({ crons }))
    recordKeptSince(yesterday())
  })

  it('sends the job that was still waiting, once, and not the one still running (2026-12-24, 06:00 and 12:07)', async () => {
    intradayKeptSince(yesterday())
    onJob = (u, res) => void (u === SIX_A || res.writeHead(200).end('{}')) // A is still running
    const before = sixHourly()
    await until('job A to be sent', () => count(SIX_A) === 1, () => before.out)
    before.child.kill('SIGTERM')
    await before.closed
    expect(sent).toEqual([SIX_A])

    await restartScheduler()
    await restartScheduler()
    expect(count(SIX_A)).toBe(1)
    expect(count(SIX_B)).toBe(1)
  }, 60_000)

  it('does not send one from before intraday jobs were recorded, though daily ones already were', async () => {
    const out = await restartScheduler()
    expect(count(SIX_A) + count(SIX_B)).toBe(0)
    expect(out).toContain('due before sent jobs were recorded')
  }, 60_000)

  it('sends nothing on the word of a worker that does not know the intraday record', async () => {
    oldWorker = true
    await restartScheduler()
    expect(count(SIX_A) + count(SIX_B)).toBe(0)
  }, 60_000)

  it('still sends a firing on its own schedule through that worker', async () => {
    oldWorker = true
    expect(await sixHourly().closed).toBe(0)
    expect(sent).toEqual([SIX_A, SIX_B])
  }, 60_000)
})

it('the scheduler records the daily jobs it sends on their own minute', async () => {
  // Its clock runs ahead to one second before the next minute, so the test does not wait for one.
  const due = new Date(Math.floor(Date.now() / MINUTE) * MINUTE + 5 * MINUTE)
  schedule(due)
  const ahead = due.getTime() - 1_000 - Date.now()
  const clock = `data:text/javascript,const now=Date.now.bind(Date);Date.now=()=>now()+${ahead}`
  const run = start('cron-scheduler.mjs', [], ['--import', clock])
  // Each schedule is its own process, so the hourly job can arrive after both daily ones.
  await until('all three jobs', () => [DAILY_A, DAILY_B, HOURLY].every((p) => count(p) === 1), () => run.out)
  run.child.kill('SIGTERM')
  await until('its children to stop', () => run.out.includes('[fast] window ended'), () => run.out)
  const recorded = [...store.rows.keys()].filter((k) => !k.endsWith(':since')).sort()
  expect(recorded).toEqual([DAILY_A, DAILY_B].map((p) => `cron-dispatch:v1:${due.toISOString()}:${p}`))
}, 30_000)

describe('when the record cannot be read', () => {
  it('a firing on its own schedule is sent anyway', async () => {
    recordUp = false
    const run = dispatch()
    expect(await run.closed).toBe(0)
    expect(sent).toEqual([DAILY_A, DAILY_B])
  }, 30_000)

  it('and is recorded afterwards if the worker is back, so a restart does not repeat it', async () => {
    recordKeptSince(yesterday())
    recordUp = false
    onJob = (_u, res) => {
      recordUp = true
      res.writeHead(200).end('{}')
    }
    await dispatch().closed
    expect(sent).toEqual([DAILY_A, DAILY_B])
    await restartScheduler()
    expect(sent.filter((u) => u.includes('daily'))).toEqual([DAILY_A, DAILY_B])
  }, 60_000)

  it('a catch-up sends nothing and says it could not tell', async () => {
    recordUp = false
    const run = dispatch('--catchup')
    expect(await run.closed).toBe(RECORD_UNREADABLE)
    expect(sent).toEqual([])
  }, 30_000)

  it('a catch-up still reruns a job the worker deploy killed, though it cannot tell about the next one', async () => {
    onJob = (_url, res) => {
      onJob = (_again, ok) => void ok.writeHead(200).end('{}')
      deployment = 'two'
      recordUp = false
      res.writeHead(502).end('{"message":"Application failed to respond"}')
    }
    recordKeptSince(yesterday())
    const run = dispatch('--catchup', '--rerun-settle-ms', '10')
    expect(await run.closed, run.out).toBe(RECORD_UNREADABLE)
    expect(sent).toEqual([DAILY_A, DAILY_A])
  })

  it('the scheduler asks again until it can tell, then gives up aloud', async () => {
    const slots = [{ expr: 'a', slot }, { expr: 'b', slot }]
    const asked: string[] = []
    let down = 2
    const opts = {
      slots,
      sleep: async () => {},
      log: () => {},
      dispatch: async (s: { expr: string }) => {
        asked.push(s.expr)
        return down-- > 0 ? RECORD_UNREADABLE : 0
      },
    }
    expect(await catchUp(opts)).toEqual([])
    expect(asked).toEqual(['a', 'a', 'a', 'b'])

    const lines: string[] = []
    const left = await catchUp({ ...opts, dispatch: async () => RECORD_UNREADABLE, log: (l: string) => lines.push(l), maxPasses: 3 })
    expect(left).toEqual(slots)
    expect(lines.at(-1)).toContain('gave up on 2 firing(s): a | b')
  })

  it('a firing that waited until its next one was near is left to that one', async () => {
    const asked: string[] = []
    let clock = 0
    const left = await catchUp({
      slots: [{ expr: 'a', slot }, { expr: 'late', slot, until: 100 }, { expr: 'b', slot, until: 1_000 }],
      sleep: async () => {},
      log: () => {},
      now: () => clock,
      dispatch: async (s: { expr: string }) => {
        asked.push(s.expr)
        clock = 100
        return 0
      },
    })
    expect(asked).toEqual(['a', 'b'])
    expect(left).toEqual([])
  })
})

describe('which firings are looked back for', () => {
  const compiled = ['10 5 * * *', '0 7 * * *', '0 12 * * *', '0 * * * *', '10 3,9 * * *', '0 */6 * * *', '0 4 * * 3'].map(
    (expr) => ({ expr, matches: compileCron(expr) }),
  )
  const at = (iso: string) => missableSlots(compiled, new Date(iso)).map((s) => `${s.expr} @ ${s.slot.toISOString()}`)

  it('the 2026-12-11 outage: every daily job of that morning, and the last of each intraday one, oldest first', () => {
    expect(at('2026-12-11T13:19:09Z')).toEqual([
      '10 5 * * * @ 2026-12-11T05:10:00.000Z',
      '0 7 * * * @ 2026-12-11T07:00:00.000Z',
      '10 3,9 * * * @ 2026-12-11T09:10:00.000Z',
      '0 12 * * * @ 2026-12-11T12:00:00.000Z',
      '0 */6 * * * @ 2026-12-11T12:00:00.000Z',
    ])
  })

  it('includes the minute it started in, a weekly job on its day, and nothing older than 12 hours', () => {
    const daily = (iso: string) => at(iso).filter((s) => !/\*\/6|3,9/.test(s))
    expect(daily('2026-12-16T04:00:30Z')).toEqual(['0 4 * * 3 @ 2026-12-16T04:00:00.000Z'])
    expect(daily('2026-12-12T01:00:00Z')).toEqual([])
  })

  it('a six-hourly firing until 45 minutes before the next one, and never an older one', () => {
    const six = (iso: string) => at(iso).filter((s) => s.startsWith('0 */6'))
    expect(six('2026-12-24T12:08:00Z')).toEqual(['0 */6 * * * @ 2026-12-24T12:00:00.000Z'])
    expect(six('2026-12-24T17:14:59Z')).toEqual(['0 */6 * * * @ 2026-12-24T12:00:00.000Z'])
    expect(six('2026-12-24T17:15:00Z')).toEqual([])
  })

  it('every schedule in cron-schedule.json that fires at least three hours apart, and no other', () => {
    const { crons } = JSON.parse(fs.readFileSync('cron-schedule.json', 'utf8')) as { crons: { schedule: string }[] }
    const kinds = Object.fromEntries(crons.map((c) => [c.schedule, catchupKind(c.schedule)]))
    for (const [expr, kind] of Object.entries(kinds)) {
      // Measured from the schedule itself over a week, not from the rule under test.
      const matches = compileCron(expr)
      const fires: number[] = []
      for (let t = Date.UTC(2026, 11, 21); t < Date.UTC(2026, 11, 28); t += MINUTE) if (matches(new Date(t))) fires.push(t)
      const gap = Math.min(...fires.slice(1).map((t, i) => t - fires[i]))
      expect([expr, kind !== null], expr).toEqual([expr, fires.length === 1 || gap >= 3 * 60 * MINUTE])
    }
    expect(kinds).toMatchObject({ '0 */6 * * *': 'intraday', '0 */3 * * *': 'intraday', '10 3,9 * * *': 'intraday', '0 7 * * *': 'daily', '0 * * * *': null, '0 14-19 * * 2': null })
  })

  it('a step that does not divide the day is judged by its short gap at midnight', () => {
    expect(catchupKind('0 */5 * * *')).toBe('intraday') // 20:00 -> 00:00
    expect(catchupKind('0 */11 * * *')).toBeNull() // 22:00 -> 00:00
  })

  it('counts daily and weekly schedules, not ones that fire again the same day', () => {
    expect(['20 6 * * *', '0 11 * * 1'].every(isDailyOrRarer)).toBe(true)
    expect(['0 * * * *', '10 3,9 * * *', '0 */4 * * *', '0 14-19 * * 2', '15,45 * * * *'].some(isDailyOrRarer)).toBe(false)
  })

  it('a firing on its own schedule names its slot, or nothing would ever be recorded', () => {
    const when = new Date('2026-12-17T12:00:00Z')
    expect(dispatchArgs('0 12 * * *', when, { live: true })).toEqual(['--schedule', '0 12 * * *', '--slot', '2026-12-17T12:00:00.000Z'])
    expect(dispatchArgs('0 12 * * *', when, { live: false })).toContain('--dry-run')
  })
})

describe('POST /api/cron/dispatch-claim', () => {
  const ask = (body: unknown, secret = SECRET) =>
    POST(new NextRequest('http://worker/x', { method: 'POST', headers: { authorization: `Bearer ${secret}` }, body: JSON.stringify(body) }))
  const good = { path: DAILY_A, slot: slot.toISOString(), owner: 'one', catchup: false }

  it('gives a firing to one dispatcher, and repeats its answer to that same one', async () => {
    expect(await (await ask(good)).json()).toEqual({ ok: true, claimed: true, kind: 'daily' })
    expect(await (await ask(good)).json()).toEqual({ ok: true, claimed: true, kind: 'daily' })
    expect(await (await ask({ ...good, owner: 'two' })).json()).toEqual({ ok: true, claimed: false, kind: 'daily', reason: 'already-sent' })
  })

  it('refuses a wrong secret and a malformed firing', async () => {
    expect((await ask(good, 'wrong')).status).toBe(401)
    expect((await ask({ ...good, slot: 'noon' })).status).toBe(400)
    expect((await ask({ ...good, slot: '2020-01-01T00:00:00Z' })).status).toBe(400)
    expect((await ask({ ...good, path: 'https://elsewhere' })).status).toBe(400)
    expect(store.rows.size).toBe(0)
  })
})
