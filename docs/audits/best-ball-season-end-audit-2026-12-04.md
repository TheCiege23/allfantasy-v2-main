# Best ball audit — season's end to the next season, all 7 sports (2026-12-04)

**Headline:** a best ball league does **not** yet run start to finish in every case. One path is clean: a
head-to-head league **with playoffs** in NFL or NCAAF (the defaults there), and the NFL/NCAAF tournament.
Two paths are broken in every sport:

- a best ball league **with no playoffs** never finalizes;
- a **season-total** league plays head-to-head games it was never meant to have, and its next draft order comes
  from them.

NCAAB's default playoffs land in the wrong weeks. Renewing works for the default "Redraft" choice, but removed
managers stay on their teams.

Follows `best-ball-audit-2026-12-03.md` (create through the regular season), and uses the same rule: **best
ball differs from redraft and dynasty in one way only. Nobody sets a lineup; each week the highest scorers
count.** A season-total league is ranked by points, never by wins.

Read at `origin/main` `ca05f34361` (11 of the 17 best ball PRs merged; the other 6 do not touch season end or
renewal). Dynasty best ball (#4553) was read on its branch. Nothing was run against a database or a provider;
"inferred" below means the code path was read but the outcome depends on data or on code past the point traced.

---

## 1. Works today (no change needed)

- **Playoff weeks use the best ball optimizer**, daily sports included: `scoreActivePlayoffRound` →
  `scoreRosterForWeek` → `loadBestBallContext` → `computeOptimalLineup` (`lib/playoff-runtime/playoffRoundScoring.ts`,
  `lib/redraft/scoringEngine.ts`).
- **A head-to-head bracket finishes properly.** It writes `LeagueChampionship`, completes the season, and
  `enterRedraftOffseason` writes the season history and moves the league to the offseason
  (`lib/playoff-runtime/resolveNflRedraftPlayoffRuntime.ts`, `lib/redraft/offseason/finalizeSeasonAndEnterOffseason.ts`).
- **The NFL/NCAAF tournament finalizes** from score-sync (`lib/bestball/nativeTournament.ts`,
  `finalizeNativeTournamentSeason.ts`).
- **The season engine covers all 7 sports** with no sport filter: `/api/redraft/score-sync` every 5 minutes and
  `/api/cron/season-week-roll` hourly (`lib/season-week/standardSeasonScope.ts`, `lib/sport-scope.ts:151`).
  A finished season leaves both crons' scope, so scoring stops at the end.
- **Seeding for cumulative leagues is by points**, and the standings page hides W-L for them
  (`lib/redraft/standingsEngine.ts:298-300`, `LeagueStandings.tsx:40-41`).
- **Renewing with the default "Redraft" choice keeps the league best ball** in all 7 sports: best ball mode, the
  `best_ball` roster template (only ever installed at creation), draft rounds = seats, the reversal round,
  trades/waivers off, pick trading off, the ADP board, and head-to-head vs season-total all carry over.
  Rosters are cleared; pending claims and trades are cancelled; the new draft copies type, rounds, reversal and
  timer (`lib/redraft/offseason/renewRedraftLeague.ts:356-461`).
- **Split-year sports keep their season year straight on renewal** (NBA, NHL, NCAAB, soccer store the start
  year and add 1).
- **The offseason home has no lineup prompt** ("Review final standings and prepare for the next season",
  `NativeLeagueHome.tsx:144-155`), and the trade tabs stay hidden for Classic Best Ball in every phase.

## 2. Blockers — fix first

| # | What | Sports | Where | Evidence |
|---|---|---|---|---|
| 1 | **A best ball league with no playoffs never finalizes.** `finalizeRotoSeason` needs a `teamWeekResult` row marked final for the last week for every team. Native scoring writes those rows only for rotisserie leagues; the only other writer, the legacy weekly processor, runs by hand or after a scoring change, never on a schedule. So the hourly roller holds the season forever, and the commissioner's "finalize" button fails the same way. No champion, no offseason, no renew banner. The test mocks `teamWeekResult` and cannot catch it. | all 7 | `lib/redraft/offseason/finalizeRotoSeason.ts:25-27`; `lib/redraft/scoringEngine.ts:1748` (roto only); `server/services/weeklyProcessor.ts:370`; `lib/season-week/rollSeasonWeek.ts:397-400`; `__tests__/bestball/no-playoff-season-champion.test.ts` | read |
| 2 | **The same no-playoff league gets a phantom 2-team bracket** when its regular season ends. The transition calls bracket generation with no best ball or no-playoff check, and `Math.max(2, …)` turns 0 playoff teams into 2. The generator sets the season to `playoffs`, seeds two teams and marks the rest eliminated; the roller then takes its no-playoff branch and never advances it. Fix together with #1. | all 7 | `lib/schedule-runtime/resolveNflRedraftScheduleRuntime.ts:642-654`; `lib/playoff-runtime/canonicalNflRedraftPlayoffRuntime.ts:429` | call path read; end state inferred |
| 3 | **NCAAB's default playoffs are in the wrong weeks.** Defaults are an 18-week regular season with 4 playoff teams, so creation saves playoff start week 19. The sport has 18 weeks, so the season falls back to week 16: the regular season silently becomes 15 weeks, playoffs are scored in weeks 16–17 (mid-February, not March), and the bracket's own pointer says 19. The create screen shows "weeks 1–18, playoffs 19–20". Nothing checks that the regular season plus the playoff rounds fits the sport, so a custom length can do this in any sport. | NCAAB by default; any sport with a custom length | `lib/bestball/rules.ts` NCAAB profile; `createCanonicalLeagueInTransaction.ts:730-739`; `lib/redraft/finalizeDraftToRedraftSeason.ts:221-228`; `lib/sportConfig/configs/ncaab.ts:56-57`; `lib/create-league-v2/bestBallWizard.ts:169-186` | read |
| 4 | **Split-year seasons may stall after January 1** (needs a data check). Week resolution and the week finalizer filter games by `season: seasonYear`; a comment in the code says NBA/NHL games of one season are stored under both years in production. If post-January games carry the next year, a 2026 league could find no games after December and stop. Stat sync is not affected. | NBA, NHL, NCAAB, soccer | `lib/season-week/seasonWeekService.ts:118-126`; `lib/redraft/weekGames.ts:147-152`; `lib/season-week/deriveDailySportSeasonStart.ts:41-42` | inferred — settle with a read-only count of `SportsGame` rows by sport and season for January 2027 |
| 5 | **Soccer from the 2027–28 season on needs verified gameweeks** from the Rolling Insights schedule; without them a league never rolls or scores. Creation does not check. | soccer | `lib/season-week/dailySportSeasonStarts.ts:106-121`; `lib/sports-data/riSeasonSchedule.ts:206` | inferred |

## 3. Wrong — next fixes, in order

| # | What | Sports | Where |
|---|---|---|---|
| 6 | **Season-total leagues still play head-to-head.** Renewal and the first season build a round-robin schedule for every league except Guilly and Survivor, so a season-total league gets W-L records. Its playoff format `'advancement'` is consumed only by tournaments, so its playoffs run the ordinary head-to-head bracket. | NBA, NHL, MLB, NCAAB, soccer by default; any cumulative league | `lib/redraft/finalizeDraftToRedraftSeason.ts:405-480`; `lib/redraft/offseason/ensureNextRedraftSeasonShell.ts:98-99`; `lib/bestball/rules.ts:349` |
| 7 | **Soccer gets a 4-team bracket it was not meant to have.** The soccer profile says no playoffs, but `cumulativeScoring ? 'advancement' : …` overrides it; playoffs land in weeks 35–36 and weeks 37–38 are never played. | soccer | `lib/bestball/rules.ts:250-261, 349` |
| 8 | **Next season's draft order uses a head-to-head record a season-total league never played.** "Standings" (the default) sorts by win percentage first, and puts the champion last only when there was a bracket. | all 7 | `lib/live-draft-engine/createNextLeagueDraft.ts:139-147, 202-219` |
| 9 | **Removed managers keep their teams on renewal.** Renewal copies last season's owners into the new season first; "remove" then only marks the league team as an orphan and never touches the roster owner. NBA renews through its own path and gets this right. **This affects every redraft league, not just best ball.** No test covers it. | NFL, NCAAF, NHL, MLB, NCAAB, soccer | `app/api/commissioner/leagues/[leagueId]/renew/route.ts:363-386` then `488-495`; `ensureNextRedraftSeasonShell.ts:70-86` |
| 10 | **Renewing as Keeper or Dynasty leaves a half-converted league.** Only `leagueVariant` (and `isDynasty`) change; best ball mode, the template and the switches stay. Dynasty: lineups still set themselves, trades are always refused, no rookie draft is created. Keeper: rosters carry whole with no keeper config. | all 7 | `renew/route.ts:553-563`; `lib/bestball/bestBallLeagueState.ts:86-127` |
| 11 | **End-of-season records rank season-total leagues by wins:** the offseason archive's "regular season winner", the GM of the Year award, and the season recap's order and top seed. | cumulative leagues | `lib/redraft/offseason/RedraftOffseasonService.ts` (~50, 140, 196, 214); `lib/awards-engine/AwardScoreCalculator.ts:44-66`; `lib/season-recap/computeSeasonRecap.ts:143-149, 199-200, 337` |
| 12 | **No champion is recorded where other screens look for one** in a no-playoff or tournament league: no `LeagueChampionship` row (hall of fame and others show none), no final order for the dues/payout card, and no champion in the rollover wizard. | no-playoff: all 7; tournament: NFL, NCAAF | `finalizeRotoSeason.ts`; `finalizeNativeTournamentSeason.ts`; `lib/payouts/payoutService.ts:36-55`; `lib/season-rollover/rolloverService.ts:95-100` |
| 13 | **Dynasty best ball (#4553):** the best ball switch reopens every offseason (both renew and the next rookie draft set status `pre_draft`, which the switch reads as "before the draft"), and renewing it as Redraft leaves it a dynasty with lineups setting themselves. | pro dynasty sports | `C:\af-wt\dynasty-bb` `lib/dynasty/dynastyBestBall.ts:43-57, 85-88`; `lib/live-draft-engine/createNextLeagueDraft.ts:620-621` |
| 14 | **The hourly roller handles at most 200 seasons a run, in no fixed order**, so above 200 some are never advanced or finalized. Score-sync already fixed the same bug. | all | `lib/season-week/rollSeasonWeek.ts:236, 383`; compare `lib/redraft/scoreSyncBatch.ts:1-16` |

## 4. Small things

- NCAAF: the two best ball defaults disagree (12 vs 11 regular weeks); creation overrides both and ends on week 13, so bowl games are never scored (`bestBallDefaults.ts:104-106`, `createCanonicalLeagueInTransaction.ts:348-381`).
- NHL: a 6-team bracket is 3 rounds in a 4-week window; NHL, MLB and soccer leave the sport's last weeks unused.
- The Best Ball tab shows only regular-season weeks, so the lineups the optimizer chose in the playoffs are never shown (`lib/bestball/nativeBestBallTabLoad.ts:54-56`).
- Tournament year two starts scoring one score-sync tick late, and copies last year's contest settings rather than the current ones (`lib/bestball/nativeTournament.ts`).
- NBA renewal refuses co-commissioners (requires `League.userId`) and clears the draft date; other sports keep last year's draft date in settings (display only).
- The live tick skips soccer and leagues in the playoffs; score-sync covers both, so this is latency, not a gap.
- `/api/bestball/optimizer-batch` is not scheduled and defaults to week 1.

## 5. Decisions needed from you

1. **What a season-total league's playoffs are.** Today they are a head-to-head bracket. *Recommend:* a
   season-total league never plays head-to-head. Default to no playoffs (points leader wins, like Underdog's
   season-long contests); offer "top N advance, most points over the playoff weeks wins" as the option. That is
   what `'advancement'` was meant to be.
2. **Soccer default.** *Recommend:* no playoffs, all 38 weeks, as the profile already says.
3. **NCAAB calendar.** *Recommend:* fit the default inside the sport's 18 weeks (regular season 1–16, playoffs
   17–18, ending at the start of March), and refuse at create any length that does not fit, in every sport.
4. **Renewing a best ball league as Keeper or Dynasty.** *Recommend:* hide both options for best ball leagues
   until dynasty best ball has landed, then make "Dynasty" convert to a dynasty league with the best ball switch
   on (the #4553 shape) rather than half-converting.
5. **NCAAF bowls.** *Recommend:* leave the season ending on week 13 (before bowls, when opt-outs make bowl
   scoring unfair); say so in the rules summary.

## 6. Each sport's season as the code sees it

| Sport | Weeks come from | Regular | Playoffs (default) | Ends cleanly today? |
|---|---|---|---|---|
| NFL | game week (`sportWeekSignal.ts:43`) | 14 | 15–17, 6 teams | H2H + playoffs and tournament: yes. No playoffs: no (#1, #2) |
| NCAAF | game week | 11 | 12–13, 4 teams | same as NFL; bowls unscored |
| NBA | 7-day weeks from the opener (`dailySportSeasonStarts.ts:43-73`) | 22 | 23–25, 6 teams (cumulative) | bracket runs as H2H (#6); may stall after Jan 1 (#4) |
| NHL | 7-day weeks | 24 | 25–28, 6 teams (cumulative) | as NBA |
| MLB | 7-day weeks | 23 | 24–27, 6 teams (cumulative) | bracket runs as H2H (#6) |
| NCAAB | 7-day weeks | 18 saved, **15 run** | **16–17 run**, 19–20 shown | no (#3); may stall after Jan 1 (#4) |
| Soccer | game week + curated gameweeks | 34 | 35–36, 4 teams (meant: none) | wrong format (#7); 2027–28 needs gameweeks (#5) |

## 7. Could not settle

- What `SportsGame.season` holds for NBA, NHL, NCAAB and soccer games after January 1 (decides #4), and whether
  soccer's feed rounds match the curated gameweek numbers. A read-only count settles both; no database was
  read for this audit.
- Exactly how NCAAB's misaligned playoffs end: double-scored weeks, a stuck round, or a bracket that seals early.
- Whether score-sync scores the phantom bracket in #2, and what the league page shows beside it.
- Whether the next-season player pools for NCAAF and NCAAB exist in time for a renewed draft.
- A handful of alert and copy sources with no in-file best ball check, not traced upstream:
  `lib/core-app/messages/seasonOutlookLeague.ts:68` ("Set your lineup"), `lib/chimmy-alerts/ChimmyAlertDetectors.ts:58, 124`,
  `lib/ai-commissioner/scheduledAlertsBatch.ts`.

## 8. How this was checked

- Three read-only traces in parallel (season end; renewal and rollover; each sport's calendar and crons), each
  with file:line evidence, read at `origin/main` `ca05f34361`. Caller censuses covered `@/` imports, relative
  imports, dynamic `import()` and `require(`.
- Then every blocker and the claims that drive a decision were re-read directly before being written here:
  #1 (`finalizeRotoSeason.ts:25-27`, the only scheduled `teamWeekResult` writer being roto-only, and the census of
  the legacy processor's callers), #2 (the unguarded call and the clamp), #3 (the NCAAB profile, the sport config
  and the fallback), #7 (the soccer profile and the override), #8 (the win-percentage sort and the bracket-only
  champion) and #9 (owners copied before removal, and removal touching only the league team).
- No tests were run, no database or provider was touched, and nothing was changed outside this document.
