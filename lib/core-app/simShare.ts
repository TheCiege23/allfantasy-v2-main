import 'server-only'

/**
 * Season simulations that several pages want at the same moment, run once.
 *
 * WHY. A page reads the saved runs when it starts and saves its own only after running every league. A second
 * page opened a few seconds behind it therefore finds nothing saved and runs the same leagues again, and
 * both wait on the one thread. Season Outlook with a league and without one are such a pair: two saved
 * boards, the same leagues.
 *
 * 🛑 THE KEY MUST NAME EVERYTHING THE ANSWER DEPENDS ON. A run is pure arithmetic from its inputs, so whoever
 * asks the same question may have the same answer, whichever page or person started it. `leagueSimHash`
 * covers the league; the caller adds the run count and anything it fixes.
 *
 * A finished run is kept for `KEEP_MS`, because the page behind read the saved runs before this one was
 * there. A failed run is not kept: the next page tries again.
 */

/** Longer than a page takes to get from reading the saved runs to its last league. */
const KEEP_MS = 60_000

// One map per process, however many bundles load this file (as in `lib/sports-os/layeredCache.ts`).
const g = globalThis as typeof globalThis & { __afSimShare?: Map<string, Promise<unknown>> }
const runs: Map<string, Promise<unknown>> = (g.__afSimShare ??= new Map())

export function sharedRun<T>(key: string, start: () => Promise<T>): Promise<T> {
  const existing = runs.get(key)
  if (existing) return existing as Promise<T>
  const run = start()
  runs.set(key, run)
  const forget = () => {
    if (runs.get(key) === run) runs.delete(key)
  }
  run.then(() => void setTimeout(forget, KEEP_MS).unref?.(), forget)
  return run
}

/** Test seam. Never call from application code. */
export function __resetSimShareForTests(): void {
  runs.clear()
}
