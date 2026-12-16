# Zombie weekly verification and recovery

Use [the read-only diagnostic](../scripts/audits/zombie-settlement-readonly.sql) with a read-only connection. Set the season and week range in `params`. It returns aggregate counts for active free NFL leagues. Check the scope first. No rows can mean the league has closed or is external. League numbers are temporary within each result. Do not publish raw database exports.

## Verify a week

1. Compare the Zombie and redraft week pointers. Check the actual worker revision serving score sync. A successful web build or a successful job can coexist with a waiting league.
2. For a normal pre-takeover beta week, expect one complete resolution with a timestamp, snapshot and no pending correction. Compare real games, finals, distinct pairs, saved games and matching games. Matching requires both roster IDs and both scores. Byes are excluded. The seal count checks the saved markers. The application also parses the date and validates bonus arithmetic before applying effects.
3. Compare saved distribution size, entries, distinct recipients and matching amounts. Check points against the saved pool and investigate any team balance differences. Compare saved awards, inventory, unique keys and matches by key and item type. Investigate transfers, corrections, legacy imports and non-weekly grants before drawing conclusions from differences.
4. Compare infection count, victims, events and unreversed logs. Check combat receipts, bashes and choices opened after the deadline. Review defaults and transfers for late choices. Verify a single weekly summary and recap. A recap can be a draft. Check the weekly update separately against auto-post settings.
5. Repeat on the next scheduled cycle. Confirm stable effects, advancement to the next week (or season closure) and no new starts for the completed week. Attempt counts include retries. They do not indicate the number of awards.

## Respond to a stall

- **Complete and reconciled** — Leave the week closed. If its pointer still lags, escalate the pointer discrepancy separately. Do not force settlement or repay the ledger.
- **Final games, no resolution** — Check `zombieWeeksWaitingSample`, resolution errors, open role offers and correction holds. The sample is capped at ten. A skipped resolution has a reason and does not increment `zombieWeeksResolved`. Check for a final game repeatedly reopening during item refresh. Compare two scheduled cycles on a revision containing the fix.
- **Unfinished games or invalid receipts** — Verify missing player data and the trusted final scores. An incomplete week must wait. For a settlement hold, clear its underlying cause before using the commissioner Automation panel's Retry settlement action. Changed finalized results belong in the correction review flow.
- **Partial effects, a stuck resolving row or duplicates** — Preserve the first snapshot and keyed effects. Inspect the error and any in-flight worker before considering recovery. Do not delete receipts, edit balances, rewrite deadlines or invoke a production cron endpoint to test a fix.

## Isolated regression coverage

Run Vitest against `__tests__/zombie/zombie-full-season.test.ts`, `__tests__/zombie/settlement-score-seal.test.ts` and `__tests__/redraft/score-sync-zombie-stall-visibility.test.ts`. These fixtures exercise season progression, retries, a stale first read, frozen scores and waiting outcomes. They do not simulate database lock contention or prove automatic recovery from every possible mid-transaction failure.
