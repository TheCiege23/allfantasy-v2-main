# Salary Cap verification and recovery (S1)

## What the checks cover

| Area | Expected behavior | Evidence |
| --- | --- | --- |
| Lineup saves | Only existing roster members can move. A stale write cannot undo a waiver. Saved manager identity survives. | `__tests__/roster-lineup-engine/lineup-version-conflict.test.ts` |
| Contract permissions | The authenticated owner or head commissioner can act within league limits. A viewer, another team or a forged actor cannot. | `__tests__/salary-cap-contract-owner-{guards,routes}.test.ts` |
| Extensions | Enforce price, minimum total term, maximum term and the team’s single seasonal extension. An extension includes the current year. A racing request must lose without creating another contract. | PostgreSQL tests with the same player and two different players, both with and without an existing ledger |
| Releases and acquisitions | Keep the roster change, cut charges, signing, affected annual balances and receipts in one transaction. Include future commitments, dead money, scheduled tags and stored rollover. | PostgreSQL overage, multi-year waiver release, free agent minimum, tag cancellation and event failure cases |
| Trades | Refuse a wrong seller or a future cap excess. Verify successful transfers, snapshots and safe reversal separately. | PostgreSQL rejection cases and `__tests__/salary-cap-contract-settlement.test.ts` |
| Rollover | Apply the configured limit once. Replaying the same year cannot add more credit. | PostgreSQL rollover receipt and next-year balance |

## Reproduce safely

Run `npx vitest run __tests__/salary-cap __tests__/roster-lineup-engine/lineup-version-conflict.test.ts` for the ordinary suite. The database file skips by default. Run the **Salary Cap contract recovery** workflow for the real transaction tests. It creates an empty PostgreSQL 18 service and installs the schema only there. The suite requires explicit opt-in, an IPv4 loopback URL with database name `salary_cap_qa` and a matching database identity. Each run creates its own tenant and synthetic teams. The event failure test throws after an actual insert.

For an existing environment, use a read-only connection and run [the aggregate inspection](../scripts/audits/salary-cap-recovery-readonly.sql). An empty contract table on an imported league provides no evidence of available spending room. Confirm the source and obtain the commissioner's actual terms before using the contract import preview. Never infer terms from displayed defaults or expiration notices.

## If a move looks incomplete

1. Stop retrying the move. Read the current roster, active and replaced contracts, cut schedule, rollover and receipts for every affected year. For trades include the stored execution snapshot.
2. Reconcile annual cap space as the effective cap including recorded rollover, less live salaries and that year's dead money. A scheduled tag starts next season. An extension replaces the prior salary in the current season.
3. If the receipt and balances agree, refresh the client. If a write conflicted, reload ownership and eligibility before retrying. If records disagree, preserve the evidence and rehearse a targeted repair in isolation. Do not replay a whole season or delete history.
4. Require a reviewed target and before/after comparison for any live repair. Verify that replaying it changes nothing.

## Separate follow-up

The draft engine currently attempts startup contract assignment after an auction sale commits. A failed assignment can leave a pick without a contract. Rehearse failure and retry on a disposable draft, require a durable player identity and reconcile the pick and contract together before opening a native startup auction. A signed-in hosted walkthrough and two consecutive season transitions remain separate checks.
