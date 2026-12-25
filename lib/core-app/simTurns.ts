import 'server-only'

import type { SimSteps } from './outlookSim'

/**
 * Season simulations, run in short turns so the server keeps answering everyone else.
 *
 * WHY. The web server has one JavaScript thread for every visitor, and a simulation is pure arithmetic:
 * nothing else runs until it stops. On 2026-12-25 at 16:40 UTC one Season Outlook page held that thread
 * for 4.3 s in one go, and a request that normally takes 20 ms took 1.9 s. Measured with made-up leagues
 * of the same size, the page's simulations are about 6 s of work with no gap in it.
 *
 * HOW. Work runs for `TURN_MS`, then the thread goes back to the event loop, which serves whatever has
 * arrived before the next turn. The total work is the same, so the page itself is not faster for it.
 *
 * 🛑 ONE TURN PER PASS OF THE EVENT LOOP, HOWEVER MANY PAGES ARE SIMULATING. Node runs every waiting
 * `setImmediate` callback before it looks for new requests, so if each page scheduled its own turns, ten
 * pages would hold the thread for ten turns at a time. One shared queue, taken in rotation, holds it for
 * one.
 *
 * Not for the browser: `finishSteps` in `outlookSim.ts` runs the same work straight through there.
 */

/** How long one turn may hold the thread. A stopping point comes about every millisecond. */
const TURN_MS = 10

type Job = { turn: () => boolean }

const queue: Job[] = []
let scheduled = false

function pass(): void {
  scheduled = false
  const job = queue.shift()
  if (!job) return
  if (!job.turn()) queue.push(job)
  schedule()
}

function schedule(): void {
  if (scheduled || queue.length === 0) return
  scheduled = true
  setImmediate(pass)
}

/** Run pausable work to its end in turns. Rejects with whatever the work throws. */
export function inTurns<T>(steps: SimSteps<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    queue.push({
      turn: () => {
        try {
          const until = performance.now() + TURN_MS
          do {
            const next = steps.next()
            if (next.done) {
              resolve(next.value)
              return true
            }
          } while (performance.now() < until)
          return false
        } catch (error) {
          reject(error)
          return true
        }
      },
    })
    schedule()
  })
}
