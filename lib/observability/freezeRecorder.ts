/**
 * Freeze recorder: how busy the server's one JavaScript thread is, and what it was running when it froze.
 *
 * WHY THIS EXISTS. On 2026-12-24 at 06:16 UTC every request to the web service stalled for about a minute:
 * the thread was 91-100% busy and everything else, static files included, queued behind it. The logs could
 * say THAT it was busy (`loopBusy.ts`) but not WHICH code was running, so there was nothing to fix. A
 * 20 ms route passed 2 s on 24 of the 30 days before that.
 *
 * Two lines in the deploy logs:
 *
 *   [loop] busyPct=12 longestFreezeMs=120        once a minute
 *   [loop-profile] {"seconds":10,"busyPct":97,"pauseMs":510,"heapMb":520,"self":[…],"app":[…]}
 *                                                when 80% of the last 10 s was busy, at most once in 10 minutes
 *
 *   app      our own functions by time spent in them AND in what they called. Start here.
 *   self     where the thread itself was, garbage collection included.
 *   pauseMs  how long starting the recording held the thread. See the limits below.
 *
 * Function names are mangled in the production server build and no source maps ship, so each of our own
 * functions carries the start of its code. Property names and strings are intact there: search the repo
 * for one of those.
 *
 * A SECOND THREAD DOES THE RECORDING, because a frozen thread cannot run the timer that would notice. When a
 * burst of requests arrives together, Node can run all of them without returning to its timers: in a test
 * with 45 at once the freeze was a single 21 s block, and a recorder on the same thread logged nothing.
 *
 * 🛑 STARTING THE PROFILER IS ITSELF A PAUSE, WHICH IS WHY IT IS RATIONED. V8 walks the whole heap to switch
 * it on: 0.6 s at a 500 MB heap, then about 1 s per GB up to 3.9 s at 4 GB, with no measurable extra memory
 * (GitHub Linux runner, Node 24, 2026-12-24). So: only for a freeze that is still going, once per
 * COOLDOWN_MS, never above MAX_HEAP_MB.
 *
 * 🛑 DO NOT "FIX" THAT BY LEAVING THE PROFILER ON. While it runs on Linux the event-loop meter is wrong: it
 * read 80% busy in a process using 0.2% of a CPU, and `loopBusy.ts` gives that same meter to the home-page
 * timing logs. So `busyPct` runs high in a minute that holds a recording.
 *
 * WHY THESE LIMITS. Both come from the web service's own logs, for the 24 hours to 2026-12-24 19:40 UTC.
 *   MAX_HEAP_MB          the two highest heap readings were both taken in a slowdown: 2,030 MB (06:20) and
 *                        2,049 MB (15:51). A limit near them would skip the freezes that matter.
 *   SUSTAINED_BUSY_PCT   a busy thread held a home page for 10 s or more in 15 separate spells, and five of
 *                        them averaged only 82-88% busy, 15:51 included. At 90% some would be missed.
 *
 * ⚠ A freeze shorter than 10 s is measured (`longestFreezeMs`) but not explained, and a longer one is
 * explained by what ran after its first 10 s.
 *
 * ⚠ Trust the large shares. V8 cannot always name code that was compiled before the recording began: it
 * credits that time to the caller (2 of 34 recordings of a real Next build), and in `self` a few percent
 * can land on an unrelated function.
 *
 * ⚠ It logs code positions and code only, never arguments, results or request data.
 *
 * `AF_FREEZE_RECORDER=0` turns it off. The cron worker service never records; it is busy by design.
 */

import { loopBusyPctSince, markLoop } from './loopBusy'

const TICK_MS = 250
const REPORT_MS = 60_000
const SUSTAINED_MS = 10_000
const SUSTAINED_BUSY_PCT = 80
const RECORD_MS = 10_000
const COOLDOWN_MS = 10 * 60_000
const SKIP_RETRY_MS = 60_000
const MAX_HEAP_MB = 3_000
const SAMPLE_INTERVAL_US = 10_000
const TOP_SELF = 8
const TOP_APP = 15

type LoopMark = ReturnType<typeof markLoop>

// ── Watching the thread ─────────────────────────────────────────────────────────────────────────────

/**
 * Turns timer ticks into readings. A tick that arrives late is a freeze: nothing else could run in that
 * gap either. The clock and the meter are passed in so the arithmetic can be tested.
 */
