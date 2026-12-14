# Phase 1 data foundation

## Reading inputs

- Use [liveLeagueInputs](../lib/core/data/liveLeagueInputs.ts) for a **current** member-scoped view. It uses the existing league access check and returns the normalized rules, team count, roster membership, remaining FAAB, available waiver priorities and schedule references. Imported roster IDs, AF roster IDs and redraft IDs remain distinct. Supply a complete eligible pool from the league's own sport and platform to compute available players. Missing, empty or inconsistent rosters yield unknown availability.
- Use [loadImportAt](../lib/core/data/archive.ts) for **historical source evidence**. It requires the importing owner, exact league and season, and an explicit cutoff. The audit row must have completed by that cutoff. Never supply today's roster, projections or ID map when it returns null. A missing archive, a deleted league, a joined copy, a failed attempt or an invalid rules fingerprint cannot establish historical evidence.
- The source rules at ingestion and effective live rules describe different points in the lifecycle. Compare each version within its own representation. The import fingerprint preserves provider modifiers, including position-specific stat weights. The live context fingerprint uses normalized rules, lineup, team count, format, playoffs and budget. The settings editor records before and after snapshots of member-readable rules. League type confirmations are recorded with the season. The replay returns the latest applicable confirmation and subsequent settings patch separately. Resolve any disagreement before grading.
- Both canonical import paths store version 1 snapshots in the successful ImportRunAttempt summary. The original summary is kept. No migration, backfill or new scheduled provider traffic is required. Observations are scoped to league use. An import does not grant consent to publish aggregate statistics. Explicitly exclude this data from aggregate products.
- Only the platform's reported draft and transaction history is included. Preserve source IDs, status, FAAB, dates and assets. Never treat an offered trade as settled. Missing pick timestamps stay unknown. A draft start only dates the draft. Changes to a provider's old history become visible at the later observation. Snapshots cannot reconstruct changes between reads.

## Player identity

The [shared resolver](../lib/shared-services/player-identity/PlayerIdentityResolver.ts) groups reads by provider and sport. Its result is direct, provisional or unresolved. Only a unique direct registry identity is pinned in an imported snapshot. Name hints can help the preview, but cannot turn a catalog hit or a tie into a canonical join. Unverified IDs from actual imports go to the existing player ID review queue. Review candidates before linking. Run [the coverage query](../scripts/phase1-identity-coverage.sql) read-only and inspect each platform. It counts distinct IDs per roster in the listed arrays, including team units, and reports empty or other shapes separately. Missing direct namespaces are reported as unmapped. It excludes the synthetic ADP seed platform.

| Source | Registry column or limitation |
|---|---|
| NFL and NBA Sleeper | Separate sleeperId and sleeperNbaId |
| ESPN, MFL, Fantrax, Fleaflicker | espnId, mflId, fantraxId, fleaflickerId, scoped by sport |
| Yahoo | Name evidence and review, no authoritative registry column |
| League Tycoon | No connected importer in the registry of supported platforms |
| Native AllFantasy | Use stored roster sections. Do not guess a provider from a numeric ID. |

## Feed contracts and timing

[DataFeeds](../lib/core/data/feeds.ts) separates player, game, stat, projection, injury, depth and news reads. Supply a feed method for each capability a provider supports. The default adapters read the existing source-tagged Postgres tables. Use matching ID spaces across feeds. [Event history](../lib/core/data/eventTimeline.ts) reads recorded status transitions plus observations still available at the cutoff. It retains source URLs where supplied. A depth chart observation is not proof of when a coaching decision occurred. The reads are bounded to 200 statuses and 100 news items.

The NFL import reader pairs Sleeper component projections with the same players' finalized earlier weekly scores. A projection total, ADP field or future result is never a component. The spread is the sample standard deviation of observed prior performances with the same stat. Missing observations remain missing and fewer than two produce null spread. This is not a calibrated forecast error. No new model is trained here. Use a verified regular-season week (1–18). Imports with no current week, no verified IDs, over 600 IDs or unavailable evidence have a null projection block. An empty list means the query produced no eligible rows.

The live ADP board carries its database insertion date and provider count. Different IDs sharing a normalized name block a name-only lookup. The board period is not the NFL matchup week. A database write date cannot establish when a vendor measured a price. Keep historical CSVs dated and separate.

## Verification

Run `npx vitest run __tests__/core-data __tests__/import-run-attempts.test.ts __tests__/import/import-league-type-picker.test.tsx __tests__/adp-live-fallback.test.ts`. Before relying on a roster for simulation, verify actual coverage, complete settings, the selected starting slots and source consent. Rehearse a provider refresh and a commissioner correction on staging. Check that an earlier cutoff still returns the earlier data and that a non-owner cannot access the archive. Existing sync paths outside the canonical import service and individual specialty editors need separate history verification.

## Phase 1.1 validation

- [Import matching](../lib/core/data/importIdentity.ts) verifies NFL defenses against the club's NFL registry row. ESPN needs a recognized defense ID. Fleaflicker needs consistent club and position evidence. For a pasted Yahoo roster the existing importer first declares eligible Sleeper IDs. The archive rechecks the declared athlete's name, club and position and retains the original input ID. A raw Yahoo number never becomes a Sleeper ID. Competing source IDs stay under review.
- Report direct-column and import-time coverage separately. The [strict coverage audit](../scripts/phase1-identity-coverage.sql) intentionally excludes these derived matches. To measure refresh coverage, normalize the provider data and run the same scoped matching used for capture. Never replace stored membership arrays from an identity report.
- A Fleaflicker NFL lineup must reconcile to the starter and bench counts from the same provider response. The rules-only path distinguishes active seats from injured reserve and taxi. Provider-specific slots that the lineup editor cannot represent still require review.
- The [NBA label rehearsal](../scripts/rehearse-sleeper-nba-labels.sql) is a read-only query. It builds JSON copies only for labels matching a football record with the same ID. A fresh unique basketball label is required. All three failure counts should be zero. Repeat before considering any repair because normal refreshes can change the number of affected rows. A separate correction would need current-source checks, before-images and a guard against concurrent edits.
- The [local import test](../__tests__/integration/import-archive-local.integration.test.ts) requires a disposable PostgreSQL database named `phase11_test` on `127.0.0.1` with the repo schema. It writes synthetic data. Set TEST_DATABASE_URL, DATABASE_URL and DIRECT_URL to that local URL, and PHASE11_LOCAL_DB to 1 for this run. Run `npx vitest run __tests__/integration/import-archive-local.integration.test.ts`. This exercises owner confirmation, queue persistence, re-import, replay and season isolation through the real persistence service.
- [League Tycoon](https://leaguetycoon.com/features/league-import/) documents migration into its platform. An outbound provider contract has not been verified. Keep it out of the supported importer list until an authorized export or documented endpoint can be tested for team IDs, player IDs, salaries, contract years, cap rules and future picks.
