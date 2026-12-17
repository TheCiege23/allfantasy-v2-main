# Production synchronization audit, December 16, 2026

The release target is the merged commit on main. Read the active successful deployment for each service in Railway. A queued, skipped or failed deployment does not prove anything about the code serving traffic. Fetch the target and all five revisions into a full checkout first.

```sh
node scripts/verify-production-sync.mjs --target TARGET_SHA --web WEB_SHA --worker WORKER_SHA --scheduler CRON_SHA --imports IMPORT_SHA --brackets BRACKET_SHA
```

The command reads local Git objects only. A nonzero exit means at least one revision needs investigation or the evidence is incomplete. Web and the general worker must contain the target. The three narrow images may retain older commits only when their Dockerfiles, ignore files and all copied repository paths match. This compares repository inputs only, excluding base image versions, runtime variables, secrets and external provider availability.

## Release and verification

1. Confirm pull request checks, merge to main, then check the website and scheduler deployment states. Verify the public homepage, health endpoint and league guides. Check the independent landing service separately. Leave closed canaries stopped.
2. Check the worker release workflow, rollout status and cooldown. Use its normal fast-forward release from main without force. Confirm two healthy worker replicas and a fresh job receipt from the new revision. Keep the import worker in verification mode. Confirm its heartbeat and the last scheduled bracket execution.
3. Compare job durations and counts against the pre-release evidence. Check the next normally scheduled activity import, scoring, league refresh, news, history and weekly runs. Never replay awards, notifications or roster changes as probes. Inspect partial receipts even if the scheduler saw an HTTP success.
4. If checks regress, stop promotion, use the last known healthy deployment for the affected service and revert the offending change through a reviewed pull request. Never force the release branch backward.

## Baseline and remaining checks

- All 262 score reconciliations observed over 24 hours completed. Some outlasted the 90-second caller deadline. The new 270-second wait covers the observed 237.5-second peak over three days and fits the five-minute interval.
- Six activity discovery runs averaged 311 seconds against a 300-second deadline. Project both snapshots for attempted leagues plus up to 200 rotating historical leagues. At 1,155 stable historical leagues six consecutive four-hour windows cover the set. Check the next full day of durations and projection coverage. Provider refusals still count as failures.
- The generic fantasy-os-sleeper-sync receipts also cover other platforms. All 82 failed receipts sampled in one hour contained the same Fantrax integration denial. Stop on that exact refusal for this run, preserve failed status and leave freshness untouched. Keep retries for transient failures.
- Check xAI access, Fantrax data permissions and the affected Yahoo connections. Do not infer missing starters, scores, history, college projections or images. Verify the next scheduled weekly awards pass for deferred work before considering a targeted recovery.
