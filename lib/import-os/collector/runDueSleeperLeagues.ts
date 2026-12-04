/**
 * Fantasy OS — portfolio driver: refresh every DUE connected league, across providers.
 *
 * Enumerates canonical imported leagues and syncs each due connection with bounded concurrency and
 * per-league isolation — one league's failure NEVER blocks another (each is caught independently),
 * and the per-league distributed lock guarantees overlapping cron executions never process the same
 * league twice. Rate-safe: bounded concurrency + one memoized provider burst per league.
 *
 * ⚠ ENUMERATION IS PER PROVIDER, NOT ONE POOLED QUERY, AND THAT IS A FAIRNESS FIX RATHER THAN
 * A STYLE CHOICE. A single `take: limit` across all providers ordered by season would be filled
 * almost entirely by whichever provider has the most leagues — today Sleeper by a wide margin —
 * so ESPN and Fantrax would be starved out of every bounded tick and never refresh at all. That
 * is the same starvation `runBudget` documents, arriving through the ORDER BY instead of a
 * budget. A per-provider slice guarantees each platform a share of every heartbeat.
 */
import type { ImportProvider } from '@/lib/league-import/types'
import type { NormalizedImportResult } from '@/lib/league-import/types'
import { enumerateConnectedLeagues } from './enumerate'
import {
  syncConnectedLeague,
  type SyncConnectedResult,
} from './syncConnectedSleeperLeague'
import { SYNCABLE_PROVIDERS, type LeagueSyncConnection } from './types'
import type { SyncScope } from '@/lib/import-os/runner'

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let cursor = 0
  const workers = new Array(Math.max(1, Math.min(limit, items.length))).fill(0).map(async () => {
    while (true) {
      const i = cursor++
      if (i >= items.length) break
      results[i] = await fn(items[i], i)
    }
  })
  await Promise.all(workers)
  return results
}

export interface RunDueResult {
  enumerated: number
  executed: number
  completed: number
  partial: number
  failed: number
  locked: number
  notDue: number
  /**
   * Due, but deliberately not attempted — today only "nobody has stored credentials for this
   * provider".
   *
   * ⚠ IT NEEDED ITS OWN BUCKET. Without one, a credential skip fell through the `notDue` test
   * (its reason does not say "not due") into the final `else`, and was counted as EXECUTED and
   * COMPLETED — so the heartbeat would report a full refresh of leagues it had not touched.
   * That is the "check that reports success over work it did not do" shape this repo keeps
   * paying for, and generalising the collector is exactly what would have introduced it.
   */
  skipped: number
  errored: number
  /**
   * Selected, but never started, because `startDeadlineAt` had passed. Its own bucket for the
   * same reason as `skipped`: counted as "not due" it would read as a league that was fresh, and
   * counted as executed it would read as a refresh that happened.
   */
  deferred: number
  /** Per-provider enumeration counts, so a starved or empty provider is visible at a glance. */
  byProvider: Record<string, number>
  results: Array<SyncConnectedResult & { error?: string; deferred?: boolean }>
}

export interface RunDueInput {
  now?: Date
  /**
   * Max connections to enumerate PER PROVIDER this tick (bounded provider load).
   *
   * ⚠ PER PROVIDER, NOT IN TOTAL — see the fairness note in this file's header. With six
   * providers and a limit of 25, a tick considers at most 150 leagues, and no provider can be
   * crowded out by another's volume.
   *
   * A function receives one provider's league count and returns that provider's cap, so the
   * slice can grow with the portfolio (`fullLaneSliceSize`).
   */
  limit?: number | ((eligible: number) => number)
  /** Bounded parallelism across leagues. Default 4. */
  concurrency?: number
  reconcileRemovals?: boolean
  /** Injectable normalized loader (controlled fixtures in tests). Default = the live provider read. */
  fetchNormalized?: (
    externalLeagueId: string,
    connection?: LeagueSyncConnection,
  ) => Promise<NormalizedImportResult>
  /** Explicit connection set (ops targeting / deterministic tests). Default = enumerate all connected. */
  connections?: LeagueSyncConnection[]
  /** Which platforms to refresh. Default = every syncable provider. */
  providers?: readonly ImportProvider[]
  /** Tests inject fixtures and hold no real credentials. */
  skipCredentialPreflight?: boolean
  /** Mutable-scope lane override; state isolation is the caller's responsibility. */
  cadenceMinutesOverride?: number
  scopes?: SyncScope[]
  matchupStaleThresholdMs?: number
  runTimeoutMs?: number
  /**
   * Epoch ms after which no NEW league is started; ones already running finish normally.
   *
   * ⚠ A BOUND ON STARTS, NOT ON THE RUN. It cannot shorten a league already in flight — that is
   * `runTimeoutMs`. What it stops is a large selected slice walking on past its cron interval
   * into the next tick on a single-core worker. Unstarted leagues are returned as `deferred`.
   */
  startDeadlineAt?: number
  /** Injectable clock for `startDeadlineAt`. Default `Date.now`. */
  clock?: () => number
}

