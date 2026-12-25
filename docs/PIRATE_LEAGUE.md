# Pirate League

Pirate League is a native weekly head-to-head format for NFL, NBA, MLB, NHL, NCAA Football, NCAA Basketball, and Soccer. Pirate Redraft shares the standard weekly points season. Pirate Keeper retains eligible players through the keeper offseason. Pirate Best Ball scores an optimized head-to-head lineup. The Pirate Deck adds protection locks and player claims. Commissioners set the protection count (2–5 for new settings, default 3), winner selection time (default 24 hours), claim response time (default 24 hours), roster overflow grace (default 24 hours), and whether claims continue in the playoffs.

## Weekly rules

1. Before the first game of a scoring period, a manager may protect up to the league limit from any roster slot, including bench and IR. Fewer locks remain valid; unused slots expire at the first game. A manager who saves nothing keeps last period's locks when the league's **Keep last week's locks** rule is on. New leagues start with it on. Leagues created before December 2026 keep it off until the commissioner turns it on. Locks carry over only after the new period locks, so a manager can always choose first. A saved empty choice is respected. Players who left the roster, or arrived after the lock, are not carried.
2. The first scheduled game locks that period's declarations. Oversized or late changes are rejected and the last valid declaration stays locked. Repeating an identical saved declaration after lock leaves it unchanged.
3. The default permits equal exchanges of protected players once games begin. Commissioners can also allow normal trading or disable voluntary trading. Claim reservations apply to roster changes. The trade guard runs at proposal and settlement.
4. A final, non-tied head-to-head matchup gives its winner one claim against the loser. Pre-league backfills never authorize steals. The winner selects one unprotected player and may optionally offer one of their own players in return.
5. In after-matchup mode the winner selects within the configured window (24 hours by default) or passes. An unanswered selection expires as a pass, and the commissioner can reopen it (see **Reopen a missed steal**). In advance mode a private ranking resolves to the first eligible player after the result. The loser may accept or counter with a requested return player. The winner may accept or decline the counter. The winner's claim remains valid if a counter is declined or unanswered. When the response deadline arrives, a pending offer goes with the steal unless the league requires consent or the offered player has left. An unanswered counter settles one-way. Active protections prevent counter requests and are checked again at acceptance. A winner may voluntarily offer a player.

   A known next kickoff allows a bench transfer even after lock. The outgoing membership closes at the instant the new one begins. Earlier game locks stay with the original roster, including keepers. On a daily scoring day with no known game time, the original team keeps that day. If the required next schedule is missing, the agreed return is saved and score sync retries the queued transfer after 15 minutes.
6. Claims do not run in playoffs unless the commissioner enables them. A tie does not create a claim.

   Switched on before the first playoff game, they cover every round. Switched on later, they start with the next round nobody has begun. Locks are closed while playoff steals are off, so finished rounds and the round being played award nothing. The server works out that round when the rule is saved and stores it as `playoffClaimsFrom` with its season. If no round is left, steals begin next season. Switching the rule off and on again works the start out afresh. A steal already awarded stays.

   In the playoffs, locks for the next round open as soon as every game in the current round is final. In a round longer than one week, the next week's locks open once the current week's scores are final. A best-of series pays the team that won the series, using locks from the week it was decided.

### Reopen a missed steal

When a winner runs out of time, the claim closes and appears under **Missed steals** on the commissioner's Pirate Deck. The winner sees it there too, without the button. **Reopen this steal** needs a reason. It gives the winner a new pick window of the league's usual length. When the next scoring period is close the window is shorter, but a league's window is never cut below two hours. Both managers are notified, and the reason is written to the transaction ledger.

The winner picks a reopened steal by hand, including in advance mode, and may take any player who was on the losing roster at that week's lock, was not protected, is still on that roster and is not already part of another steal.

Reopening is refused when:

- the winner chose to pass, or a steal limit closed the claim
- the final score no longer names that winner
- the winner has since used every steal the league allows
- nobody is left who can be taken
- the season is complete, or steals ended with the regular season. A steal from the last regular-season week can still be reopened until three hours before the first playoff game. When the commissioner lets steals continue in the playoffs, this cutoff does not apply. While playoff steals wait for their first round, reopening waits too.

