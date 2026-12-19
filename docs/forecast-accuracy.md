# Private forecast review

The existing NFL stats import checks `forecast_accuracy:<season>` on its daily non-game-day run when at least 45 seconds remain. Version 2 refreshes after six days and keeps the aggregate record for five years. Explicit week imports and dry runs skip grading. The cron returns only the season, version, timestamp and number of cohorts. No player, league, roster, trade or user IDs enter the report.

## Reproduce

From the repository root with the intended database configured, choose a new private output path outside the repository. The first command reads the stored report. The second recalculates from current inputs without writing to the database. The third renders an offline draft from the stored record. All three embed the landing fonts and theme for offline use.

```sh
node --conditions=react-server --import tsx scripts/forecast-accuracy-report.ts 2026 /private/stored.html
node --conditions=react-server --import tsx scripts/forecast-accuracy-report.ts 2026 /private/preview.html --preview
node --conditions=react-server --import tsx scripts/forecast-accuracy-report.ts 2026 /private/draft.html --publication-preview
```

The stored version is the repeatable record. A fresh preview can differ after a correction, an import or another week. Review the evidence before publication. The study never changes live forecasts, trade letters or player projections.

## Reading the report

- Each probability cohort is a sport, outcome, model and league format. Lower Brier score means less squared probability error. Calibration rows compare observed frequency with mean stated probability in ten-point bands. The last band includes 100%. Unequal cohorts and repeated observations from the same league limit comparisons.
- NFL weekly matchups use reciprocal snapshots from the same model taken before first regular-season kickoff. A finished week, matching opponents and matching scores are required. Exclude ties and multiple games in a week. Count each pair once. The favorite is compared with a 50% baseline. Point MAE counts both team projections. A true 50% tie in the forecast uses fixed roster order.
- Playoff forecasts use complete league fields with all expected regular-season games, including median games. Skip unsupported formats, divisions and an unresolved tie across the cut. Rank by wins plus half-ties, then points. The chance baseline is playoff places divided by field size. Only forecasts preceding the final regular week and saved before the next kickoff qualify. Older unversioned rows can have a stale generation timestamp after an overwrite. Treat them as provisional. New writes tag the formula and refresh the timestamp.
- Season Outlook titles need a confirmed champion linked to a team. Use the last complete field saved before the playoffs, with probabilities summing to one within rounding tolerance. The baseline is one winner per field. Missing results are withheld.
- Trade direction uses the first receipt per linked trade and the first saved view of each unlinked scenario by input hash within its league. Only NFL redraft player swaps with a full following week qualify. Require a receipt before acceptance and a completed transfer. For instant processing without an acceptance timestamp, use processing as the acceptance boundary. Use the first full NFL week whose kickoff follows processing, or the saved receipt for unlinked scenarios. Holds, cancellations and reversals stay out. Compare the two bundles in that week using recorded PPR points. Missing lines and overlapping identities are excluded. A/B predict a positive difference and D/F a negative one. C and ties are neutral. A letter is not a numeric probability. No Brier score is inferred from it. Rates require at least 20 decided completed trades per letter and policy. Scenarios never contribute to those rates.
- Fantrax NBA, NHL, MLB, NCAAB, NCAAF and soccer matchup forecasts require a head-to-head points league, a single sport and platform identity, and explicit offset-aware scoring periods. Reject overlapping, duplicated and ambiguous periods. Both projections must precede the period and both score updates must follow its close. Apply the same reciprocal game checks as the NFL. Other formats, unresolved leagues and unsupported outcomes remain inventory only.

## M2.2 review protocol

The 2026 keeper comparison covers NFL weeks 16–18. Both snapshots must have been saved from December 19, 2026 at 00:00 UTC until strictly before the first regular kickoff of their week. Freeze history_normal_v2 and the existing matchup eligibility rules. Compare the weighted favorite Brier score with 0.2500, then inspect per-team mean absolute points error and calibration. Keep results descriptive and report missing weeks. Avoid tuning on these games. A finished week without an eligible pair contributes no sample.

