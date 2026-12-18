# Private forecast review

The existing NFL stats import checks `forecast_accuracy:<season>` on its daily non-game-day run when at least 45 seconds remain. Version 2 refreshes after six days and keeps the aggregate record for five years. Explicit week imports and dry runs skip grading. The cron returns only the season, version, timestamp and number of cohorts. No player, league, roster, trade or user IDs enter the report.

## Reproduce

From the repository root with the intended database configured, choose a new private output path outside the repository. The first command reads the stored report. The second recalculates from current inputs without writing to the database. Both embed the landing fonts and theme for offline use.

```sh
node --conditions=react-server --import tsx scripts/forecast-accuracy-report.ts 2026 /private/stored.html
node --conditions=react-server --import tsx scripts/forecast-accuracy-report.ts 2026 /private/preview.html --preview
```

The stored version is the repeatable record. A fresh preview can differ after a correction, an import or another week. Review the evidence before publication. The study never changes live forecasts, trade letters or player projections.

## Reading the report

- Each probability cohort is a sport, outcome, model and league format. Lower Brier score means less squared probability error. Calibration rows compare observed frequency with mean stated probability in ten-point bands. The last band includes 100%. Unequal cohorts and repeated observations from the same league limit comparisons.
- Weekly matchups use reciprocal snapshots from the same model taken before first regular-season kickoff. A finished week, matching opponents and matching scores are required. Exclude ties and multiple games in a week. Count each pair once. The favorite is compared with a 50% baseline. Point MAE counts both team projections. A true 50% tie in the forecast uses fixed roster order.
- Playoff forecasts use complete league fields with all expected regular-season games, including median games. Skip unsupported formats, divisions and an unresolved tie across the cut. Rank by wins plus half-ties, then points. The chance baseline is playoff places divided by field size. Only forecasts preceding the final regular week and saved before the next kickoff qualify. Older unversioned rows can have a stale generation timestamp after an overwrite. Treat them as provisional. New writes tag the formula and refresh the timestamp.
- Season Outlook titles need a confirmed champion linked to a team. Use the last complete field saved before the playoffs, with probabilities summing to one within rounding tolerance. The baseline is one winner per field. Missing results are withheld.
- Trade direction uses the first receipt per linked trade and the first saved view of each unlinked scenario by input hash within its league. Only NFL redraft player swaps with a full following week qualify. For completed deals require a receipt before acceptance. Compare the two bundles in that first week using recorded PPR points. Missing lines and overlapping identities are excluded. A/B predict a positive difference and D/F a negative one. C and ties are neutral. A letter is not a numeric probability. No Brier score is inferred from it. Rates require at least 20 decided completed trades per letter and policy. Scenarios never contribute to those rates.
- Coverage counts include other sports and formats. Their schedule periods, title rules and long-term trade outcomes need separate validation. The NFL calendar is not used for them.