export function createLoopWatch(deps: {
  now: () => number
  mark: () => LoopMark
  busySince: (mark: LoopMark) => number | null
  sustainedMs?: number
}) {
  const sustainedMs = deps.sustainedMs ?? SUSTAINED_MS
  let lastTick = deps.now()
  let windowMark = deps.mark()
  let longestFreezeMs = 0
  let wasSustained = false
  /** Oldest first. `[0]` is the newest mark that is at least sustainedMs old, once one exists. */
  let marks = [{ at: lastTick, mark: windowMark }]

  return {
    /** True while the thread has been busy for sustainedMs AND still is. */
    tick(): boolean {
      const at = deps.now()
      longestFreezeMs = Math.max(longestFreezeMs, at - lastTick - TICK_MS)
      lastTick = at

      const sinceLastTick = deps.busySince(marks[marks.length - 1].mark) ?? 0
      while (marks.length > 1 && at - marks[1].at >= sustainedMs) marks.shift()
      const sustained = at - marks[0].at >= sustainedMs && (deps.busySince(marks[0].mark) ?? 0) >= SUSTAINED_BUSY_PCT
      marks.push({ at, mark: deps.mark() })

      // The first tick after one long block looks sustained too, but that freeze is already over: recording
      // now would add a pause and find nothing. The tick after it tells the two apart.
      const stillFrozen = sustained && wasSustained && sinceLastTick >= SUSTAINED_BUSY_PCT / 2
      wasSustained = sustained
      return stillFrozen
    },
    /** Forgets the past, for after a recording, which the meter cannot be trusted across. */
    reset(): void {
      lastTick = deps.now()
      marks = [{ at: lastTick, mark: deps.mark() }]
      wasSustained = false
    },
    /** The reading since the last call, and starts the next one. */
    takeWindow(): { busyPct: number | null; longestFreezeMs: number } {
      const out = { busyPct: deps.busySince(windowMark), longestFreezeMs: Math.round(longestFreezeMs) }
      windowMark = deps.mark()
      longestFreezeMs = 0
      return out
    },
  }
}

// ── Reading a profile ───────────────────────────────────────────────────────────────────────────────

/** The parts of V8's CPU profile this reads. Lines and columns are 0-based, times are microseconds. */
export type CpuProfile = {
  nodes: Array<{
    id: number
    callFrame: { functionName: string; url: string; lineNumber: number; columnNumber: number }
    hitCount?: number
    children?: number[]
  }>
  startTime: number
  endTime: number
}

export type HotFunction = { pct: number; name: string; url: string; line: number; column: number }

/** Our own built code, as opposed to Node, V8 or a package. */
function isAppCode(url: string): boolean {
  return url !== '' && !url.startsWith('node:') && !/[\\/]node_modules[\\/]/.test(url)
}

/** Shares are of the time the thread was running something, so an idle tail does not shrink them. */
export function summarizeProfile(profile: CpuProfile): { seconds: number; busyPct: number; self: HotFunction[]; app: HotFunction[] } {
  type Node = CpuProfile['nodes'][number]
  const byId = new Map(profile.nodes.map((n) => [n.id, n]))
  const keyOf = (n: Node) => `${n.callFrame.functionName}|${n.callFrame.url}|${n.callFrame.lineNumber}|${n.callFrame.columnNumber}`
  const isIdle = (n: Node) => n.callFrame.functionName === '(idle)'
  const hitsOf = (n: Node) => (isIdle(n) ? 0 : n.hitCount ?? 0)

  const self = new Map<string, number>()
  const inclusive = new Map<string, number>()
  const frameOf = new Map<string, Node['callFrame']>()
  const add = (m: Map<string, number>, key: string, hits: number) => m.set(key, (m.get(key) ?? 0) + hits)

  let running = 0
  let idle = 0
  for (const n of profile.nodes) {
    running += hitsOf(n)
    if (isIdle(n)) idle += n.hitCount ?? 0
    frameOf.set(keyOf(n), n.callFrame)
    if (hitsOf(n) > 0) add(self, keyOf(n), hitsOf(n))
  }

  // Walked with an explicit stack: a page render's call tree is deeper than is safe to recurse into.
  // A function already open further up is not counted again, or recursion would push it past 100%.
  const open = new Map<string, number>()
  const subtree = new Map<number, number>()
  const stack = profile.nodes.length > 0 ? [{ id: profile.nodes[0].id, leaving: false }] : []
  while (stack.length > 0) {
    const { id, leaving } = stack.pop()!
    const node = byId.get(id)
    if (!node) continue
    const key = keyOf(node)
    if (!leaving) {
      open.set(key, (open.get(key) ?? 0) + 1)
      stack.push({ id, leaving: true })
      for (const child of node.children ?? []) stack.push({ id: child, leaving: false })
      continue
    }
    const total = hitsOf(node) + (node.children ?? []).reduce((sum, child) => sum + (subtree.get(child) ?? 0), 0)
    subtree.set(id, total)
    const depth = (open.get(key) ?? 1) - 1
    open.set(key, depth)
    if (depth === 0 && total > 0 && isAppCode(node.callFrame.url)) add(inclusive, key, total)
  }

  const rank = (m: Map<string, number>, top: number): HotFunction[] =>
    [...m.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, top)
      .map(([key, hits]) => {
        const f = frameOf.get(key)!
        return {
          pct: Math.round((hits / running) * 1000) / 10,
          name: f.functionName || '(anonymous)',
          url: f.url,
          line: f.lineNumber,
          column: f.columnNumber,
        }
      })

  return {
    seconds: Math.round((profile.endTime - profile.startTime) / 1e6),
    busyPct: running + idle > 0 ? Math.round((running / (running + idle)) * 100) : 0,
    self: rank(self, TOP_SELF),
    app: rank(inclusive, TOP_APP),
  }
}

