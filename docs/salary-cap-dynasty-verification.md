# Salary cap dynasty implementation and verification

Base commit `6571b217ccae80c2c3fc906b3d2962c27b564e6c`. The original audit referenced an earlier revision. This is a local candidate for staging. No production migrations or deployments were performed.

## Coverage by workflow

| Area | Implementation | Verification still needed |
| --- | --- | --- |
| 1. Format and creation | Native salary cap uses dynasty identity, a startup auction and rookie calendar. Generic changes have additional guards. | Exercise every import, clone, legacy and commissioner path through an authenticated session. Reconcile any existing conflicting flags. |
| 2. Dynasty conversion | Commissioner preview, version check, explicit per-player terms, serializable commit, ownership and budget checks, event snapshot. | Test actual permissions and concurrent edits in a browser. The route test stubs the signed-in commissioner. A self-service undo is absent. |
| 3. Commissioner rules | Change growth, terms, retention limits, deadline and future draft rules. Validate team ledgers and future pick costs at save. | Test deadline handling across time zones, preview effects before save and check schedule-driven enforcement. The allowance applies to retention. It does not authorize spending above the cap. |
| 4. Draft contracts | Record the pick and contract together. Handle commissioner changes and auction recovery. Use slot pricing for ordered rookies and price bands for auction rookies. | Verify live rooms, simultaneous managers, timers, custom scales and full undo/replay under each order. |
| 5. Rosters and trades | Check costs by season, current practice squad discounts, cuts, future pick ownership, waiver commitments and cap adjustments. | Compare every quote with settlement across conditional rights, custom price tables, and a partially completed draft. |
| 6. Scoring and playoffs | Simulate weekly points and exercise shared seeded bracket generation, incomplete-round rejection, advancement and champion calculation. | Real stat ingestion, daily locks, stat corrections, byes, division ties, reseeding, categories and saved champion history remain outside this run. |
| 7. Renewal | Exercise expiry, carry and repeat renewal. Add activation checks and prevent the automatic skip of a required rookie draft. | Run the actual scheduled jobs through lottery, opening, selection, close and next season activation. |
| 8. Home, Chimmy and OS | Surface reserve estimates on the league home and in context, pass before/after costs to trade advice and add commissioner read data. | Test live Chimmy responses, OS entry points, keyboard navigation, mobile layout and parity across all screens. |

## Financial assumptions

* Amounts remain integer dollars. Growth compounds from the policy base and floors once. Growth input is in tenths of a percent.
* Standard rookie salaries descend from 6% of base cap toward the minimum on a quadratic curve. Adjacent slots can tie. The second-round term anchors the default 4/3/2/1 bands within configured limits. Rookie auction term bands start at 2.5% and 5% of base cap. Existing bid discount rules may affect the signed charge.
* The reserve estimate uses the first price in each round of active inventory for ordered picks and minimum bids for auctions. It cannot guarantee the ultimate auction cost. It does not fully model locked positions, conditional rights, bespoke scales or every remaining roster vacancy. Existing dead-money and adjustment rules apply. No new automatic fine was added.

## Reproduction and scope

Use a disposable loopback PostgreSQL database named `salary_cap_qa` only. Generate Prisma and initialize the schema including the retention fields. Set the two test flags `RUN_SALARY_CAP_RECOVERY_DB=1` and `RUN_SALARY_CAP_TENDER_DB=1` with DATABASE_URL and DIRECT_URL pointing to that database. The tests enforce database guards. The schema was initialized directly for these checks. Rehearse the migration against a staging copy before release.

Run Vitest from the repository root with one worker. This run was split into batches, with PostCSS plugins disabled for the UI and database batches. No browser styling check is implied.

```sh
npx vitest run --pool threads --maxWorkers 1 --testTimeout 60000 --hookTimeout 60000 __tests__/salary-cap/contract-recovery.db.integration.test.ts __tests__/salary-cap/tenders.db.integration.test.ts __tests__/salary-cap/contractTerms.test.ts __tests__/salary-cap/salaryCapConfigPatch.test.ts __tests__/salary-cap-trade-validation.test.ts __tests__/salary-cap-rookie-contract-write.test.ts __tests__/salary-cap/summary-visibility.test.ts __tests__/salary-cap/chimmy-cap-grounding.test.ts __tests__/salary-cap/contractRulesScreens.test.tsx __tests__/salary-cap/contractRulesRoutes.test.ts __tests__/trade-proposal-cap.test.ts __tests__/salary-cap/financialPolicy.test.ts __tests__/salary-cap-growth-projection.test.ts __tests__/salary-cap/salaryCapWorkspace.test.tsx __tests__/salary-cap-contract-settlement.test.ts
```

The two-season scenario uses four teams, one positive scoring category per sport and generated head-to-head results. Regular season fixtures use NFL 14, NBA 20, NHL 21, MLB 22, NCAAF 11, NCAAB 15 and soccer 34 weeks. The test accumulates standings itself and supplies final scores to two playoff rounds. It calls renewal twice, advances the league year directly and calls the rookie signing service twice to check for duplicates. The scenario tests the scoring math, bracket functions and database-backed contract transitions. It does not drive the weekly worker or play a draft through the client. Draft lifecycle side effects are stubbed. The entire application build and production integrations remain unverified.

Across the separate runs, 213 distinct tests passed in 15 files, including 78 PostgreSQL tests. The auction rollback case passed after moving module loading into suite setup. The future deficit assertion passed on rerun with the precise dollar amount.

## Private staging and replay follow-up, 2026-12-20

Run `npx vitest run --maxWorkers 1 --pool threads __tests__/redraft-season-simulation/salary-cap-two-season.test.ts __tests__/salary-cap/auction-default.test.ts`. The seven replays and the creation validator passed in separate runs. Each sport uses six teams, 2026 and 2027, a high-scoring bench, a week-two correction before finalization, retries, a four-team playoff, championship history, roster carryover and two renewals. The replay checks one persisted salary-cap finalization event per regular matchup. It uses in-memory Prisma, simulated stats and schedules, seeded completed startup drafts, manual season-two activation and stubbed outbound work. NBA, NHL, NCAAB and soccer use explicit 2027 test dates. Real missing schedules still block finalization.

The private Railway worker used isolated Postgres and Redis. On synthetic fixtures, seven rooms started once across repeated scheduler calls. Separate live Chimmy service calls using OS trade context returned $175 available now and $152 next season after the trade for each sport. The latter includes $45 salary and a $13 pick reserve against $210. Temporary AI references were removed. The authenticated loopback test reached league creation with explicit auction, then timed out waiting for the league page.

The staging exercises preceded the final scoring and auction-default changes. Release still requires a successful optimized web deployment, browser coverage for startup and rookie rooms including lottery, authenticated chat, event consumption, actual schedule ingestion, scheduled week and offseason transitions across two seasons, and migration rehearsal. These are distinct from the service and replay results above.
