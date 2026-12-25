import { after } from 'next/server'

/**
 * Run `job` once the response being built now has been sent, or straight away when there is none (a script, a worker, a
 * test). Never throws, and never waited for.
 *
 * ⚠ WHY (production, 2026-12-25). A page that is served saved data and rebuilds it "in the background" was rebuilding on
 * the one thread still rendering that page: 65 league boards and a trades card's grades, beside the cards the reader was
 * waiting for. Un-awaited is not the same as afterwards.
 */
export function afterResponse(job: () => unknown): void {
  const run = async () => {
    try {
      await job()
    } catch {
      // Nobody is waiting for it: what it would have refreshed stays as it was.
    }
  }
  try {
    after(run)
  } catch {
    void run() // Outside a request there is no response to wait for.
  }
}
