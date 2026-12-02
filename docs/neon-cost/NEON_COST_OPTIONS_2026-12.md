# Neon cost: measurements and the two options (2026-12-02)

Planning document. **Nothing here has been executed.** No plan, billing, Railway variable or database
change was made while writing it. Guap decides.

## Where the money goes

November 2026 Neon invoice (Scale): **$1,004.61**. Compute $536.34 (2,416 CU-h × $0.222), public egress
$443.68 (5,355 GB, 4,437 GB over the 500 GB allowance, × $0.10), storage ~$25. About $820 was the
"All Fantasy" project (`icy-field-51189449`).

Measured 2026-12-02 on that project, from `get_project_consumption` (daily) — the **baseline** before any
of the read fixes deploy:

| day (UTC) | egress GB | CU-hours |
|---|---:|---:|
| 11-10 → 11-19 (avg) | 144 | 57 |
| 11-20 → 11-29 (avg) | 192 | 61 |
| 11-30 | 236 | 65 |
| 12-01 | 209 | 62 |

**Egress is ~200 GB/day and rising**, so the 500 GB monthly allowance is gone by day 3. At ~200 GB/day a
30-day month is ~6,000 GB ≈ **$550/month in egress for this project alone**. Compute is ~61 CU-h/day
(~1,830 CU-h/month ≈ $406 on Scale) — production `ep-curly-block-ad0dlt9o` is still always-on with a
0.5 CU floor (deliberately untouched).

### Top reads by rows returned (pg_stat_statements since 2026-11-13 17:51Z, read-only)

| # | calls | rows/call | what | status |
|---:|---:|---:|---|---|
| 1 | 1,359,094 | 1,278 | SportsGame week window — `resolveSportWeek` | PR #4460 |
| 2 | 324,580 | 1,245 | SportsInjury by sport — `resolveInjuryFacts` | PR #4460 |
| 3 | 217,770 | 1,771 | SportsGame season fixtures — projection schedule | PR #4460 |
| 4 | 45,805 | 7,791 | SportsPlayer images/sleeperId — draft pool | this PR (10-min shared read) |
| 5 | 1,112,281 | 284 | league_player_weekly_scores — Sleeper ingest | this PR (same-payload skip) |
| 6 | 27,678 | 10,845 | player_season_stats (≈500 B/row) — draft analytics phase 3 | this PR (5-min shared read) |
| 7 | 2,484 | 114,623 | PlayerValueSnapshot distinct — domain-os-refresh | PR #4460 |
| 8 | 11,894 | 16,269 | PlayerIdentityMap — news player index | this PR (TTL 10 → 30 min) |
| 9 | 124,425 | 1,465 | SportsGame (sport/season/week/teams) | not yet traced |
| 10 | 2,484 | 65,368 | rankings_snapshots distinct — forecast sweep | PR #4460 |
| 11 | 96,124 | 1,433 | SportsInjury (team/position variant) | not yet traced |
| 12 | 114,038 | 1,005 | fantasy_projections ids | not yet traced |

Rows 9, 11 and 12 are the next candidates once these land.

## Recommendation

1. Land PR #4460 and the follow-up PR, let `main` deploy and `worker-release` advance, then
   **re-measure after 3 full days** (same two queries as above).
2. Switch to Launch if Guap accepts losing the uptime SLA (see Phase 3 below) — ~$280/month on
   November's compute alone, independent of everything else.
3. **If egress is still over ~500 GB/month after step 1, do Option A.** It is cheap, reversible and
   addresses the cause (repeated reads of hot, slow-changing data) across replicas.
4. **Treat Option B as a planned decision, not an emergency fix.** It removes egress fees completely but
   trades away managed operations.

## Phase 3: Scale vs Launch — what would we lose?

Launch compute is $0.106/CU-h vs $0.222 on Scale; egress pricing is identical. Checked every one of the
org's 14 projects via the Neon API on 2026-12-02:

| Scale-only feature | used? | evidence |
|---|---|---|
| HIPAA | **no** | `settings.hipaa = false` on all 14 projects |
| IP Allow | **no** | `allowed_ips.ips = []` on all 14 |
| Private Networking / PrivateLink | **no** | `block_vpc_connections = false`, no VPC config; app reaches Neon over the public proxy |
| Metrics/log export (Datadog/OTel) | **no** | no Neon export config in the repo; `query_logs` returns nothing for the branch |
| History window > 7 days | **no** | `history_retention_seconds` = 86,400 (1 day) or 21,600 on every project; Launch allows 7 days |
| Compute > 16 CU / fixed size | **no** | largest max is 8 CU (side projects); All Fantasy max is 2 CU |
| Always-on compute | allowed on Launch | Launch: "scale to zero after 5 min, **can be disabled**" |
| Projects > 100 | no | 14 projects |
| Branches > 10/project | **yes, small cost** | All Fantasy has 14 branches; Launch includes 10, extras are $1.50/branch-month (same on Scale beyond 25) → ~$6/month |
| Monitoring retention | 14 → 3 days | console metrics history only |
| **Uptime SLA** | **business decision** | Scale only. Nothing technical depends on it; whether AllFantasy needs a contractual SLA is Guap's call |
| Support | Standard → billing-only | |

**Finding: no technical dependency on Scale-only features. Answer: yes, Launch is viable**, with the
SLA, standard support, 14-day monitoring and compliance certifications as the things given up.
Estimated saving at November usage: 2,416 CU-h × ($0.222 − $0.106) ≈ **$280/month**, minus ~$6 in branch
overage.

⚠ **Correction to the brief:** the production branch has **no `neon_auth` schema** (only an empty `auth`
schema, 0 tables), and no app code under `lib/`, `app/` or `server/` references `neon_auth`. Neon Auth
does not look to be in use on production. Worth confirming before relying on it either way.

## br-blue-bonus: what was still connecting

Nothing. Neon's operations log shows that at 01:31:38Z on 12-02 `ep-super-sky-advdjq7b` ran
`start_compute → prewarm_replica → promote_replica → suspend_compute` in the same second — that is Neon
**applying the new suspend setting**, not a client. It was then suspended idle at 01:37:01Z and there has
been **no `start_compute` since**. Same pattern on `ep-falling-shadow-adm6m32x`. Both branches show 0 bytes
of public transfer this billing period, and neither host appears anywhere in the repo.

The one non-production compute that does wake on a schedule is `ep-winter-salad-ad34lce8`
(`staging-nfl-verify`): roughly every 6 hours (00:4x, 06:4x, 12:3x, 18:3x UTC) for 15–20 minutes, at
0.25 CU. That is cheap (< 1 CU-h/day) but it is something polling staging; it is not br-blue-bonus.

## Option A — Redis cache on Railway (two-tier read cache)

**Goal:** every replica (web ×1, worker ×2) shares one cache, so a hot read is paid once per TTL across
the fleet instead of once per process.

### Design
- Add a Redis service to the existing Railway project; connect over the private network
  (`<service>.railway.internal`, free). Use a **new** variable name, e.g. `READ_CACHE_REDIS_URL`, so it
  cannot collide with `REDIS_URL` (BullMQ, `lib/queues/bullmq.ts`) or the Upstash REST vars used for auth.
- Extend `lib/af-projections/sharedReadCache.ts` into a two-tier read:
  1. in-process `Map` (as today — keeps the in-flight promise de-duplication),
  2. Redis `GET`,
  3. Neon, then `SET key value PX ttl` (fire-and-forget).
- Values are JSON. Dates must be revived (`updatedAt` etc.), so each store registers a small decoder;
  BigInt/Decimal fields must be converted explicitly. Cap value size (e.g. 2 MB) and skip Redis above it.
- Keep the existing rules: never cache a failure, test bypass when `prisma`/`now` is injected, off under
  Vitest unless enabled.

### Key naming
`af:rc:v1:<store>:<key>` — e.g. `af:rc:v1:season-week:NFL:2026`, `af:rc:v1:injuries:NBA`,
`af:rc:v1:draft-pool-sportsplayer-images:NFL`. Bump `v1` when a row shape changes so a deploy never reads
the previous shape.

### TTLs
Same as the in-process TTLs today (season week 2 min, injuries 2 min, fixtures 5 min, RI season rows
5 min, SportsPlayer images 10 min). The in-process tier keeps a shorter TTL (e.g. 30 s) in front of Redis.

### Invalidation
The import crons that write each table call `invalidateSharedRead(store, key?)` after a successful write:
`DEL` the key (or `UNLINK` by prefix via a per-store key set). Candidates: injury sync, schedule/game sync,
Rolling Insights season-stats import, SportsPlayer/headshot sync. TTL remains the backstop.

### Failure behaviour
Redis is an optimisation, never a dependency. Connect with a short timeout (≤ 200 ms), `enableOfflineQueue:
false`, `maxRetriesPerRequest: 1`; any Redis error falls through to Neon and logs once per minute. A
circuit breaker skips Redis for 30 s after N consecutive failures.

