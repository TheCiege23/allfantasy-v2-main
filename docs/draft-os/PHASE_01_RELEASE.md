# Phase 1 draft inventory and recovery

## Commissioner controls

Before starting a draft, open **Commissioner controls → Live → Player copies and dispersal assets**. Choose the number of copies per player, then select **Save inventory**. The limit defaults to one and cannot exceed the team count. Each roster may draft a player only once. Keeper locks stay reserved.

For eligible native snake and linear drafts, select future picks or enter whole FAAB amounts up to each source team's balance. Saving the first asset enables dispersal. Clear all selected assets and save to restore the previous board mode. Unavailable selections require confirmation before removal. Reloading discards unsaved changes.

The server requires league commissioner access and checks the session, version, asset ownership and balances on save. The board must be unstarted with no recorded picks. Salary cap, managed tournament, external mirror, mock and incompatible specialty boards cannot use these settings. Eligible auctions support copy limits only. Each successful save creates a league audit entry.

During the draft, open **Available dispersal assets**. A team cannot claim its own asset. The draft records an opaque lot ID and the server supplies the name and amount. The finalization transaction settles future picks and FAAB transfers together. A stale or ineligible transfer prevents readiness and rolls back all transfers. The independent dispersal engine retains its existing settlement rules.

## Verification

The original journal migration shipped in [PR 4991](https://github.com/TheCiege23/allfantasy-v2-main/pull/4991). The [worker release](https://github.com/TheCiege23/allfantasy-v2-main/actions/runs/50976881151) recorded three successful idle scans from 05:23 through 05:25 UTC on 2026-12-22. The scheduler calls the separate Railway worker. Check its `[draft-recovery]` counts against `sync_job_runs` metadata for `cron-draft-tick`.

The controlled pending-job tests in `__tests__/draft/phase-one-full.test.ts` use a disposable loopback PostgreSQL database with the full schema. They exercise the authenticated tick, check the journal and telemetry, race two scans and repeat recovery to detect duplicate assignments. No live league is required. The new controls reuse the existing schema.

In the isolated single-job run on 2026-12-22, the first authenticated tick recovered the pending board. The second tick processed its grading step. Both scans recorded one row and zero errors. The final journal had one completion attempt, one grading attempt, a grading timestamp and no scheduled retry. No production data was created for this test.

The approved private production run on 2026-12-22 used the normal scheduler on worker 84cdad98. The 13:52 UTC tick finalized one pending board with two correct assignments. Grading finished at 13:53 UTC with two grades and no retry scheduled. Both steps took one attempt and both scans logged zero errors. The 13:54 UTC scan was idle. Cleanup verified zero matching records across 22 tables, including an independent check after commit.

Physical-device browser and push notification tests remain blocked. Phase 1 stays open.
