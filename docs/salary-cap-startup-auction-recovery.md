# Salary Cap startup auction recovery

## Sale and retry

Manual resolution, commissioner resolution and automatic closes use `resolveAuctionWin`. A live Salary Cap startup auction claims the session version before writing. The pick and its archive evidence, winning budget, contract, annual cap balances, draft roster snapshot and signing receipt commit in one serializable transaction. Finalization of a completed league still runs after the commit.

A close uses the winning bid for salary and the league season for the first year. The existing engine default is `rookieContractYears`, bounded by the minimum and maximum contract length. The old commissioner handler separately used the longest term on the latest pick. That second writer has been removed. Startup bids require a positive whole amount, a player ID and a winning roster in both the draft order and the league. The first year must preserve the auction holdback. All covered years must fit after dead money and recorded rollover.

- If a close fails, refresh the room. A failed transaction leaves the nomination and previous budget in place. Correct the reported problem before closing the same lot again.
- If the response was lost, inspect the pick first. A committed sale clears the lot. Confirm the player, roster and amount before attempting any other close. Never force-close a subsequent nomination to retry a previous one.
- Each new pick carries `pickMetadata.salaryCap.contractId`. The contract and signing event point back to the exact session and pick. Automatic nominations skip candidates without IDs. An older open lot without a usable ID requires commissioner review.
- Undo and reset reverse only linked, unchanged startup contracts. A moved, cut, tagged, renewed or otherwise mismatched obligation stops reversal. Verify the original receipt, transfer history and current owner before proceeding. Normal undo is unavailable after draft completion.

## Check older data

Run [the aggregate diagnostic](../scripts/audits/salary-cap-auction-readonly.sql) with read-only access. The query reports paid picks, missing identities, unmatched awards, possible legacy matches, multiple matches, broken links and active contracts without a link. It does not change data. A candidate based on roster, player and price is insufficient evidence for deletion. Compare the draft archive, later trades and contract history before proposing an individual repair. Never guess an ID from a name or reconstruct the term from today's rules. Unlinked historical rows are excluded from automatic reversal.

## Verification

Use the **Salary Cap contract recovery** workflow. It creates a disposable PostgreSQL service and runs `__tests__/salary-cap/contract-recovery.db.integration.test.ts`. The auction tests bypass the outer lock to exercise database contention directly. They cover late failures, retry, competing closes, invalid identity, existing commitments, holdback, later-year deficits, undo, reset and the final pick. Tournament integration, post-commit finalization and external services are isolated. Check the hosted experience separately in a practice league.