### Cost
Railway bills usage: RAM ~$10/GB-month, vCPU ~$20/vCPU-month, volume ~$0.15/GB-month (check the
workspace's current rates). A 256–512 MB Redis at idle CPU is roughly **$3–8/month**. Private-network
traffic is free.

### Files to change
- `lib/af-projections/sharedReadCache.ts` — two-tier implementation + `invalidateSharedRead`.
- new `lib/cache/readCacheRedis.ts` — lazy ioredis client (ioredis is already a dependency).
- callers already on `sharedRead`: `lib/season-week/seasonWeekService.ts`, `lib/injuries/injuryReadPort.ts`,
  `lib/af-projections/leagueProjectionSchedule.ts` (#4460), `lib/af-projections/leaguePlayerMetrics.ts`,
  `lib/af-projections/leagueRosterWeek.ts`, `lib/draft-room/getResolvedDraftPoolForLeague.ts`,
  `lib/draft/analytics/nfl-rolling-insights-draft-analytics.ts` — each needs a decoder for Date fields.
- the writing crons, for invalidation.
- `__tests__/af-projections/shared-read-cache.test.ts` — Redis-down fall-through, decode round-trip.

Adding the Railway service and its variable are both deploy-triggering writes and need Guap's OK.

## Option B — move Postgres to Railway

**Goal:** app ↔ database traffic over Railway's private network, so there is no egress bill at all.

### What we would give up
- **Neon branching** — the staging/QA projects and `neon-pr-branches.yml` CI branches. Replacement:
  `pg_dump` snapshots into separate Railway Postgres services, which are slower and full-copy.
- **Scale-to-zero** for non-prod — every Railway Postgres runs (and bills RAM) continuously.
- **Instant restore / PITR** — Neon's history window. Railway volume backups are point-in-time snapshots,
  not WAL-level PITR; check the workspace plan (backups are not on Hobby).
- **Managed operations** — upgrades, failover and storage growth become ours.
- Neon Auth — appears **unused** on production (see above), so likely not a loss; confirm.

### Cost
42 GB on a volume ≈ $6/month; a 4–8 GB RAM / 2 vCPU Postgres ≈ $80–$120/month at Railway's usage rates;
backups/storage extra. Versus the Neon production project at ~$400 compute + ~$550 egress now (less after
the read fixes).

### Migration plan (do not run without a scheduled window and explicit approval)
1. **Prepare:** create the Railway Postgres (same major version, 17), volume ≥ 100 GB, enable backups.
   Install the extensions production uses (`SELECT extname FROM pg_extension` on Neon first).
2. **Rehearse** on a copy: `pg_dump -Fd -j 8 --no-owner --no-privileges` from a Neon branch, `pg_restore
   -j 8` into a throwaway Railway Postgres; time it. Expect ~30–60 min for 42 GB. Run the verification
   list below against it.
3. **Window:** announce; pause crons (`cron-*.yml` workflows) and put the web app in maintenance/read-only.
4. **Final dump** from `ep-curly-block-ad0dlt9o` (direct, non-pooled host), restore into Railway.
5. **Switch:** set `DATABASE_URL` and `DIRECT_URL` on **both** `allfantasy-v2-main` and
   `allfantasy-v2-worker` to the private `*.railway.internal` URL. Each variable write redeploys — do them
   as one staged change per service. Grep for every other DB URL variable the code reads before the switch.
6. **Verify** (below), unpause crons, end the window.
7. **Keep Neon running, read-only, for 7 days** as the rollback target; do not delete the project.

### Rollback
Point `DATABASE_URL`/`DIRECT_URL` back at Neon. Any rows written to Railway after the switch must be
replayed or accepted as lost, so decide the rollback deadline in advance (e.g. within the window only).

### Verification checklist
- Row counts for every table match (`pg_class.reltuples` is not enough — use `count(*)` on the top 30).
- `_prisma_migrations` identical, including checksums; `npx prisma migrate status` reports up to date.
- Sequences advanced past max ids (`setval` after restore).
- Extensions and indexes present; `EXPLAIN` on the top 10 queries uses the same indexes.
- `/api/health` on both services; `/api/af-debug/sha` shows the expected SHA.
- One manual run each of a fast cron and the Sleeper live-points tick; `sync_job_runs` rows succeed.
- Login, league page, draft room, live scores load in the browser.
- Neon egress drops to ~0 the next day.