/** The code at a position, starting just before it so the function's own name is included. */
export function codeAt(source: string, line: number, column: number): string {
  let lineStart = 0
  for (let i = 0; i < line; i++) {
    const next = source.indexOf('\n', lineStart)
    if (next < 0) break
    lineStart = next + 1
  }
  const at = lineStart + column
  return source.slice(Math.max(lineStart, at - 20), at + 180).replace(/\s+/g, ' ').trim()
}

function toPath(url: string): string {
  if (!url.startsWith('file://')) return url
  const path = decodeURIComponent(url.slice('file://'.length))
  return /^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path
}

type LoggedFunction = { pct: number; fn: string; at?: string; code?: string }

/** Adds the readable parts. A file that cannot be read leaves its entries as positions alone. */
export async function nameHotFunctions(functions: HotFunction[], readSource: (path: string) => Promise<string>): Promise<LoggedFunction[]> {
  return Promise.all(
    functions.map(async (f) => {
      const entry: LoggedFunction = { pct: f.pct, fn: f.name }
      if (!f.url) return entry
      const path = toPath(f.url)
      entry.at = `${path.replace(/^.*?[\\/](?=\.next|node_modules[\\/])/, '')}:${f.line + 1}:${f.column + 1}`
      const source = isAppCode(f.url) ? await readSource(path).catch(() => null) : null
      if (source) entry.code = codeAt(source, f.line, f.column)
      return entry
    }),
  )
}

// ── Recording ───────────────────────────────────────────────────────────────────────────────────────

type WatcherMessage = { heapMb: number; pauseMs: number; profile: CpuProfile } | { heapMb: number; profile?: undefined } | { error: string }

/**
 * The second thread. Source text rather than a file, so that nothing depends on webpack emitting a worker
 * from instrumentation.ts. It counts how long the main thread's tick counter has stood still, and records
 * the main thread through the inspector, which interrupts running code instead of waiting for it.
 */
const WATCHER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads')
const { Session } = require('node:inspector')
const { beats, tickMs, sustainedMs, recordMs, cooldownMs, skipRetryMs, maxHeapMb, sampleIntervalUs } = workerData

let lastBeat = -1
let silentMs = 0
let nextAllowedAt = 0

setInterval(() => {
  const beat = Atomics.load(beats, 0)
  silentMs = beat === lastBeat ? silentMs + tickMs : 0
  lastBeat = beat
  if (silentMs >= sustainedMs) record()
}, tickMs)
parentPort.on('message', record)

