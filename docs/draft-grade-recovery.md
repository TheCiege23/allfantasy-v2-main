# Historical draft grade recovery • D3.2

## What to review

Run `npx tsx scripts/audit-draft-grade-recovery.ts` against a selected database with a read-only role. The script starts a read-only transaction. It prints counts and anonymous draft characteristics. It never updates grades or contacts a current ADP provider.

The SQL groups the stored grades by league and season, joins each saved pick to a completed live draft and checks that all seats, rounds, owners, players and ranks are accounted for. It accepts only standard snake or linear boards where the old deltas match the reversed formula, at least one delta is nonzero and the stored ADP matches the recorded draft market or the neutral slot. It requires at least 80% recorded coverage across the board and some coverage for each seat. Unknown picks remain neutral. A zero result means there are no eligible reversed boards under these checks. It does not certify every historical grade.

The replay calls the same scorer as draft results with current ADP disabled. It reconstructs the entire league because rankings depend on the other teams in the same round. Reversing individual numbers in a stored grade would leave league medians, grade components, rank, highlights and explanation out of sync.

## Controlled repair

1. Compare the preview with the underlying draft sessions. Exclude unlinked, incomplete, stale, unsupported and ambiguous boards. Record the exact candidate count, full-table checksum and board fingerprints privately.
2. Take a separate database snapshot. Verify the candidate inputs there. Stage the approved per-seat outputs against matching fingerprints inside a transaction. Preserve IDs, timestamps, player names, draft picks, title estimates and unrelated fields. Resolve highlight names from the original picks. Never persist the anonymous replay labels.
3. Verify the changed counts, ranks, letters, per-pick deltas, highlights and untouched rows. Roll back the rehearsal and compare the entire grade table against its original checksum. Require approval for the specific production selection.
4. Recheck the original checksum and apply the reviewed update in one transaction. Abort on any fingerprint, count or checksum mismatch. Compare the resulting rows with the rehearsal and rerun the read-only audit. Do not regenerate messages or award events.
5. If a rollback is needed, compare the approved grade rows against the snapshot and restore only the affected grade fields for rows still matching the repair. Review any later changes separately. Never restore an entire shared database for a grade correction.

## Persistence and displays

New completed draft grades include a formula version and each pick's ADP source. The legacy percentile writer skips seasons with saved pick breakdowns. Draft HQ explains the method for versioned grades. The platform leaderboard excludes placeholder seats and resolves the latest grade by season. Cross-league and profile reads preserve league/roster and league/season pairs. XP eligibility matches each roster alias inside its own league.

Historical messages, cached exports, previously issued awards and XP events remain as issued. Newly requested results can use the normal current-ADP fallback when a pick has no recorded ADP. The historical replay never does.

## D3.3 — Check grades without a live league

Run `psql -X -v ON_ERROR_STOP=1 -f scripts/audit-unlinked-draft-grades.sql` with the intended database selected via a read-only connection. The script uses a read-only transaction with a 30-second timeout and rolls it back. It reports one anonymous group per absent league and season. Group numbers can change between runs.

- Review saved and empty pick counts separately. A completion event alone cannot establish the identity of a drafter.
- A surviving pick ID, roster ID, league alias or legacy pair is a lead. Verify the league, season, roster and owner together. Check external deletion records against the original platform identity. A missing internal ID cannot establish why a league disappeared.
- Similar sessions have the same ordered player names, positions and overall pick numbers. Check for a separately graded copy before considering recovery. Shared picks, names and slot numbers cannot establish ownership.
- Compare older snapshots read-only. A historical account match alone cannot authorize restoring a removed league or publishing its grades. Keep private identifiers out of audit output. Require a reviewed recovery list, backup and rollback rehearsal before writing anything.

The platform board keeps direct league and roster pairs. A team fallback needs a matching legacy league and season. A missing league can resolve through legacy Sleeper data only for canonical positive numeric league and roster IDs, the exact season, and a single consistent owner across matching import copies. Conflicting or empty assignments stay off the board. The average uses one score per eligible grade. The letter comes from the most recent graded season and creation time.
