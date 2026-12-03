/**
 * Periodic process memory breakdown, one log line every few minutes.
 *
 * WHY THIS EXISTS. In Dec 2026 both Railway services (web + cron worker) grew
 * from ~4-5 GB per replica after a restart to 13-25 GB, and that memory was
 * nearly the whole hosting bill. Railway only shows container RSS, which cannot
 * tell the two very different causes apart:
 *
 *   - heapUsed climbing        → a JavaScript leak (something holds references)
 *   - rss climbing, heap flat  → native / allocator growth (Buffers, sharp image
 *                                optimisation, glibc malloc arenas) — fixed with
 *                                config, not code
 *
 * This line is the instrument that separates them. Grep the deploy logs for
 * `[mem]` and compare the first line after a restart with one hours later.
 *
 * Node-only; called from instrumentation.ts after the nodejs-runtime gate.
 */

const DEFAULT_INTERVAL_MS = 5 * 60 * 1000

const g = globalThis as typeof globalThis & { __afMemoryLogTimer?: ReturnType<typeof setInterval> }

const mb = (bytes: number): number => Math.round(bytes / 1024 / 1024)

export async function startMemoryLog(intervalMs: number = DEFAULT_INTERVAL_MS): Promise<void> {
  if (g.__afMemoryLogTimer) return
  const v8 = await import('node:v8')
  const startedAt = Date.now()

  const log = () => {
    const m = process.memoryUsage()
    const heap = v8.getHeapStatistics()
    console.log(
      `[mem] uptimeMin=${Math.round((Date.now() - startedAt) / 60000)}` +
        ` rssMb=${mb(m.rss)} heapUsedMb=${mb(m.heapUsed)} heapTotalMb=${mb(m.heapTotal)}` +
        ` externalMb=${mb(m.external)} arrayBuffersMb=${mb(m.arrayBuffers)}` +
        ` heapLimitMb=${mb(heap.heap_size_limit)}`,
    )
  }

  log()
  g.__afMemoryLogTimer = setInterval(log, intervalMs)
  // Never keep the process alive just to log.
  g.__afMemoryLogTimer.unref?.()
}
