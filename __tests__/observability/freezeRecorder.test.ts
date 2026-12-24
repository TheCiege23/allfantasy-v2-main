import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  codeAt,
  createLoopWatch,
  nameHotFunctions,
  startFreezeRecorder,
  summarizeProfile,
  type CpuProfile,
} from '@/lib/observability/freezeRecorder'

const g = globalThis as typeof globalThis & { __afFreezeRecorder?: { stop: () => void } }

afterEach(() => {
  g.__afFreezeRecorder?.stop()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

/** A clock and a thread whose busy time the test sets by hand. */
function fakeThread() {
  let at = 0
  let active = 0
  type Mark = Parameters<Parameters<typeof createLoopWatch>[0]['busySince']>[0]
  const watch = createLoopWatch({
    now: () => at,
    mark: () => ({ idle: at - active, active, utilization: 0 }) as Mark,
    busySince: (m) => (m ? Math.round(((active - m.active) / Math.max(1, at - (m.active + m.idle))) * 100) : null),
  })
  /** Runs for `ms` at a steady load. Returns how far in the watch first called it a freeze, or null. */
  const run = (ms: number, busy: number): number | null => {
    let frozenAfter: number | null = null
    for (let t = 250; t <= ms; t += 250) {
      at += 250
      active += 250 * busy
      if (watch.tick()) frozenAfter ??= t
    }
    return frozenAfter
  }
  /** One piece of work holds the thread for `ms`, so the next tick is late by that much. */
  const block = (ms: number): boolean => {
    at += 250 + ms
    active += ms
    return watch.tick()
  }
  return { watch, run, block }
}

describe('createLoopWatch', () => {
  it('reads a quiet minute as quiet', () => {
    const { watch, run } = fakeThread()
    expect(run(60_000, 0.1)).toBeNull()
    expect(watch.takeWindow()).toEqual({ busyPct: 10, longestFreezeMs: 0 })
  })

  it('calls it a freeze once most of the last ten seconds was busy, and not before', () => {
    const { run } = fakeThread()
    run(20_000, 0)
    const after = run(30_000, 1)
    expect(after).toBeGreaterThanOrEqual(8_000)
    expect(after).toBeLessThanOrEqual(10_000)
  })

  it('leaves a short burst and a merely busy thread alone', () => {
    const { run } = fakeThread()
    run(20_000, 0)
    expect(run(5_000, 1)).toBeNull()
    expect(run(20_000, 0)).toBeNull()
    expect(run(60_000, 0.7)).toBeNull()
  })

  it('catches the slowdown of 2026-12-24 15:50 UTC: 87% busy for 14.5 s, never flat out', () => {
    const { run } = fakeThread()
    run(20_000, 0.3)
    expect(run(14_500, 0.87)).not.toBeNull()
  })

  it('measures one long block, but does not call for a recording once it is over', () => {
    const { watch, run, block } = fakeThread()
    run(20_000, 0)
    expect(block(16_000)).toBe(false)
    expect(run(20_000, 0)).toBeNull()
    expect(watch.takeWindow().longestFreezeMs).toBe(16_000)
  })

  it('does catch a freeze made of several long blocks', () => {
    const { run, block } = fakeThread()
    run(20_000, 0)
    expect([1, 2, 3, 4, 5, 6].map(() => block(3_000))).toContain(true)
  })

  it('starts each minute, and each wait after a recording, afresh', () => {
    const { watch, run, block } = fakeThread()
    block(16_000)
    watch.takeWindow()
    run(60_000, 0)
    expect(watch.takeWindow()).toEqual({ busyPct: 0, longestFreezeMs: 0 })

    expect(run(12_000, 1)).not.toBeNull()
    watch.reset()
    expect(run(9_000, 1)).toBeNull()
  })
})

const frame = (functionName: string, url: string, lineNumber = 0, columnNumber = 0) => ({ functionName, url, lineNumber, columnNumber })
const CHUNK = 'file:///app/.next/server/chunks/1.js'

function profileOf(nodes: CpuProfile['nodes']): CpuProfile {
  return { nodes, startTime: 0, endTime: 10_000_000 }
}

describe('summarizeProfile', () => {
  const profile = profileOf([
    { id: 1, callFrame: frame('(root)', ''), children: [2, 3, 4] },
    { id: 2, callFrame: frame('(idle)', ''), hitCount: 900 },
    { id: 3, callFrame: frame('(garbage collector)', ''), hitCount: 25 },
    { id: 4, callFrame: frame('home', CHUNK, 0, 10), hitCount: 0, children: [5, 6] },
    { id: 5, callFrame: frame('rank', CHUNK, 0, 50), hitCount: 50, children: [7] },
    { id: 6, callFrame: frame('parse', 'file:///app/node_modules/pkg/index.js', 3, 1), hitCount: 15 },
    { id: 7, callFrame: frame('rank', CHUNK, 0, 50), hitCount: 10 },
  ])

  it('measures shares against running time, so an idle tail does not shrink them', () => {
    const { seconds, busyPct, self } = summarizeProfile(profile)
    expect({ seconds, busyPct }).toEqual({ seconds: 10, busyPct: 10 })
    expect(self.map((f) => [f.name, f.pct])).toEqual([
      ['rank', 60],
      ['(garbage collector)', 25],
      ['parse', 15],
    ])
  })

  it('ranks our functions by everything beneath them, counting recursion once', () => {
    expect(summarizeProfile(profile).app.map((f) => [f.name, f.pct])).toEqual([
      ['home', 75],
      ['rank', 60],
    ])
  })

  it('survives a call tree far deeper than the JavaScript stack', () => {
    const deep = Array.from({ length: 60_000 }, (_, i) => ({
      id: i + 1,
      callFrame: frame(`f${i}`, CHUNK, 0, i),
      hitCount: i === 59_999 ? 5 : 0,
      children: i < 59_999 ? [i + 2] : [],
    }))
    expect(summarizeProfile(profileOf(deep)).app[0].pct).toBe(100)
  })

  it('handles a recording with no samples', () => {
    expect(summarizeProfile(profileOf([]))).toEqual({ seconds: 10, busyPct: 0, self: [], app: [] })
  })
})

describe('naming a function in a minified build', () => {
  // As Next 15 writes it: one long line, names shortened, property names and strings intact.
  const built =
    '"use strict";\nexports.modules={6397:(a,b,c)=>{function e(a){return [...a].sort((a,b)=>b.points-a.points)}function f(a){return JSON.parse(a)}}};'
  const column = built.split('\n')[1].indexOf('function e(') + 'function e'.length

  it('shows the code there, with the parts that survive minifying', () => {
    expect(codeAt(built, 1, column)).toContain('function e(a){return [...a].sort((a,b)=>b.points-a.points)}')
  })

  it('keeps the position when a file cannot be read, and never opens a package', async () => {
    const read = vi.fn(async (path: string) => {
      if (path !== '/app/.next/server/chunks/1.js') throw new Error('ENOENT')
      return built
    })
    const named = await nameHotFunctions(
      [
        { pct: 60, name: 'e', url: CHUNK, line: 1, column },
        { pct: 10, name: 'x', url: 'file:///app/.next/server/gone.js', line: 1, column: 4 },
        { pct: 8, name: 'y', url: 'file:///app/node_modules/pkg/index.js', line: 0, column: 0 },
        { pct: 5, name: '(garbage collector)', url: '', line: -1, column: -1 },
      ],
      read,
    )
    expect(named).toEqual([
      { pct: 60, fn: 'e', at: `.next/server/chunks/1.js:2:${column + 1}`, code: codeAt(built, 1, column) },
      { pct: 10, fn: 'x', at: '.next/server/gone.js:2:5' },
      { pct: 8, fn: 'y', at: 'node_modules/pkg/index.js:1:1' },
      { pct: 5, fn: '(garbage collector)' },
    ])
    expect(read).toHaveBeenCalledTimes(2)
  })
})

/** One page's worth of work. Named so the recorder has something to find. */
function renderOnePage(ms: number): number {
  const end = performance.now() + ms
  let n = 0
  while (performance.now() < end) n += Math.sqrt(n + 1)
  return n
}

const linesOf = (spy: { mock: { calls: unknown[][] } }, prefix: string) =>
  spy.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith(prefix))

/**
 * Queues work back to back, the way a burst of page loads did, letting timers run in between.
 * Until something happens, not for a set time: on a loaded machine the second thread can take seconds to start.
 */
async function freezeUntil(done: () => boolean, limitMs = 60_000): Promise<void> {
  const end = performance.now() + limitMs
  while (!done() && performance.now() < end) {
    renderOnePage(60)
    await new Promise((r) => setImmediate(r))
  }
}

const FAST = { reportMs: 60_000, sustainedMs: 1_000, recordMs: 800 }

/** Starts the recorder, waits until its second thread is running (seconds, on a loaded machine), returns its settings. */
async function startAndWaitForWatcher(options?: Parameters<typeof startFreezeRecorder>[0]): Promise<{ maxHeapMb: number }> {
  const real = process.getBuiltinModule('node:worker_threads')
  let online: Promise<unknown> | undefined
  let settings: { maxHeapMb: number } | undefined
  class Watched extends real.Worker {
    constructor(...args: ConstructorParameters<typeof real.Worker>) {
      super(...args)
      online = new Promise((resolve) => this.once('online', resolve))
      settings = args[1]?.workerData
    }
  }
  const spy = vi.spyOn(process, 'getBuiltinModule').mockImplementation((() => ({ ...real, Worker: Watched })) as never)
  startFreezeRecorder(options)
  spy.mockRestore()
  expect(online).toBeDefined()
  await online
  return settings!
}

/** Collects garbage now, so that dropping a large object is visible in the heap size straight away. */
function collectGarbage(): void {
  process.getBuiltinModule('node:v8').setFlagsFromString('--expose-gc')
  process.getBuiltinModule('node:vm').runInNewContext('gc')()
}
const heapMb = () => Math.round(process.memoryUsage().heapUsed / 1024 / 1024)

/** Filled from its own function: an async test's saved frame would go on holding the array after it is dropped. */
const ballast: { strings: string[] } = { strings: [] }
function fillBallast(): void {
  ballast.strings = Array.from({ length: 3_000_000 }, (_, i) => `ballast ${i}`)
}

describe('startFreezeRecorder', () => {
  it('names the code that was running during a freeze, once per cooldown', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    startFreezeRecorder(FAST)
    await freezeUntil(() => linesOf(log, '[loop-profile]').length > 0)
    await freezeUntil(() => false, 3_000)
    expect(linesOf(log, '[loop-profile]')).toHaveLength(1)

    const report = JSON.parse(linesOf(log, '[loop-profile]')[0].slice('[loop-profile] '.length))
    expect(report.app.map((f: { fn: string }) => f.fn)).toContain('renderOnePage')
    expect(report.pauseMs).toBeGreaterThanOrEqual(0)
    expect(report.heapMb).toBeGreaterThan(0)
  }, 90_000)

  it('records one unbroken block while it is still running, when no timer on this thread can fire', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await startAndWaitForWatcher(FAST)
    renderOnePage(8_000)
    await vi.waitFor(() => expect(linesOf(log, '[loop-profile]')).toHaveLength(1), { timeout: 20_000 })
    const line = linesOf(log, '[loop-profile]')[0]
    const report = JSON.parse(line.slice('[loop-profile] '.length))
    // Not by function name: V8 may credit a function that was already compiled to its caller (see the module header).
    expect(report.busyPct, line).toBeGreaterThan(80)
    expect(report.app[0].at, line).toContain('freezeRecorder.test.ts')
  }, 90_000)

  it('will not start a recording on a large heap, and says so', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    startFreezeRecorder({ ...FAST, maxHeapMb: 1 })
    await freezeUntil(() => linesOf(log, '[loop-profile]').length > 0)
    expect(linesOf(log, '[loop-profile]')[0]).toContain('skipped: heap is')
  }, 90_000)

  it('records again soon after a skip, because nothing was recorded', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    collectGarbage()
    const limit = heapMb() + 100
    fillBallast()
    expect(heapMb()).toBeGreaterThan(limit)

    startFreezeRecorder({ ...FAST, maxHeapMb: limit, skipRetryMs: 1_000 })
    await freezeUntil(() => linesOf(log, '[loop-profile]').length > 0)
    expect(linesOf(log, '[loop-profile]')[0]).toContain('skipped: heap is')

    ballast.strings = []
    collectGarbage()
    expect(heapMb()).toBeLessThan(limit)
    const recorded = () => linesOf(log, '[loop-profile] {').length
    await freezeUntil(() => recorded() > 0, 30_000)
    expect(recorded()).toBe(1)
  }, 120_000)

  it('allows the heap sizes production reaches in a slowdown', async () => {
    // 2,030 and 2,049 MB on 2026-12-24, at 06:20 and 15:51 UTC. The ceiling is 5,120 (scripts/railway-next-start.cjs).
    const { maxHeapMb } = await startAndWaitForWatcher()
    expect(maxHeapMb).toBeGreaterThan(2_049 * 1.2)
    expect(maxHeapMb).toBeLessThan(5_120)
  }, 90_000)

  it('never records on the cron worker, which still reports how busy it is', async () => {
    vi.stubEnv('RAILWAY_SERVICE_NAME', 'allfantasy-v2-worker')
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const builtins = vi.spyOn(process, 'getBuiltinModule')
    startFreezeRecorder({ ...FAST, reportMs: 500 })
    expect(builtins).not.toHaveBeenCalled()
    await freezeUntil(() => linesOf(log, '[loop]').length > 0)
    expect(linesOf(log, '[loop] busyPct=')[0]).toMatch(/^\[loop\] busyPct=\d+ longestFreezeMs=\d+$/)
  }, 90_000)

  it('starts once however often it is called, and not at all when switched off', () => {
    const builtins = vi.spyOn(process, 'getBuiltinModule')
    vi.stubEnv('AF_FREEZE_RECORDER', '0')
    startFreezeRecorder()
    expect(g.__afFreezeRecorder).toBeUndefined()
    vi.stubEnv('AF_FREEZE_RECORDER', '')
    startFreezeRecorder()
    startFreezeRecorder()
    expect(g.__afFreezeRecorder).toBeDefined()
    expect(builtins.mock.calls).toEqual([['node:worker_threads']])
  })
})
