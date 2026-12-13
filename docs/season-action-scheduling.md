# Scheduling season actions

A native league owner can schedule one action from the league tab in a Devy or salary cap league. Choose a local date and time. Refresh the list to see the result or cancel a pending action. Devy expiration is off unless the owner explicitly checks the box and the league enables it. No job is created simply because the league exists.

## Worker and receipts

The hourly season-week-roll handler checks up to ten due AutomationJob rows of type `commissioner_season_action`. Dry runs skip the queue. A conditional claim prevents overlapping workers from running the same action. A claim older than 30 minutes can be recovered. Ordinary execution errors retry on a later pass, with review after three failed attempts. Missing evidence, a paused league or changed ownership requires review immediately. Look at the job error before submitting a replacement. A cancelled or review job can be rescheduled under its original key. A completed action cannot be replayed through this endpoint.

The completed job contains the action and result. A commissioner-visible league event references its job ID. Roster moves and Royal standings commit with the job in one serializable transaction. Cap and Devy services retain separate transactional receipts and can run again safely after an interrupted outer write.

## Owner API

Use the signed-in owner's session at `/api/leagues/{leagueId}/specialty-automation/schedule`. GET returns the latest 50 jobs. DELETE with the job ID in the `id` query parameter cancels a scheduled job. POST takes an ISO timestamp with a time zone and one explicit action. The server checks head commissioner permission, native ownership, season, pause state and format. The worker rechecks scope when the action is due.

```json
{
  "scheduledFor": "2027-01-12T10:00:00-05:00",
  "action": { "kind": "devy_sync", "season": 2026, "expireRights": false }
}
```

| Action | Fields in addition to kind and season | Valid outcome |
|---|---|---|
| devy_sync | expireRights, a required boolean | Reconcile declared and drafted rights once per UTC day. Never auto-promote |
| cap_expiration | None | Process contracts already expired in the closing year. Renewal remains responsible for roster release |
| cap_rollover | None | Carry unused space into the next year when enabled |
| cap_advance | None | Advance contract years to season plus one |

Use the closing season for each cap action. Finalize the season first. Schedule the three phases in order at separate times and verify each receipt. A request made before finalization goes to review. These jobs do not renew the league.

## Specialty actions on the league tab

Open **Schedule season actions** as the native league owner. Opening the panel fetches choices for the displayed season. Refresh after changing a roster or finalizing another league. Changes to rule inputs clear the confirmation. Choose a future local time, confirm the rule and select **Schedule once**. Check the receipt after the first hourly run. Owners can still cancel pending jobs if there are no eligible choices.

- In King of the Hill choose the regular week being settled. Week one establishes the initial holder.
- In Vampire select the week and which team is the Vampire. Check both names and choose the players to give and receive. The opponent comes from the matchup. Only unlocked players outside protected slots and matching positions can be selected.
- In Royal the home league stays selected. Choose completed leagues for the same season and give each a weight. The worker verifies the final archives and manager list before awarding points.

The schedule endpoint accepts GET with a season query for owner choices. The optional GET query `check=week` powers **Check season progress**. Both responses are private and uncached. Scheduling in the past is refused.

## Specialty action rules

The following actions require explicit owner configuration. There is no automatic enrollment, default swap target or inferred tiebreaker. Use redraft roster IDs and the exact player IDs in the scoring roster.

- `crown_release` takes a regular-season week and rule `top_three_to_waivers`. The season must be active at that week or the following week. The ten-point crown defense calculation determines whether the holder lost. The release uses the losing team's three highest finalized individual scores, including the bench. The native weekly box must reconcile with the starting total, the current roster must match and a drop hold must be configured. A tie across the third and fourth spots requires review. The action creates ordinary waiver holds and does not change matchup totals.
- `vampire_swap` takes week, vampireRosterId, opponentRosterId, givePlayerId, takePlayerId and rule `same_position_on_win`. It runs only for an explicit Vampire league. A final head-to-head win and two matching, unlocked positions are required. A tie or loss completes without transferring anyone. Pirate claims remain independent.
- `royal_standings` takes rule `weighted_finish` and a legs array of two to seven objects with leagueId and integer weight from 1 to 100. Include the home Royal league. Each sport must have a completed native season under the same owner and a full archived ranking of the same managers. Each manager receives weight times (field size plus one minus finish rank). Tied totals require review. The job result contains the ranking. It does not issue payments or rewrite a sport's champion.

## Read-only season review

On the league tab choose **Check season progress**. The check runs only on demand. It compares active scoring rosters against linked roster data, reports current NFL starter gaps and counts unfinished regular head-to-head games. For open college basketball weeks it uses the same stored schedule window as the week finalizer. Missing provider data is inconclusive. Current assignments cannot establish a past lineup.

Combined Survivor Guillotine uses its own calendar. In hosted mode verify the last ceremony, active team count and the scheduled start before opening the next period. The check cannot reveal hidden ceremony results, commit an elimination or advance a period.

## Operational checks

- Separate regular and postseason roll passes leave combined Survivor Guillotine leagues to their own period calendar. Check hosted ceremonies, source freshness and commissioner settings before advancing a held period.
- A standard roster readiness hold requires checking both native roster representations and lineup history. Never backfill a historical starting lineup from current bench positions.
- NFL draft cache keys include the league's season and scoring settings. Verify coverage on newly built pools. A projected eligibility count from older snapshots is not a post-release result.
- Run `npx vitest run __tests__/league-week-check.test.tsx __tests__/season-action-specialty-forms.test.tsx __tests__/specialty-automation-season-actions.test.ts __tests__/season-action-schedule.test.tsx __tests__/season-action-schedule-route.test.ts` for the scheduling controls and deadline tests. The separate `__tests__/season-week/season-actions.integration.test.ts` needs the Prisma schema and default tenant in disposable loopback PostgreSQL named `season_actions`. Point SEASON_ACTIONS_DATABASE_URL, DATABASE_URL and DIRECT_URL at that same local database. The suite persists synthetic records.

## Verifying a worker release

Look up the active **worker** deployment and its full Git revision. The web deployment and a branch advance can precede the worker becoming healthy. After two scheduled score runs and the next hourly roll, run [the read-only recovery checks](../scripts/check-season-recovery.sql). The last two queries cover the December 2026 NFL incident. Adjust their season and week for other investigations.

- Compare every returned release SHA with the active worker. Older deployments without a marker read as unversioned. Mixed revisions, missing jobs and stale runs cannot establish recovery.
- Review score status, Zombie attempts and failures, actual settlement state, Survivor activity and the provider's weekly snapshots. A changed count of zero can mean an unchanged snapshot. Waiting for kickoff and skipping a busy lease do not count as fresh data. Child jobs own the counts so the parent does not double them.
- Check usage over a full day after the rollout. Compare similar traffic and game windows. Count uncached calls across all Sleeper endpoints before interpreting a weekly feed failure as a provider outage.
- For a new live NFL draft with missing player IDs, first lineup construction can now use unique registry matches for name, position and team. It leaves the source pick unchanged and respects existing lineup guards. A completed draft with an empty lineup still needs independent evidence. Rehearse ID and roster ownership reconciliation separately from historical starter selection.
