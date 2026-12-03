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

// 🛑 NO `node:*` IMPORTS IN THIS FILE. instrumentation.ts is bundled by webpack, which cannot resolve the
// `node:` scheme there ("UnhandledSchemeError: Reading from \"node:v8\""), and the dev server then never
// becomes ready — every Playwright job timed out on that. `process.memoryUsage()` needs no import.
export async function startMemoryLog(intervalMs: number = DEFAULT_INTERVAL_MS): Promise<void> {
  if (g.__afMemoryLogTimer) return
  const startedAt = Date.now()

  const log = () => {
    const m = process.memoryUsage()
    console.log(
      `[mem] uptimeMin=${Math.round((Date.now() - startedAt) / 60000)}` +
        ` rssMb=${mb(m.rss)} heapUsedMb=${mb(m.heapUsed)} heapTotalMb=${mb(m.heapTotal)}` +
        ` externalMb=${mb(m.external)} arrayBuffersMb=${mb(m.arrayBuffers)}`,
    )
  }

  log()
  g.__afMemoryLogTimer = setInterval(log, intervalMs)
  // Never keep the process alive just to log.
  g.__afMemoryLogTimer.unref?.()
}