### Verify and recover a claim

Run [the read-only diagnostic](../scripts/audits/pirate-claims-readonly.sql) before and after the next scheduled score sync. It returns aggregate historical counts. An empty population offers no evidence of live settlement. An elapsed grace window alone does not prove a team is still over its limit.

1. Compare the original final score, matchup, winner, losing roster at lock and protection set. Review the lineup ruling ledger. Excusing a forfeiture that restores the target clears the selection and both proposals. Require a fresh pick.
2. For a pending or countered claim, check the response deadline, consent setting and current ownership. An old Deck response should be refreshed after a different decision. A queued claim keeps its saved return. Verify schedule availability and the retry time before using **Retry overdue transfer**. A commissioner can void an unresolved claim with a recorded reason.
3. Confirm one claim and one loss entry, matching native and mirrored rosters, bench arrivals and unchanged scoring ownership at past locks. Recheck after a second cycle. Do not retry a completed claim. Investigate duplicate or partial receipts before considering reversal. A corrected winner requires the score correction workflow.
4. During overflow, a free-agent add or waiver must finish within the roster limit. A batch can count only distinct active drops. Never choose a drop on the manager's behalf.

The isolated regression suites are in `__tests__/pirate/claim-recovery.test.ts`, `__tests__/pirate/roster-recovery.test.ts`, `__tests__/pirate/autopilot.test.ts` and `__tests__/pirate/pirate-full-season.test.ts`. In-memory fixtures do not exercise database transaction rollback or live push delivery.

### Legal-lineup protection rule

A losing manager forfeits every protection for that scoring period if they leave a required starting slot empty or start a player who is out, on IR, or otherwise inactive **and could have fielded a legal active player**. An eligible active replacement on the bench or available to add from waivers before the relevant lineup lock means the manager had a way to fix the lineup. If no such replacement existed on either the roster or waivers, the protections remain in force. For NFL, evaluate each required starting slot against the player's game-week availability and the slot's lock; the equivalent sport-specific lineup lock applies to NBA, MLB, and NHL. Missing injury, schedule, or historical waiver evidence must not automatically void protections; surface the case for commissioner review with the evidence and a recorded reason.

The Pirate claim engine now enforces a commissioner ruling on open claims. The commissioner sees current roster flags, checks the actual lineup and available replacements at the relevant lock, and records a reason for either forfeiting or keeping protections. A forfeiture voids the losing roster's protected set for that period while retaining the original player IDs so an excused ruling can restore them. Every ruling is recorded in the redraft transaction ledger and shown on the claim board. Other void reasons, such as a late lock change, are never cleared by an excused lineup ruling. If a player was already selected and becomes protected again, the open claim returns to winner selection with a fresh selection window. A claim that is processing or transferred needs separate commissioner resolution.

The shared evaluator checks every required starter slot and uses distinct-player matching to determine whether a complete legal lineup could have been fielded. Locked starters occupy their exact slots, including inactive starters who cannot be removed after their game starts. It supports NFL, NBA, MLB, and NHL and counts waiver players only when an add before that player's lineup lock is certified.

The scheduled score-sync now captures immutable snapshots on both sides of each lineup lock, within seven minutes of the game start. This pass runs before the slower automation bridges and includes every active native Pirate season, independently of the rotating scoring batch. The existing redraft transaction ledger stores the roster, exact saved starter positions, injury reports and ingestion freshness, team game starts, roster settings fingerprint, waiver state, and verified pickup candidates. Deterministic record IDs prevent duplicate snapshots on repeated or concurrent ticks; no database migration is needed.

Version 2 capture uses a separate `lineup-evidence-v2` coverage marker: every configured provider must answer cleanly and every returned report must be stored. It requires success within 30 minutes and no newer failed check. Every report matching a rostered player or proposed pickup must then have a known, current status, and the providers must agree on whether that player can start. Unknown reports for unrelated players do not block a complete roster's proof. Missing, skipped, stale, conflicting, or ambiguous relevant reports keep protections for review. The older strict parsed-feed marker remains separate, and version 1 snapshots cannot trigger new automatic forfeitures. Injury reports are not filtered by their expected return week.

