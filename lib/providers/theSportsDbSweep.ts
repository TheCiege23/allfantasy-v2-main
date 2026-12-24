import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * TheSportsDB player searches, paced and counted while the nightly photo job is running.
 *
 * The job used to send about 280 searches a minute. The vendor documents 100 a minute for our tier, a 429
 * above it, and a 60-second wait to recover (contracts/thesportsdb/ENDPOINTS.yaml `rate_limits`). Every
 * non-200 answer was also read as "this player has no photo", so a refusal could not be told from a miss.
 *
 * `PhotoSweep.lookup` opens the paced scope. Outside it (live page requests) `theSportsDbJson` is a plain fetch.
 */

/** Below the documented 100, because live requests and other jobs use the same key. */
export const SWEEP_SEARCHES_PER_MINUTE = 90
const SPACING_MS = Math.ceil(60_000 / SWEEP_SEARCHES_PER_MINUTE)
const RATE_LIMIT_WAIT_MS = 60_000
const REQUEST_TIMEOUT_MS = 15_000
/** This many failures in a row is an outage: stop instead of walking the bookmark past players nobody looked up. */
const OUTAGE_FAILURES = 5

export type PhotoSource = 'thesportsdb' | 'apisports'
export type SweepStop = 'out_of_time' | 'rate_limited' | 'unavailable'

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export class PhotoSweep {
  /** Set once TheSportsDB cannot be asked any more in this run. */
  stopped: SweepStop | null = null
  /** Players a source did not answer for, by source. */
  readonly unansweredBy: Record<PhotoSource, number> = { thesportsdb: 0, apisports: 0 }
  private nextAt = 0
  private failuresInARow = 0
  private unanswered = new Set<PhotoSource>()
  private answers = new Map<string, unknown>()

  constructor(private readonly deadline: number) {}

  /** Runs one player's lookup and reports which sources did not answer for him. */
  async lookup<T>(run: () => Promise<T>): Promise<{ result: T; unanswered: ReadonlySet<PhotoSource> }> {
    this.unanswered = new Set()
    this.answers.clear()
    const result = await active.run(this, run)
    // Running out of time is the job's own limit, not the source failing to answer.
    if (this.stopped !== 'out_of_time') for (const source of this.unanswered) this.unansweredBy[source]++
    return { result, unanswered: this.unanswered }
  }

  noteUnanswered(source: PhotoSource): void {
    this.unanswered.add(source)
  }

  async json(url: string, init?: RequestInit): Promise<unknown> {
    // The NFL chain asks the same question from two tiers.
    if (this.answers.has(url)) return this.answers.get(url)
    for (let attempt = 0; ; attempt++) {
      await this.waitForTurn()
      let status = 0
      try {
        const response = await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
        status = response.status
        if (response.ok) {
          const body: unknown = await response.json()
          this.failuresInARow = 0
          this.answers.set(url, body)
          return body
        }
      } catch {
        /* no usable answer: counted below. The URL carries the API key, so nothing here is logged. */
      }
      if (status === 429) {
        if (attempt === 0 && Date.now() + RATE_LIMIT_WAIT_MS < this.deadline) {
          this.nextAt = Date.now() + RATE_LIMIT_WAIT_MS
          continue
        }
        this.stopped = 'rate_limited'
      } else if (++this.failuresInARow >= OUTAGE_FAILURES) {
        this.stopped = 'unavailable'
      }
      this.noteUnanswered('thesportsdb')
      return null
    }
  }

  private async waitForTurn(): Promise<void> {
    const waitMs = this.nextAt - Date.now()
    if (!this.stopped && Date.now() + Math.max(0, waitMs) > this.deadline) this.stopped = 'out_of_time'
    if (this.stopped) {
      this.noteUnanswered('thesportsdb')
      throw new Error(`TheSportsDB search skipped: ${this.stopped}`)
    }
    if (waitMs > 0) await sleep(waitMs)
    this.nextAt = Date.now() + SPACING_MS
  }
}

const active = new AsyncLocalStorage<PhotoSweep>()

/** Marks a source as not having answered for the player being looked up. No-op outside a sweep. */
export function noteUnansweredPhotoSource(source: PhotoSource): void {
  active.getStore()?.noteUnanswered(source)
}

/** GET a TheSportsDB URL as JSON; null on any non-2xx. Paced and counted inside a sweep. */
export async function theSportsDbJson(url: string, init?: RequestInit): Promise<unknown> {
  const sweep = active.getStore()
  if (sweep) return sweep.json(url, init)
  const response = await fetch(url, init)
  return response.ok ? response.json() : null
}