The six-day interval still applies to the original version 2 record. After the next successful refresh the stored report identifies the source, prior timestamp and next eligible time. Verify the scheduled source with the first command after the eligible daily import (06:40 UTC). A live preview cannot prove the scheduled write. The grader refuses to replace a record that would lose previously finished NFL weeks.

The draft is for owner review only. It includes NFL v2 matchup groups of at least 100 games in four supported formats. This is an editorial cutoff, without a claim of statistical significance. It omits internal operations, scenarios, titles, provisional playoff results and small samples. No page is published.

## M2.3 verification

Use the exact UTC timestamp of the original record to check the next scheduled save. This command reads the production cache when configured for production. It never invokes a cron job or writes a grade.

```sh
node --conditions=react-server --import tsx scripts/forecast-accuracy-report.ts 2026 --check-refresh 2026-12-18T04:17:17.123Z
```

- Exit 0 means a scheduled check links that timestamp to a later persisted report. The six-day interval must have elapsed. The command returns anonymized counts and additional finished NFL weeks.
- Exit 2 means verification is pending. `waiting` means the interval is still open. `due` means the report is eligible and the next successful daily import can refresh it. `unverified` means the record changed without a matching scheduled check. Inspect the import result and prior timestamp before drawing conclusions.
- Exit 1 indicates an error such as a missing record, invalid timestamp or contradictory evidence.

The normal daily import runs at 06:40 UTC. For the December 18 baseline the first eligible scheduled attempt is December 24, 2026. A budget-limited import can defer it. Authentication remains mandatory. Only the unparameterized request bearing the standard slow-tier dispatch user agent is attributed to the scheduler. The agent identifies the dispatch path. It cannot identify who started it. Manual refreshes preserve earlier evidence without adding a scheduled check.

The writer compares the baseline within a serializable transaction and reads back the entire aggregate before commit. A mismatch rolls back the change. The same record keeps up to 64 scheduled comparisons, without individual identifiers. A new comparison counts every qualifying forecast in the current replay. A net change can reflect a backfill, a scoring correction or updated eligibility. The title count measures team forecasts. A single champion can settle many forecasts.

The private replay shows the stored and recalculated totals side by side. Pending keeper weeks and finished weeks with no usable scores are shown separately. Require qualifying games in all three reserved weeks before evaluating an adjustment. Compare favorite win frequencies and Brier scores, then test a proposed change on independent games. The offline publication draft excludes refresh details and provisional outcome tracking.

## M2.4 outcome review

The private replay separates historical keeper results, the reserved test, championship forecasts and trade evaluations. It does not change the odds shown to managers. The publication draft excludes these experiments and the internal counts.

### Keeper forecasts

Use the same eligible NFL keeper v2 matchup pairs for both scores. The historical comparison covers weeks 1–14 of 2026. Week 15 had already started at registration. The reserved comparison follows the M2.2 capture window for weeks 16–18. Weeks with no qualifying games stay empty. The two groups remain separate.

For each favorite with probability p, compare the original p with (p + 0.5) / 2. An 80% forecast becomes 65%. This fixed comparison tests overconfidence without fitting coefficients or changing the winner. Square each forecast’s error against its binary result before aggregation. Average by game, using unrounded totals. A smaller Brier score means less error. The 50% baseline is 0.2500. The displayed forecast gap uses the original unrounded favorite frequencies.

Treat earlier results as exploratory. Check the weekly breakdown, paired game counts and all three reserved weeks before drawing conclusions. Keep the live model unchanged until an adjustment also holds up in independent games. Repeated teams and leagues limit independence.

### Championships and trades

For each eligible league whose playoff cutoff has passed, take its last full pre-playoff simulation. Require distinct matching teams, a common computation time and probabilities summing to one within rounding tolerance. Count fields with no linked winner, unmatched winners and matched fields still waiting for a finished playoff opening week separately. Grade only settled fields with exactly one matched winner. The number of winning team outcomes must equal the number of graded leagues.

Each NFL redraft evaluation enters one category. Unlinked scenarios remain separate. A linked evaluation may await processing, lack a verified transfer, lack a following period, await a finished period or have unsupported assets. A qualifying completed deal contributes exactly one missing, neutral or directional result. The minimum sample applies separately to each policy and grade.
