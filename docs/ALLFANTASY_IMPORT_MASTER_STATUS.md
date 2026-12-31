# AllFantasy league import — master status

Running record for the import project. Classifications: **VERIFIED COMPLETE**, **IMPLEMENTED, UNVERIFIED**,
**PARTIALLY COMPLETE**, **BLOCKED**, **NOT STARTED**. Nothing is marked complete because its code exists.

_Last updated December 15, 2026._

## Where things are

| | |
|---|---|
| Branch | `qa/import-stage-1214` (never merged to `main`; no production deploy) |
| Handoff base commit | `36d727c3e029659ffedc30ed795723f58890ff06` |
| Staging service | Railway `allfantasy-import-staging` (`786b30b0-…`), env `staging` |
| Staging URL | https://allfantasy-import-staging-staging.up.railway.app |
| Staging DB | Neon `sparkling-sun-33833746`, database `af_import_stage` (isolated) |
| Last deploy before this session | `e0edab71-3906-47c9-9d48-1c07cbaba4f6` (SUCCESS, built from `36d727c3e`) |

Local note: the handoff's `F:\allfantasy-v2-main` is not mounted on this machine. Work happens in a detached
worktree at `C:\Users\Guap_\af-wt\import-qa` built from the QA commit.

## Phase 1 — stabilize staging

| Item | Status | Evidence |
|---|---|---|
| Repo + QA branch reachable | VERIFIED COMPLETE | `ls-remote` shows `qa/import-stage-1214` at `36d727c3e` |
| Staging DB state read (read-only) | VERIFIED COMPLETE | 2026-12-14 22:50Z: worker heartbeat 3 s old, `allfantasy` tenant present, 3 batches (0 open), 2 leagues, 3 queue indexes |
| Worker heartbeat during long imports | VERIFIED COMPLETE (staging) | Deployed `7d52736a8` (deployment `bc3aadd9`); live 270 s import below |
| Remove one-time `prisma db push` from pre-deploy | VERIFIED COMPLETE | Live pre-deploy = staging-DB/secrets guard + bootstrap; ran on `bc3aadd9` |
| Diagnostic build command | VERIFIED COMPLETE | Railway showed no staged changes and no build command override on December 15. |
| Permanent fresh-DB bootstrap (tenant + queue tables) | VERIFIED COMPLETE (staging, idempotent re-run) | `bootstrap-import-staging-db: tenant, queue tables and indexes present` in `bc3aadd9` deploy logs. Not yet run against an empty DB |

### Live verification, 2026-12-14 (staging)

Queued **NFC Dreaming!** (`1313588237159141376`, 16 teams) for the synthetic account `qa-import-1214-synthetic`,
batch `7b1e4c2a-9d3f-4e8a-b5c6-1a2b3c4d5e6f`, inserted directly into the staging queue (same method as the
earlier runs: not a browser submission).

| UTC | `af_import_worker_health.seen_at` | note |
|---|---|---|
| 23:16:49.75 | 23:16:49.60 | batch claimed (tick start) |
| | 23:17:49.94 | lease heartbeat +60 s |
| | 23:18:49.82 | +120 s |
| | 23:19:49.88 | +180 s: old code would have read **offline** from here |
| 23:21:01 | 23:20:49.88 | `workerReady()` predicate = **true**, 4 min 12 s in |
| 23:21:20.30 | | finished, outcome `done`, lease released (**270.5 s**) |
| 23:22:06 | 23:22:04.67 | normal 3 s ticks resumed |

