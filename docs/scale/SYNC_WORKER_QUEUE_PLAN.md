# League sync: moving to a queue-backed worker

Work order 2026-12-12, §4.6. **When to act:** unique leagues pass about **10,000**, or `/admin/sync-capacity`
shows the full-refresh tier below 95% on time for a week. Whichever comes first.

## Where we are (measured 2026-12-12, production)

| | |
|---|---|
| Unique leagues (one external league + season) | 1,065 |
| By platform | Sleeper 1,036 (NFL 1,019, NBA 17), ESPN 14, Fantrax 13, Yahoo 1, Fleaflicker 1 |
| Full refresh within 12 h | 1,060 of 1,065 (99.5%) |
| Average age, full lane | ~11 h |

The averages are close to the 12-hour target, which is how the full lane is meant to run. It refreshes the
stalest leagues first, sized so the whole set cycles in 12 hours.

How it runs today:

- **Full lane.** `/api/cron/fantasy-os-exec-sync` runs every 30 minutes on the worker service (two
  replicas). Each run refreshes up to `fullLaneSliceSize(...)` leagues per provider, at most
  `FULL_LANE_MAX_PER_PROVIDER` (150), stalest first. The slice is sized so the whole portfolio cycles
  within `FULL_LANE_REFRESH_TARGET_HOURS` (12).
- **Active lane.** Every 5 minutes, it refreshes leagues someone opened in the last 30 minutes.
- **Game-day lane.** It aims for 20 minutes around kickoffs, with up to 100 leagues per provider.
- **Locks and state.** `LeagueSyncState` holds one row per run key (`provider:externalLeagueId:season`,
  with an `:active` suffix for the active lane). The run key is also the lock key.
- **One thread.** Every lane runs inside a single Next.js request on one JavaScript thread. CLAUDE.md
  records what that costs: crons queue behind each other on the worker, and `maxDuration` does nothing on
  Railway.

## Why this stops working around 10,000

The arithmetic for the full lane:

- One run refreshes at most 150 leagues per provider.
- That is 24 runs in 12 hours, so 3,600 Sleeper leagues per 12 hours.
- Past ~3,600 Sleeper leagues the slice is capped and the 12-hour target cannot hold, whatever the
  hardware.

Raising the cap does not fix this. Every league in a run shares one 300-second request and one thread:

- A bigger slice means longer runs.
- More time held open on provider calls.
- More cron stalls behind it.

10,000 is the point where even a raised cap leaves no headroom for game days. On a game day the active and
game-day lanes compete for the same thread.

## The target design

1. **One queue per platform** in BullMQ, using the Redis already configured (`lib/queues/bullmq.ts`):
   `league-sync:sleeper`, `league-sync:espn`, and so on.
   - The job id is the run key, so enqueueing twice is a no-op. BullMQ deduplicates by `jobId`.
   - The existing `LeagueSyncState` lock stays as the second guard.
2. **A scheduler, not a worker, in the cron.** The 30-minute heartbeat stops syncing and starts
   enqueueing.
   - It enqueues every league due for its tier, with a priority:
     - active (opened in the last 30 min): 1
     - game day: 2
     - full refresh: 3, ordered by staleness.
   - It returns in seconds, so it no longer holds a 300-second request open.
3. **Rate limits per platform, in the queue.** BullMQ's `limiter: { max, duration }` is set per queue
   from one table in code. Start at today's effective rates:
   - Sleeper: the concurrency the collector uses now.
   - ESPN, Yahoo and Fantrax: lower, because their per-user credentials are the constraint.
   - A 429 from a provider moves that queue's limiter, not the whole worker.
4. **Horizontally scaled workers.** A separate Railway service, `allfantasy-v2-sync-worker`, runs only the
   queue consumers (`lib/workers/league-sync-worker.ts`, the same shape as `lib/workers/*-worker.ts`).
   - It scales by replica count. Throughput is replicas × concurrency, capped by each platform's limiter.
   - It never serves HTTP, so a slow league can no longer stall a user's request or another cron.
   - ⚠ Do not import workers from `instrumentation.ts`. Its own comment says why.
5. **The same collector code.** Each job calls the collector the cron calls today, for one league. Keep
   `LeagueSyncState` as the record, so `/admin/sync-capacity` and the freshness contract keep working
   unchanged.
6. **Failure handling in the queue.**
   - Retries use exponential backoff, at most 3 attempts.
   - A league that keeps failing goes to a dead-letter set, visible on the dashboard.
   - The existing league-gone and credential-awaiting skips run before enqueueing, so dead leagues are
     never queued.

## Migration, in order

1. Add the queue, limiter table and worker service, behind `LEAGUE_SYNC_QUEUE=on`, with zero replicas.
2. Turn it on for **Fantrax** first: the smallest platform, with no game-day pressure. Compare
   `/admin/sync-capacity` before and after for a week.
3. Add the remaining small platforms, then Sleeper NBA, then Sleeper NFL **in the offseason**.
4. Once every platform runs through the queue, delete the in-request slices in the exec-sync cron. Keep
   the heartbeat as the scheduler.
5. Add the game-day tier to `lib/import-os/syncCapacity.ts`. It is not measured today because the check
   runs on every heartbeat and the slate read was not worth it there. In the scheduler it is free.

## What to watch

- `/admin/sync-capacity`: on-time share per tier and platform, and the progress toward 10,000.
- The owner email, sent when either tier drops below 95% on time with at least 20 leagues in it. At most
  one email per 6 hours across replicas.
- Queue depth and wait time per platform. Add both to the dashboard in migration step 1. A queue that
  grows steadily means its limiter, not the worker count, is the constraint.

Cost note: a new Railway service is new spend. Size it by measured throughput, and keep the replica count
the owner's decision (work order §2g).
