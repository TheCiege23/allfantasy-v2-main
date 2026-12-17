# Draft decisions • D3

## Reading draft results

Open Draft results and select a completed league. Sort Title odds by simulated wins or by gain over the comparison draft. Expand a manager to see the comparison odds and the number of picks with recorded average draft position (ADP). An automatic pick with a recorded explanation has a disclosure in the pick log.

The manager grade still measures roster construction and relative value within the league. The title grade asks how much the team's draft-day market strength moved its simulated championship share. Both grades can be useful when they disagree.

## Manager grades and ADP • D3.1

In ordered drafts, subtract the player's ADP from the actual pick number. An ADP 10 player selected at 20 is a +10 steal. An ADP 20 player selected at 10 is a −10 reach. The results, team recap and share card name a steal or reach at three spots or more in either direction. Differences under three spots still count toward totals.

The pick log and report card show raw differences. Manager grades compare each matched pick with the round median, so their totals can differ. Manager grades use a valid recorded ADP first and fall back to available current ADP. Missing ranks carry no value. Auction grades use roster construction because nomination order cannot measure a winning bid.

Opening draft results recalculates grades through the existing read and save path. Previously sent messages, exported images and historical recap artifacts remain as originally issued. The title model still uses draft-day data alone.

## What the simulation assumes

- The model reads the recorded ADP at the time of each pick. It never looks up current ADP or uses later player performance. Each player contributes `1 / sqrt(1 + ADP / teamCount)`. This gives early picks more weight and compresses differences late in a draft.
- For snake and linear drafts, assign the known players in ADP order to the same pick owners for comparison. Preserve keeper locks. Check round and seat against the draft's reversal settings. Leave missing ranks at their slot's weight on both sides.
- For auctions, compare with equal shares. Nomination order says nothing about price. Replay winning bids in order, checking the budget and a minimum dollar for each remaining slot. Unknown ranks receive the weight of the draft midpoint.
- Require a complete, balanced board, a known playoff field, at least 80% recorded ADP on **each** roster and complete first-round ADP for ordered picks. A missing rank limits confidence. Complete coverage earns moderate confidence at most. Unsupported formats, incomplete locks and invalid prices produce an explanation.
- Normalize average team strength to 100. The shared season simulator plays a round robin and standard playoffs with weekly standard deviation 20. Use 4,096 iterations and the same random seed for both scenarios. Teams with equal strength share their mean estimate.
- Gain is the difference in championship share in percentage points. The existing letter scale receives `clamp(66 + 24 × gain × teamCount / 100, 0, 100)`. Matching the baseline earns a B. The title estimate is stored in the existing grade breakdown. No schema migration is needed.

These are provisional scenarios. Injuries, weekly lineup decisions, actual schedules, keeper acquisition history and in-season moves are outside the model. Check calibration on completed seasons by sport and format before interpreting the percentages as real-world likelihoods.

## Pick swaps

For a priced one-for-one swap, the draft room shows the send and receive picks in round and overall order, their existing league values and the difference between the displayed values. The table uses the same grade as the trade review. Rookie, combined and remaining-board prices are labeled separately. An unpriced swap has no table. A legacy grade without slot metadata keeps its summary.

## Verification

Run the D3 tests under `__tests__/draft` along with the trade review, starter guard, auction, keeper placement and draft replay suites. Check the draft picker, results, expanded manager, gain sort, auto-pick explanation and trade review in both themes. Inspect long names and narrow screens.

Two anonymized draft replays covered 68 NHL picks (68 ranked) and 120 NFL picks (112 ranked). The NHL replay had moderate coverage confidence and the NFL replay limited confidence. These checks exercise order and input handling. They supply no evidence of outcome accuracy. Auction and keeper scenarios use isolated fixtures. No draft order, lottery seed, live pick, CPU strategy or scoring job changes are required.