Result rows: 1 league, 16 teams, 16 rosters, exactly 1 `import_complete` notification ("1 of 1 leagues in
AllFantasy."). The earlier evidence leagues (Nfl Dreaming 2!, AFC Dreaming!) were not touched; staging holds 3 leagues.

### The heartbeat defect and fix

`tick()` wrote `af_import_worker_health.seen_at` only at the start of a cycle, and `workerReady()` treats
the worker as offline after 3 minutes. Real Sleeper imports took 181 s and 280 s, so the worker read as
offline mid-import and `POST /api/leagues/import/batches` would return 503.

The handoff patch file (`AllFantasy-Import-Heartbeat.patch`) was a ChatGPT library link and did not reach
this session, so the fix was written fresh to the same requirements:

- `startLeaseHeartbeat(jobId, token)` refreshes every 60 s while the provider call runs.
- Each refresh is one `UPDATE … WHERE EXISTS (lease_token = this token AND finished_at IS NULL AND due_at > now())`.
  It stops on the first refresh that finds the lease gone. It **never extends the lease**.
- A refresh that throws is swallowed and retried next interval; it cannot fail or replay the import.
- No overlap: a refresh still in flight skips the next interval.
- Stopped in `finally`, so success, failure and a throwing `response.json()` all clear the timer.
- Interrupted jobs (resumed after a crash) are not resent and start no heartbeat.

**Can a stalled worker look healthy?** Only for as long as its lease is live: a hung provider call keeps
refreshing until `due_at` (claim time + 10 min), then the `due_at > now()` condition stops it. Before this
fix a dead worker read as offline after 3 min; now a hung one can read as healthy for up to ~10 min. That
bound is deliberate and documented in the code. A worker process that dies between ticks still goes stale
after 3 min, as before.

## Known limitations carried from the handoff (unchanged, not re-verified this session)

- Browser auth, signup, authenticated UI submission, notification bell and browser account isolation:
  **NOT STARTED** — previous tests seeded the queue directly with synthetic accounts.
- Fantrax authenticated import: **BLOCKED** on a real linked Fantrax account / Secret ID.
- AFC Dreaming scoring float differences on 4 keys: **PARTIALLY COMPLETE** — see "Scoring precision".
- Fantrax 7 extra scoring categories: **NOT STARTED**.

## Scoring precision (AFC Dreaming, 4 keys)

Measured 2026-12-14, read-only:

| | `rush_yd`, `rec_yd`, `idp_int_ret_yd`, `idp_fum_ret_yd` |
|---|---|
| Sleeper raw JSON (`/v1/league/1313582510482919424`) | `0.10000000149011612` (17 sig. digits = float32 0.1 widened to a double) |
| Staging `leagues.settings->'scoring_settings'` | `0.1000000014901161` (16 digits; checked with a text comparison in Postgres, not via a client) |
| Difference | 1.39e-17 |

- **Cause, partly found.** Sleeper encodes "0.1 per yard" as float32, which is why the weight isn't 0.1. Our
  stored value then loses the 17th digit. `SleeperScoringMapper` and `SleeperLeagueMapper` pass the value
  through untouched and Postgres `jsonb` stores decimals exactly, so the loss is in a layer I have not yet
  identified between the Sleeper fetch and the write. **Open.**
- **Impact: none on any score.** A weight difference matters only if it can move a 2-decimal score; over a
  10,000-unit season that takes ≥ 5e-7. Both this 1.4e-17 and float32 noise (~1.5e-9) are far below it.
- **Regression guard added:** `lib/league-import/scoringParity.ts` (`compareScoringWeights`) classifies each
  key as matched / representation / material / missing / extra / invalid, never reads a missing key as zero,
  and fixes the threshold at 5e-7 with the reasoning in the file. 5 tests, mutation-checked: plain
  equality fails 3 of them.

## ⚠ Before this ever goes toward `main`

`prisma/migrations/20261214180000_import_batches` is a real migration. The production web service runs
`railway-prod-migrate` in pre-deploy, so **merging it to `main` applies it to production**. That is a
deploy decision for the owner, not a code review detail.

## Tests run (2026-12-14, worktree at the QA branch)

- `background-batch-heartbeat` (6 new), `background-batch`, `fantrax-roster-selection`,
  `fantrax-basketball-scoring-coverage`: **22/22 pass**. Mutation (heartbeat removed from `tick`): 4 of 6 new tests fail.
- `scoring-parity` (5 new): pass; plain equality fails 3.
- Scoped typecheck (`backgroundBatch.ts`, both import routes): 17 errors before and after, all in unrelated
  modules (`lib/auth.ts`, `lib/decision-os/world/*`, …); an injected error is reported in the changed file (18).
  This is not a full-repo typecheck; the repo-wide one OOMs on this machine.
- Bootstrap guard: refuses a non-`af_import_stage` `DATABASE_URL` and `DIRECT_URL` (exit 1).

## December 15 — roster write performance

**IMPLEMENTED, UNVERIFIED on hosted imports.** The projection opened one transaction per new player. It now locks up to 64 player IDs per roster in sorted hash order, checks active rows again after acquiring the locks under READ COMMITTED, then inserts only missing rows. Existing repair and drop logic stays separate. For a 130-player test roster the projection used three write transactions, skipping one concurrent insert.

Two focused suites passed (43 tests) in an isolated Vitest setup using the QA checkout dependencies. Scoped TypeScript diagnostics were clear for both changed TypeScript files. The staging database accepted the lock query. No full build, browser login or hosted speedup is claimed here.

### Staging benchmark on 756ea8b1

The Deep! completed via a directly queued staging import. ImportRun measured 35.38 s, enqueue to completion took 41.79 s, and canonical season processing took 24.577 s. The worker saved 14 teams, all 604 player entries in roster order, all 61 scoring keys and one completion notice. The older 279.61 s run covered a different 14-team league with 655 entries. This comparison cannot isolate the effect of batching.

### Bounded roster processing

**IMPLEMENTED, UNVERIFIED on hosted imports.** Fresh Sleeper seasons process groups of up to three independent rosters. Existing seasons, other platforms, shared roster links and leagues with switched teams retain serial processing. All writes in a group settle before the importer propagates a failure. The per-roster locks and ordered insert chunks remain in place.

Four focused suites passed 64 tests in the isolated QA harness. Scoped TypeScript diagnostics were clear for both source files and the roster suite. Next, confirm the deployed commit and time a fresh import. Compare the canonical season step separately from overall duration, check database contention, and verify saved roster order, ownership, scores and the notification.

### Why imports are slow: round trips, and the staging DB is across the country

**VERIFIED (staging).** `pg_stat_statements` was installed on `af_import_stage` (staging only) and reset
before each run.

- **KBI Smoke Black** (12 teams, 192 roster players) on `7d52736a8`: 96 s, **1,848 statements, 0.1 s of
  total database execution time.** The time is network round trips, not database work. 960 of the
  statements were the one-transaction-per-player roster write that `11cddae5c` replaced.
- **The staging app and database are in different regions.** Railway runs in `us-east4` and the Neon
  project `sparkling-sun-33833746` is `aws-us-west-2`, so every query crosses the country. Staging import
  times therefore **overstate production** if the production database is near its app. Read staging
  numbers as relative, not absolute, until the regions match.
- **Guillotine League 26** (18 teams, 81 players: chopped teams are empty) on `756ea8b1e`: 32 s end to
  end, 81 live players matching the 81 in `playerData`, 0 duplicate live pairs, 81 distinct `addedAt`.
  Not comparable to the 96 s run (far fewer players). From the `[import-timing]` lines:

  | phase | ms |
  |---|---|
  | commissioner gate | 364 |
  | Sleeper fetch + normalize | 1,631 |
  | persist | 29,960 |
  | ↳ canonical season (roster projection) | 15,097 |
  | ↳ teams and rosters | 4,990 |
  | ↳ trade history | 1,403 |
  | ↳ draft/waiver/playoff/schedule defaults | 970 |

- The history backfill runs after the batch reports done. Its legacy-score work is about 8 statements per
  manager (72 managers, roughly 600 statements in the Guillotine run) and does not delay the import result.

`[import-timing]` log lines (from `756ea8b1e`): one per bootstrap step, and one per commit with
`gate / fetch_normalize / persist / after_persist` milliseconds. Phase names and numbers only.
A step line says `result=ok` or `result=failed`. Lines logged before that was added name every step by its
failure code (`step=BOOTSTRAP_ROSTERS_FAILED`), and only the ones ending in the word `failed` are failures.

### Staging test accounts (Phase 2)

Three accounts were created on staging through the normal `/api/auth/register` route:
`qa-import-a@example.com` (commissioner role), `-b` (member), `-c` (outsider). Staging has no email
provider, so the verification email cannot arrive; `emailVerified` was set directly on those three rows
in `af_import_stage` only, and the email-verification flow itself is **not** tested by this. All three
signed in through NextAuth credentials and reached `/api/leagues/import/batches` (200). The passwords are
in the git-ignored `.env.staging-test-accounts.local` in the QA worktree, never in the repository. None of
the three has a linked Sleeper or Fantrax identity yet.

### Phase 2 session recovery — December 15

The import worker on 264833e5 completed a 14-team test with 552 player entries in 22.14 seconds (29.58 seconds including queue time). The season step took 12.526 seconds. All player lists in order, starters, reserves, taxi lists, owners, and 61 scoring settings matched Sleeper. One receipt was recorded. This was a synthetic queue submission.

Expired batch reads and submissions now offer sign-in. Only a valid existing receipt ID is retained in the login destination. Three hook tests and five local Chrome scenarios passed with simulated responses at 320, 390 and 1366 pixels. The local fixture reported missing assets, so this is not a visual asset certification.

Hosted login, the notification bell, cross-account isolation through the browser, and a linked Fantrax import remain open. Chrome could not resolve the staging hostname from the test workspace. Use the staging test accounts in a network-connected QA environment and check the login redirect back to an owned receipt and the missing-receipt state for an outsider.

### Repeatable browser check

Run `node scripts/verify-import-staging.mjs` from the QA checkout after deploying the session fix. Use Node 22+ and Playwright Chromium, or set `QA_USE_CHROME=1` for installed Chrome. Keep the existing ignored test credentials local. The script is restricted to the import staging URL. It uses accounts A and C and a fixed test batch UUID. It may enqueue one Fantrax request for the unlinked test account, expects an authorization prompt, and never accepts it. Opening the test receipt dismisses it from the default queue view.

The checks cover guest denial, a desktop login, owner receipt recovery, an outsider opening the same URL, a fresh mobile login, and a simulated 401 while viewing the receipt. The local Chrome fixture passed these assertions with simulated HTTP responses. The hosted attempt stopped at DNS resolution before any sign-in. No hosted success is claimed. A linked Fantrax import and notification bell click still require separate tests.

## Remaining phases

2. Browser authentication, provider linking, Fantrax team selection and notification journeys.
3. Finish performance measurements and resolve any regressions.
4. Verify data parity across the six import platforms.
5. Verify downstream consumption by Decision OS and related features.
6. Complete seven-sport coverage tests.
7. Verify synchronization, retries and freshness.
8. Complete release checks and obtain production approval.