Each injury claim also follows the existing sport-specific report-age policy; re-fetching an old OUT report does not make it current. Season-scale designations such as IR remain relevant while reported. Primary-position mismatches and extra-starter findings require commissioner verification, including secondary-position eligibility, rather than certifying an automatic penalty from incomplete position data.

Automatic forfeiture applies only after a final losing matchup and complete evidence. A weekly lineup can qualify when an inactive starter was frozen at its game lock, or an empty slot remained at the last recorded lock. The final saved lineup must still confirm the captured violation. Full active replacements must exist for every required starter; players whose own games start later require an activity snapshot at their own game lock. A commissioner ruling for the roster and period takes precedence across repeated ticks and replacement claims after score corrections. Each automatic ruling records its evidence IDs and preserves the original protected player IDs for commissioner restoration.

Waiver proof supports **one immediate pickup, with at most one specified unlocked bench drop**, enough by itself to complete the legal lineup. Matching removes that exact drop before proving the full lineup and never combines separate add-and-drop plans. A bounded search checks up to eight useful options through the actual lifecycle, roster, waiver-window, hold, pending-claim, weekly drop limit, undroppable, and transaction gates. A competitive waiver claim is not a guaranteed acquisition. The pickup must remain available across lock with known game-time activity. The Deck names the verified drop option; collecting evidence makes no roster move. An incomplete pool never automatically proves that no replacement existed.

Missing snapshots, stale or failed injury ingestion, unresolved identities, changed roster/settings evidence, commissioner roster locks, emergency unlocks, reserve/taxi activations, drops from other sections or locked players, several combined pickups, and opt-in daily lineup cases remain commissioner reviews. Protections remain in effect while these cases are unresolved. The Pirate Deck shows captured evidence and automatic rulings; when no captured evidence exists, current roster flags remain explicitly provisional. Daily-mode snapshots are recorded for NBA, MLB, and NHL, but automatic daily rulings remain off pending validation of scoring-day exceptions and off-day lineup semantics.

The claim is recorded and the roster change is applied transactionally to the native redraft roster and its legacy roster mirror. A five-second visual celebrates completed claims. If the game schedule or season is missing, the protection edit path refuses to guess a lock time.

Commissioners can select for a winner whose pick is still open, reopen a missed steal, void a disputed open claim with a reason, retry an overdue transfer, or reverse a completed steal after a finalized score correction changes the winner. Reversal checks that the stolen and exchanged players remain on the expected rosters, moves them back transactionally, records the commissioner and reason on the claim and transaction ledger, and creates a claim for the corrected winner. A roster conflict requires manual resolution.

When the league's **Undo a steal when a scoring correction changes who won** rule is on, score sync makes the same reversal itself. It acts only between periods, only on a final matchup with both scores present, and only when every moved player is still where the steal put them. Anything else stays with the commissioner. Both managers are notified. New leagues start with this on. Earlier leagues keep it off until the commissioner turns it on.

A one-way steal can put the winner over the roster limit. The manager has a 24-hour grace period by default to choose a drop. The Pirate Deck shows the deadline, ordinary acquisitions are blocked while the roster is full, and a reminder is sent if overflow remains after grace. The system never picks a drop.

Push and in-app reminders use the durable notification outbox before protection lock, when a claim is created or selected, and two hours before a response deadline. The relay rechecks claim state before delivery so a settled claim does not produce a stale reminder.

## Player context

The Pirate Deck shows player headshots and club crests beside protections, ranked picks, claims, exchanges, and recent transfers. The claim picker uses the claim's recorded scoring period. The protection and advance-pick views use the previous period. Stored box scores include bench and IR players when available. Fantasy points come from finalized league scoring. Missing photos show initials, and missing scores stay blank.

## League size and draft setup

| Sport | Recommended range | Default |
| --- | --- | --- |
| NFL | 8–16 | 14 |
| NBA | 8–14 | 12 |
| MLB | 10–16 | 14 |
| NHL | 8–16 | 14 |
| NCAA Football | 10–16 | 14 |
| NCAA Basketball | 10–16 | 14 |
| Soccer | 8–14 | 12 |

