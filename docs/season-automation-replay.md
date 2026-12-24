# Season automation and recovery

The fast and slow GitHub workflows read `cron-schedule.json` and call the deployed worker. A web rollout alone does not release that worker. Check the worker commit, then the success time and writes in `sync_job_runs`. A successful sweep can do zero work. Inspect the league records before declaring a league recovered.

## Paths and evidence

The keys below identify the scope to reconcile. They are not all database uniqueness constraints. A dash in an operations export means no observed success in the sampled window. Keep live timestamps, errors and league identifiers outside source control.

| Format | Entry and change | Replay boundary and receipt | Recovery |
|---|---|---|---|
| All native drafts | draft-tick advances timed picks. Draft completion seeds rosters | Session and overall pick, DraftPick and roster rows | Check timer, open pick and unique ownership before retry |
| Redraft and IDP | redraft/score-sync recalculates starters and closes eligible games. season-week-roll runs rollSeasonWeeks and rollPostseason | Season, week, matchup, bracket round and champion | Resolve missing starters and final scores first. Repeat the regular pass before postseason |
| Waivers | cron/waivers and redraft/waiver-process are separate entry points | League, claim, processing period, roster transactions and FAAB | Check claim state and balance before retry. Never debit both paths for one award |
| Best ball | Weekly optimization and week roll. Season-total mode has no bracket. Contest advancement owns its own leagues | Season, roster and week, optimized lineup and final ordering | Check draft completion, scoring window and contest mode |
| Keeper | Finalize season, then keeper/session processes selection windows | Next season, session and eligibility records | Check champion, next roster shells and eligibility before reopening selections |
| Dynasty | Week roll calls activateDynastyNewSeasonsAtKickoff and openDynastyRookieDraftsOnCalendar | League, season, rookie draft and kickoff outcomes | Complete open rookie draft, check opener evidence and retry |
| Salary cap | Commissioner expiration, rollover and advance endpoints call SalaryCapOffseasonCalendar. Commissioner OS renewal separately runs applySalaryCapRenewal | Config, phase and requested year in SalaryCapEventLog. Ledger key is config, roster and year | Review charges and phase history. Repeated phase requests return zero changes. Use renewal for player releases. No automatic expiry timer |
| Devy | Commissioner devy/admin/automation calls runLifecycleAutomationSync. Generic handler syncs metadata | Right, owner, previous state and year, DevyLifecycleEvent | Retry verified declarations and graduations. Unmapped graduates stop at held rights. Promotion and expiration remain commissioner controlled |
| Campus to Canton | C2C checkpoint and season-week-roll campus carryover | League, campus season, player rights and carryover results | Verify owner and pro identity. Never retry as plain Devy |
| Guillotine | Score sync and specialty handler both reach elimination paths | League, period and chopped roster state | Confirm native status, final scores and chop history. Review corrections before another elimination |
| Survivor | Provider feed and weekly sync, tryAutomaticPhaseAdvance through specialty handler | League, phase, elimination calendar, scores and game state | Verify provider freshness and phase before retry. Do not advance on a failed feed |
| Zombie | Score sync activates drafts and calls runWeeklyResolution after readiness. Specialty manual path can force resolution | League, week, settlement, inventory and combat records | Verify previous settlement and item ownership. Avoid forced replay after notification failure |
| Pirate | Score sync captures evidence, seeds and maintains claims. Generic handler records a checkpoint | Matchup, protected lineup, claim and transfer | Reconcile evidence and current owner before retry |
| Vampire and Royal | Specialty handlers record metadata and events | Specialty run and phase state | No autonomous player transfer or multisport settlement established |
| King of the Hill | Score sync calls runKingOfTheHillForSeason (lib/king-of-the-hill/service.ts) for every sport, in the regular season and the playoffs. Season finalize crowns the champion. The specialty handler only asks the same service to catch up | Season, week or playoff round. Crown record (one entry per decided week) in SpecialtyPhaseState.metadata.kingOfTheHill. Chat posts keyed by league, season and week | Each week is decided once, after it is sealed. A failed bonus, release or chat post is retried on the next pass and never decided again. A stat correction to a decided week does not move the crown |
| Big Brother | big-brother/cron/automation and commissioner routes reach runBigBrotherAutomationTick or runAutomation | League, cycle, phase and deadline | Verify pause state and deadline. The cron endpoint alone does not prove a scheduled caller |
| Tournament | tournament/automation and tournament-weekly-scores drive field and score work. Specialty handler can refresh standings | Tournament, round, league and standings | Reconcile weekly totals and advancement before the next round |

## Boundaries

The league engine queue consumes `specialty_automation`. Commissioner run and override routes also enter the orchestrator. Normal requests claim league, season, week, trigger and concept. A forced request is intentionally a separate run. A stale run can be reclaimed after ten minutes. Completion, action receipts, league events and phase state commit together. Handler-owned writes happen separately and require their own replay checks.

King of the Hill runs in its own engine (`lib/king-of-the-hill/`), not in a checkpoint. It decides a week from the sealed scores with the King's bonus already in them. It adds the bonus, releases players to waivers and posts to league chat, each once per week. A tie retains the King. A tied succession goes to season points, then wins, then roster id. The hourly sweep takes up to 200 candidates. Introduce pagination before that limit is reached.

## Reproduction

- Run `npx vitest run __tests__/redraft-daily-full-season-simulation.test.ts __tests__/g43-nfl-redraft-full-season-simulation.test.ts __tests__/specialty-automation`. NBA seed 303 injects a delayed sync in week three, a corrected starter line and a duplicate scoring pass. The harness checks ownership, untouched budgets, standings, playoff seeds, champion and renewal. Waiver debits and eliminations have separate suites.
- Run `npx vitest run __tests__/pirate/pirate-full-season.test.ts __tests__/guillotine/guillotine-stat-corrections.test.ts __tests__/survivor-planned-season-runner.test.ts __tests__/zombie/beta-2025-item-settlement.test.ts __tests__/waiver-processing-override-race.test.ts` for targeted settlement checks.
- For `__tests__/season-week/offseason-replay.integration.test.ts`, use a disposable loopback PostgreSQL database named `season_replay` with the Prisma schema and default allfantasy tenant. Set DATABASE_URL, DIRECT_URL and SEASON_REPLAY_DATABASE_URL to its identical local URL. The suite adds synthetic records. It exercises concurrent rollover, contract catch-up, missed Devy declaration and duplicate crown sweeps.
- Before rollout, test season-end Keeper and Zombie combat and recovery against disposable PostgreSQL. After rollout, inspect the actual scoring worker's next completed runs. Track partial results and missing executions separately.