export async function runDueLeagues(input?: RunDueInput): Promise<RunDueResult> {
  const now = input?.now ?? new Date()
  const providers = input?.providers ?? SYNCABLE_PROVIDERS

  let connections: LeagueSyncConnection[]
  if (input?.connections) {
    connections = input.connections
  } else {
    const perProvider = await Promise.all(
      providers.map((provider) => enumerateConnectedLeagues([provider], input?.limit)),
    )
    /*
     * INTERLEAVED, NOT CONCATENATED, because a tick with a start budget can run out of time.
     * Concatenated, a large Sleeper slice would spend the budget before any other provider got a
     * slot. Same reasoning as the active lane (./activeSyncLane).
     */
    connections = []
    const longest = Math.max(0, ...perProvider.map((list) => list.length))
    for (let i = 0; i < longest; i += 1) {
      for (const list of perProvider) {
        if (i < list.length) connections.push(list[i])
      }
    }
  }

  const byProvider: Record<string, number> = {}
  for (const c of connections) {
    byProvider[c.provider] = (byProvider[c.provider] ?? 0) + 1
  }

  const results = await mapWithConcurrency(
    connections,
    input?.concurrency ?? 4,
    async (connection): Promise<SyncConnectedResult & { error?: string; deferred?: boolean }> => {
      const clock = input?.clock ?? Date.now
      if (input?.startDeadlineAt != null && clock() >= input.startDeadlineAt) {
        return {
          runKey: connection.runKey,
          executed: false,
          due: true,
          deferred: true,
          seasonState: 'unknown',
          cadenceMinutes: 0,
          nextEligibleAt: now.toISOString(),
          reason: 'deferred: this tick spent its start budget',
        }
      }
      try {
        return await syncConnectedLeague(connection, now, {
          fetchNormalized: input?.fetchNormalized,
          reconcileRemovals: input?.reconcileRemovals,
          skipCredentialPreflight: input?.skipCredentialPreflight,
          cadenceMinutesOverride: input?.cadenceMinutesOverride,
          scopes: input?.scopes,
          matchupStaleThresholdMs: input?.matchupStaleThresholdMs,
          runTimeoutMs: input?.runTimeoutMs,
        })
      } catch (err) {
        // Per-league isolation: a thrown error is contained so the rest of the portfolio still syncs.
        return {
          runKey: connection.runKey,
          executed: false,
          due: true,
          seasonState: 'unknown',
          cadenceMinutes: 0,
          nextEligibleAt: now.toISOString(),
          error: err instanceof Error ? err.message : String(err),
        }
      }
    },
  )

  const summary: RunDueResult = {
    enumerated: connections.length,
    executed: 0, completed: 0, partial: 0, failed: 0, locked: 0, notDue: 0, skipped: 0, errored: 0,
    deferred: 0,
    byProvider,
    results,
  }
  for (const r of results) {
    if (r.deferred) summary.deferred += 1
    else if (r.error) summary.errored += 1
    else if (!r.due || (!r.executed && r.reason?.includes('not due'))) summary.notDue += 1
    else if (r.status === 'locked') summary.locked += 1
    /*
     * ⚠ THIS CLAUSE MUST COME BEFORE THE `else`, AND ITS ABSENCE WAS THE BUG.
     * A connection that returned `executed: false` with no run `status` did nothing — today
     * that means the credential pre-flight declined it. The old chain had no test for it, so
     * it landed in the final `else` and was counted as executed AND completed: a heartbeat
     * cheerfully reporting a refresh of every ESPN league on the platform while touching none
     * of them. `status === undefined` is the honest discriminator — a real run always sets one.
     */
    else if (!r.executed && r.status === undefined) summary.skipped += 1
    else {
      summary.executed += 1
      if (r.status === 'completed') summary.completed += 1
      else if (r.status === 'partial') summary.partial += 1
      else if (r.status === 'failed') summary.failed += 1
    }
  }
  return summary
}

/**
 * @deprecated Use `runDueLeagues({ providers: ['sleeper'] })`. Kept so the existing cron entry
 * point and its tests are untouched by the generalisation.
 */
export async function runDueSleeperLeagues(
  input?: Omit<RunDueInput, 'providers'>,
): Promise<RunDueResult> {
  return runDueLeagues({ ...input, providers: ['sleeper'] })
}