Pirate Redraft, Best Ball, and Keeper support Snake and Auction drafts, plus Offline and Auto modes. Managers can trade picks with each other in the draft room, one pick for one pick, while the draft is running. It is on in a new Pirate Redraft or Pirate Keeper league. It starts off in Pirate Best Ball, like every Best Ball draft, and in a league with voluntary trading disabled. The commissioner switches it under **Trade Rules** in League Settings or in the draft room's settings. A pick that holds a keeper cannot be traded. Trades on the Trades screen never include picks. Commissioners can switch the Pirate variant before the first draft starts. Pirate Keeper can disallow keeping players the current team acquired by stealing.

## Competitive balance and commissioner tools

- The protection default is three. Equal exchanges of protected players are allowed during active play under the default trade policy. Open trading and trading disabled are also available in league settings.
- Optional recovery protection grants one extra lock, up to five total, in the first scoring period that was open when an opposing team completed a steal.
- The AF Commissioner plan adds three optional rules that keep teams even. All are off by default.
  - Most steals per team in a season (0–20, 0 means no limit).
  - A wait before robbing the same team again (0–10 weeks).
  - From week 4, one more lock for the bottom third of the standings and one fewer for the top third, always between two and five.

  A win that a limit blocks is recorded as passed with the reason. A commissioner selection overrides the limits. Turning these rules off never needs the plan.
- The weekly checklist counts teams still over the roster limit after their time to drop someone has run out. The system never picks the drop.
- Trade notes and Chimmy read the league's own lock count and saved locks. Lock suggestions use finished league scores only.
- The AF Commissioner plan adds odd playoff fields with byes, a parity report, a protection-count preview, and opt-in weekly claim summaries.
- Commissioner Hub tracks protection participation, open and overdue claims, and disputes. League Home shows a manager's current action and the last recorded champion when season history is available.

## Staging validation and next release steps

The four Pirate migrations were applied to the verified separate staging database. `scripts/test-pirate-staging-lifecycle.ts` creates isolated NFL, NBA, MLB, and NHL fixtures and exercises protection locks, final matchups, counteroffers, unanswered transfers, overflow, repeated score correction reversals, selection expiry, playoff claims, and playoff score correction recovery. Results are in `docs/pirate-validation/staging-lifecycle.json`.

`scripts/test-pirate-mobile-component.cjs` checks the real Pirate Deck component at Pixel 7 and iPhone 13 viewport sizes with Playwright Chromium. Both passed touch interaction and horizontal overflow checks. An iPhone 13 WebKit viewport run also passed. These are browser emulations. The commissioner separately confirmed physical iPhone Home Screen push, league creation, and persisted rules; physical Android testing remains pending.

Before a production migration, run the full staging web app on physical Android and iOS devices and verify real push delivery. The commissioner confirmed the 24-hour winner selection and 24-hour overflow grace defaults.

The current production preflight, remaining gates, and ordered release steps are recorded in `docs/pirate-validation/release-readiness.md`.

`scripts/test-pirate-lineup-staging.ts` exercises synthetic lock snapshots through real automatic claim rulings on the verified separate staging database for all four sports. It checks forfeiture, unchanged locks when evidence is missing, evidence-linked audit records, commissioner restoration, reopened selection, and repeated-tick precedence. The runner removes only the fixture leagues, users, and schedule rows it creates. Its report is `docs/pirate-validation/lineup-evidence-staging.json`.

The lifecycle runner also checks a verified single bench-drop option and confirms it does not execute an acquisition. `scripts/test-pirate-capture-staging.ts` tests the actual capture pipeline across a real clock boundary with synthetic NFL fixtures and a fresh live-provider coverage marker. Its separate report is `docs/pirate-validation/capture-rehearsal-staging.json`; this does not replace a real NFL scoring-period rehearsal.

`PIRATE_STAGE_LIVE_DATA=1` explicitly enables the notification-free `scripts/prepare-pirate-live-rehearsal.ts` provider import, with strict separation from the production database. It uses only authorized Rolling Insights configuration, writes schedule caches and injury reports to isolated staging, and records bounded counts without provider diagnostics or credentials. See `live-rehearsal-readiness.json`. These checks are one-time preparation; unattended staging rehearsal still needs scheduled data refresh, scoring, and capture jobs before observing a complete live period.