async function record() {
  if (performance.now() < nextAllowedAt) return
  nextAllowedAt = performance.now() + cooldownMs
  const session = new Session()
  const post = (method, params) =>
    new Promise((resolve, reject) => {
      session.post(method, params, (err, result) => (err ? reject(new Error(err.message)) : resolve(result)))
    })
  try {
    session.connectToMainThread()
    const heapMb = Math.round((await post('Runtime.getHeapUsage')).usedSize / 1024 / 1024)
    if (heapMb > maxHeapMb) {
      // Nothing was recorded, so only wait long enough not to fill the log with skips.
      nextAllowedAt = performance.now() + skipRetryMs
      parentPort.postMessage({ heapMb })
      return
    }
    await post('Profiler.enable')
    await post('Profiler.setSamplingInterval', { interval: sampleIntervalUs })
    const before = performance.now()
    await post('Profiler.start')
    const pauseMs = Math.round(performance.now() - before)
    await new Promise((resolve) => setTimeout(resolve, recordMs))
    const { profile } = await post('Profiler.stop')
    parentPort.postMessage({ heapMb, pauseMs, profile })
  } catch (err) {
    parentPort.postMessage({ error: String(err && err.message) })
  } finally {
    // Disconnecting is what switches the profiler off, so it happens on failure too.
    session.disconnect()
  }
}
`

async function logRecording({ heapMb, pauseMs, profile }: { heapMb: number; pauseMs: number; profile: CpuProfile }): Promise<void> {
  const { self, app, ...totals } = summarizeProfile(profile)
  const { readFile } = process.getBuiltinModule('node:fs').promises
  // The same built file usually holds several of the functions, and can be several MB.
  const files = new Map<string, Promise<string>>()
  const read = (path: string) => {
    const file = files.get(path) ?? readFile(path, 'utf8')
    files.set(path, file)
    return file
  }
  const named = { app: await nameHotFunctions(app, read), self: await nameHotFunctions(self, read) }
  console.log(`[loop-profile] ${JSON.stringify({ ...totals, pauseMs, heapMb, ...named })}`)
}

const g = globalThis as typeof globalThis & { __afFreezeRecorder?: { stop: () => void } }

/** The timings are options only so a test does not have to freeze for real lengths of time. */
export function startFreezeRecorder(
  options: { reportMs?: number; sustainedMs?: number; recordMs?: number; skipRetryMs?: number; maxHeapMb?: number } = {},
): void {
  if (process.env.AF_FREEZE_RECORDER === '0' || g.__afFreezeRecorder) return
  const { reportMs = REPORT_MS, sustainedMs = SUSTAINED_MS, recordMs = RECORD_MS, skipRetryMs = SKIP_RETRY_MS, maxHeapMb = MAX_HEAP_MB } = options

  const now = () => performance.now()
  const failed = (err: unknown) => console.error('[loop-profile] failed:', err instanceof Error ? err.message : err)
  const watch = createLoopWatch({ now, mark: markLoop, busySince: loopBusyPctSince, sustainedMs })
  const beats = new Int32Array(new SharedArrayBuffer(4))

  const startWatcher = () => {
    // Not imported: instrumentation.ts is bundled by webpack, which cannot resolve `node:` there (memoryLog.ts).
    const { Worker } = process.getBuiltinModule('node:worker_threads')
    const workerData = { beats, tickMs: TICK_MS, sustainedMs, recordMs, cooldownMs: COOLDOWN_MS, skipRetryMs, maxHeapMb, sampleIntervalUs: SAMPLE_INTERVAL_US }
    // An empty env: the thread needs none of the server's secrets, nor what NODE_OPTIONS would preload.
    const worker = new Worker(WATCHER_SOURCE, { eval: true, env: {}, execArgv: [], workerData })
    worker.unref()
    // Without a listener, an error in the thread would take the server down.
    worker.on('error', failed)
    worker.on('message', (m: WatcherMessage) => {
      watch.reset()
      if ('error' in m) failed(m.error)
      else if (m.profile) logRecording(m).catch(failed)
      else console.log(`[loop-profile] skipped: heap is ${m.heapMb} MB, and starting a recording above ${maxHeapMb} MB would hold the thread for seconds`)
    })
    return worker
  }
  let watcher: ReturnType<typeof startWatcher> | null = null
  if (!/worker/i.test(process.env.RAILWAY_SERVICE_NAME ?? '')) {
    try {
      watcher = startWatcher()
    } catch (err) {
      failed(err)
    }
  }

  let windowStart = now()
  const timer = setInterval(() => {
    Atomics.add(beats, 0, 1)
    // The watcher sees an unbroken block for itself. This is for a freeze that does let timers run.
    if (watch.tick()) watcher?.postMessage('record')

    if (now() - windowStart < reportMs) return
    windowStart = now()
    const w = watch.takeWindow()
    console.log(`[loop] busyPct=${w.busyPct} longestFreezeMs=${w.longestFreezeMs}`)
  }, TICK_MS)
  // Never keep the process alive just to watch it.
  timer.unref?.()

  g.__afFreezeRecorder = {
    stop: () => {
      clearInterval(timer)
      void watcher?.terminate()
      delete g.__afFreezeRecorder
    },
  }
}
