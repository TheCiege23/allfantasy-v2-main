import { createServer, type Server } from 'node:http'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const RAILWAY = 'healthcheck.railway.app'
const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((r) => { resolve = r })
  return { promise, resolve }
}

vi.mock('@/lib/historical-values', () => ({ getDataInfo: vi.fn(() => ({ loaded: true })) }))

let logs: string[]
beforeEach(() => {
  logs = []
  vi.spyOn(console, 'log').mockImplementation((line: string) => { logs.push(line) })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('who starts a rehearsal', () => {
  it.each([
    ['Railway asking about the website', RAILWAY, { RAILWAY_SERVICE_NAME: 'allfantasy-v2-main' }, true],
    ['the same with a port and capitals', 'HealthCheck.Railway.App:8080', {}, true],
    ['anyone else asking for health', 'www.allfantasy.ai', {}, false],
    ['a lookalike host', 'healthcheck.railway.app.evil.example', {}, false],
    ['no host at all', null, {}, false],
    ['the cron service', RAILWAY, { RAILWAY_SERVICE_NAME: 'allfantasy-v2-worker' }, false],
    ['the off switch', RAILWAY, { AF_STARTUP_REHEARSAL: '0' }, false],
  ])('%s', async (_what, host, env, expected) => {
    const { rehearsalApplies } = await import('@/lib/http/startupRehearsal')
    expect(rehearsalApplies(host, env)).toBe(expected)
  })
})

describe('the gate', () => {
  it('is not ready until every step has finished, then stays ready without repeating them', async () => {
    const { createRehearsalGate } = await import('@/lib/http/startupRehearsal')
    const step = deferred()
    const run = vi.fn(() => step.promise.then(() => 200))
    const gate = createRehearsalGate({ steps: [{ name: '/a', run }], holdMs: 20 })
    expect(await gate.ready()).toBe(false)
    expect(await gate.ready()).toBe(false)
    step.resolve()
    expect(await gate.ready()).toBe(true)
    expect(await gate.ready()).toBe(true)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('answers as soon as the rehearsal ends, not after the full hold', async () => {
    const { createRehearsalGate } = await import('@/lib/http/startupRehearsal')
    const gate = createRehearsalGate({ steps: [{ name: '/a', run: async () => 200 }], holdMs: 60_000 })
    expect(await gate.ready()).toBe(true)
  })

  it('runs one step at a time and carries on past a failure, saying so in the log', async () => {
    const { createRehearsalGate } = await import('@/lib/http/startupRehearsal')
    let running = 0
    let most = 0
    const step = (name: string, fail = false) => ({
      name,
      run: async () => {
        most = Math.max(most, ++running)
        await new Promise((r) => setTimeout(r, 3))
        running--
        if (fail) throw new Error('boom')
        return 200
      },
    })
    const gate = createRehearsalGate({ steps: [step('/a'), step('/b', true), step('/c')], holdMs: 5_000 })
    expect(await gate.ready()).toBe(true)
    expect(most).toBe(1)
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatch(/^\[startup-rehearsal\] ready after \d+ms: \/a 200 \d+ms, \/b failed \(boom\) \d+ms, \/c 200 \d+ms$/)
  })

  it('reports healthy once the time limit passes, and starts no further step', async () => {
    const { createRehearsalGate } = await import('@/lib/http/startupRehearsal')
    let clock = 0
    const stuck = deferred()
    const later = vi.fn(async () => 200)
    const gate = createRehearsalGate({
      steps: [{ name: '/stuck', run: () => stuck.promise.then(() => 200) }, { name: '/later', run: later }],
      holdMs: 5,
      maxMs: 1_000,
      now: () => clock,
    })
    expect(await gate.ready()).toBe(false)
    clock = 1_000
    expect(await gate.ready()).toBe(true)
    stuck.resolve()
    await new Promise((r) => setTimeout(r, 10))
    expect(later).not.toHaveBeenCalled()
    expect(logs[0]).toContain('gave up with 1 step(s) left')
  })
})

describe('what it asks for', () => {
  let server: Server
  let seen: Array<{ method?: string; url?: string; headers: Record<string, unknown> }>
  let finished: number
  beforeEach(async () => {
    seen = []
    finished = 0
    server = createServer((req, res) => {
      seen.push({ method: req.method, url: req.url, headers: req.headers })
      res.statusCode = req.url === '/core' ? 200 : 401
      res.write('first part')
      setTimeout(() => { finished++; res.end('last part') }, 2)
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    vi.stubEnv('PORT', String((server.address() as { port: number }).port))
  })
  afterEach(() => new Promise((r) => server.close(r)))

  it('visits the home page first, signed out, with GET, and proves it is this server calling itself', async () => {
    vi.stubEnv('CF_ORIGIN_AUTH_SECRET', 'origin-secret')
    vi.stubEnv('NEXTAUTH_SECRET', 'test-secret-for-the-hop-header')
    const { readyForTraffic, REHEARSAL_PATHS } = await import('@/lib/http/startupRehearsal')
    const { verifyInternalHop } = await import('@/lib/http/internalHop')
    const { getPublicSiteHostname } = await import('@/lib/site-public-origin')
    expect(await readyForTraffic(RAILWAY)).toBe(true)
    expect(seen.map((r) => r.url)).toEqual([...REHEARSAL_PATHS])
    expect(seen[0]!.url).toBe('/core')
    expect(finished).toBe(REHEARSAL_PATHS.length)
    for (const r of seen) {
      expect(r.method).toBe('GET')
      expect(r.headers.cookie).toBeUndefined()
      expect(r.headers.authorization).toBeUndefined()
      expect(r.headers['x-af-origin-auth']).toBe('origin-secret')
      expect(r.headers.host).toBe(getPublicSiteHostname())
      expect(await verifyInternalHop({ get: (n) => (r.headers[n] as string) ?? null }, 'GET', r.url!)).toBe(true)
    }
    expect((await import('@/lib/historical-values')).getDataInfo).toHaveBeenCalledTimes(1)
    expect(logs.join()).not.toContain('origin-secret')
  })

  it('asks for nothing when anyone else checks health', async () => {
    const { readyForTraffic } = await import('@/lib/http/startupRehearsal')
    expect(await readyForTraffic('www.allfantasy.ai')).toBe(true)
    expect(seen).toEqual([])
  })

  it('names only routes that exist', async () => {
    const { REHEARSAL_PATHS } = await import('@/lib/http/startupRehearsal')
    const files = REHEARSAL_PATHS.filter((p) => p.startsWith('/api/') && p !== '/api/auth/session')
    expect(files.length).toBeGreaterThan(5)
    expect(files.filter((p) => !existsSync(join(process.cwd(), 'app', p, 'route.ts')))).toEqual([])
  })
})

describe('/api/health', () => {
  it('tells Railway "not yet" with a 503, and everyone else the truth at once', async () => {
    vi.doMock('@/lib/http/startupRehearsal', () => ({ readyForTraffic: async (host: string | null) => host !== RAILWAY }))
    const { GET } = await import('@/app/api/health/route')
    const ask = (host: string) => GET(new Request('http://x/api/health', { headers: { host } }))
    const early = await ask(RAILWAY)
    expect(early.status).toBe(503)
    expect(await early.json()).toEqual({ ok: false, status: 'starting' })
    const other = await ask('www.allfantasy.ai')
    expect(other.status).toBe(200)
    expect((await other.json()).ok).toBe(true)
    vi.doUnmock('@/lib/http/startupRehearsal')
  })
})
