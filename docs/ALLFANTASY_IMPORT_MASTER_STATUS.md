# AllFantasy league import — master status

Running record for the import project. Classifications: **VERIFIED COMPLETE**, **IMPLEMENTED, UNVERIFIED**,
**PARTIALLY COMPLETE**, **BLOCKED**, **NOT STARTED**. Nothing is marked complete because its code exists.

_Last updated: 2026-12-14 (Claude Code, taking over from ChatGPT/Codex)._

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
| Worker heartbeat during long imports | IMPLEMENTED, UNVERIFIED (unit-tested; not yet deployed) | see below |
| Remove one-time `prisma db push` from pre-deploy | VERIFIED COMPLETE (config) | Live pre-deploy is now the staging-DB/secrets guard only (set 2026-12-14 via Railway API) |
| Stale diagnostic build command | BLOCKED on owner | Still STAGED (not live) in the Railway environment. Discarding staged changes needs your OK; it does nothing unless someone runs accept-deploy |
| Permanent fresh-DB bootstrap (tenant + queue tables) | IMPLEMENTED, UNVERIFIED | `scripts/bootstrap-import-staging-db.mjs` |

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
- AFC Dreaming scoring float differences (~2e-17) on 4 keys: **NOT STARTED**.
- Fantrax 7 extra scoring categories: **NOT STARTED**.

## ⚠ Before this ever goes toward `main`

`prisma/migrations/20261214180000_import_batches` is a real migration. The production web service runs
`railway-prod-migrate` in pre-deploy, so **merging it to `main` applies it to production**. That is a
deploy decision for the owner, not a code review detail.

## Next step

Run the heartbeat tests and a scoped typecheck, commit to `qa/import-stage-1214`, deploy to import staging,
then run one long import and sample `af_import_worker_health.seen_at` through it.
