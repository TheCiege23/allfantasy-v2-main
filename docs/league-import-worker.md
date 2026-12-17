# Background league imports — staging setup

This preview is disabled by default. Apply the PostgreSQL migration with the project's migration runner. Use the same staging database on all web replicas. Set AF_BACKGROUND_IMPORTS=1 on the web service and configure a dedicated random IMPORT_WORKER_SECRET on the web service and worker. Keep this secret server-side. Set AF_IMPORT_ORIGIN to the staging HTTPS origin on the worker. Start a supervised Node 20+ process with `node scripts/league-import-worker.mjs`. The PATCH endpoint takes no user parameters. Enable PATCH through the staging proxy for this path and verify the worker receives JSON over HTTPS without redirects. Allow enough request time for one provider commit.

Only discovery batches with plain Sleeper or Fantrax IDs (up to 250) are queued. Without a fresh worker heartbeat, new imports run in the open page. Jobs persist for seven days after completion. Existing queued work continues on worker restart. An expired ten-minute lease leaves its league unconfirmed to prevent blind duplicate writes. Availability errors get two delayed retries. Completion creates one in-app notification, without email or device push. Interactive corrections on the results page are separate foreground operations.

Before rollout, use test accounts to check permission gates, a duplicate start, an interrupted worker, provider throttling, reopening /import from another device and delivery to the notification inbox. Verify that the other account cannot retrieve a job by ID. Check that one complete job has one notification source key. Monitor oldest due job, heartbeat age and notification failures. Drain pending jobs before disabling the flag or stopping the worker. Leave the migration in place for rollback.

## Production verification

Use the dedicated worker Dockerfile at scripts/Dockerfile.import-worker with AF_IMPORT_WORKER_MODE=verify, AF_IMPORT_ORIGIN=https://www.allfantasy.ai and a reference to the web service's IMPORT_WORKER_SECRET. Leave AF_BACKGROUND_IMPORTS unset on web. No database credentials are needed on the worker.

Every minute the worker sends an authenticated PATCH to /api/leagues/import/batches. Look for consecutive "Import verification heartbeat" log entries with advancing database timestamps and enrollment false. This probe only reads the queue tables. It never refreshes processing readiness or calls commit. A missing processing heartbeat during verification is expected.

For a separate approved rollout, switch the worker to process and enable AF_BACKGROUND_IMPORTS=1 on web. The app keeps foreground behavior until a real processing heartbeat arrives. An unset worker mode preserves legacy processing behavior. Drain before rollback as described above.

## Single production test

Set AF_BACKGROUND_IMPORTS=canary on web with AF_IMPORT_CANARY_BATCH (one UUID), AF_IMPORT_CANARY_OWNER (dedicated account ID) and AF_IMPORT_CANARY_LEAGUE (Sleeper league ID). Use an authorized QA account and a fresh league. Public batch GET and POST stay disabled. Queue only the matching single-item test through the internal enqueue function. No previously deleted imports or attestations are supported. The normal account and commissioner checks still apply.

Run the dedicated worker in process mode for the test. Verify the batch outcome, one in-app receipt, roster and scoring parity, and unchanged public readiness. After the job finishes, return the worker to verify mode and remove the canary settings. Never set the public flag to 1 for this test.
