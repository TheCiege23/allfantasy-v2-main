# Chimmy capability audit

Audit date: December 8, 2026. The AllFantasy production version endpoint returned `d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90`, the revision reviewed. This is a code-path audit of 100 example questions with production scheduler receipts. It describes the evidence an answer can use and how Chimmy should handle missing coverage. The 100 examples were classified from code. They were not submitted as 100 live chat turns.

## Findings that affect the product promise

1. **Question coverage varies by source and period.** The assistant has real read paths for current and historical league results, player game logs and totals across several sports, verified league rules, and draft evidence. Feed coverage changes by provider, competition and season. Historical fantasy performance at position, under a custom scoring system across years, is a distinct product gap. A player’s real-world career stats cannot substitute for recorded league scoring. The audit includes 100 examples below.
2. **Current injury reports and injury history are different coverage.** Chimmy can scan the user's current rosters and flag known gaps or stale reports. A cross-sport timeline that links incidents, designations, games missed, recovery and source corrections was not found in the active chat tool catalog. The canonical injury reader explicitly marks NCAAF, NCAAB and soccer as having no live injury source. A missing report cannot establish health. [Player news input](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/playerNewsGrounding.ts#L56) · [Current roster injury scan](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/myRosterInjuriesTool.ts#L140) · [Live web source disclosure](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/app/api/chat/chimmy/route.ts#L1941)
3. **Breaking news and structured transactions have different evidentiary requirements.** Named recent stories can use stored reports and the opt-in web fallback. Coaching tenures, ownership and sale dates, real trades and signings, retirement histories and real draft pick ownership need their own sourced queries. In the meantime, provide an attributable report with its date and distinguish reported, confirmed, effective and closed events. [Registered chat tools](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/chimmyTools.ts#L156) · [News lookup](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/playerNewsGrounding.ts#L56) · [Web fallback](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/app/api/chat/chimmy/route.ts#L1941)
4. **Practice mock picks and live writes have different permissions.** A manual mock can use history as a probability adjustment. A live manager needs write authority, enabled controls, valid roster and draft state, data availability and processing evidence. Imported leagues can be analyzed within membership and feed coverage. The native manager does not write moves on external league hosts. [Native manager authority](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/inactive-manager/inactiveManagerService.ts#L132) · [Live draft scheduler](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/app/api/cron/draft-tick/route.ts)

## Production manager and draft audit

The production snapshot used aggregate job receipts only. The draft tick recorded 10,201 successful runs and zero expired-pick writes in that window. Its disabled marker did not appear. Each hourly manager job below reported 168 successes. A successful job can legitimately do no work. These receipts prove execution of the schedulers and give no completed mutation to use as end-to-end proof for this window.

| Worker | Successful runs | Recorded writes | Last observed detail |
|---|---:|---:|---|
| Auto-handover | 168 | 0 | No handover recorded |
| Inactive manager lineups | 168 | 0 | 50 skips marked `no_week` in the latest run |
| Chimmy waiver claims | 168 | 0 | Latest run evaluated 50 teams. 49 had no holes and one had no fitting free agent |
| Chimmy incoming trade answers | 168 | 0 | No offers evaluated in the window |
| Chimmy proactive offers | 168 | 0 | No eligible teams evaluated in the window |
| Live draft tick | 10,201 | 0 | Three rows evaluated across the window |

Over 30 days the draft tick recorded 636 expired-pick writes across drafts. The incoming trade worker recorded **one acceptance and three declines**. Those counts give direct evidence of trade answering and server draft advancement. The same window recorded zero counter-offers, proactive offers, waiver claims, managed lineup writes, or automatic handovers. Those actions remain unproven end to end for this production window. The latest lineup run reads its match period from the league settings and skipped managed entries without one. A native period fallback must use the league’s active, persisted season and still honor lock rules.

### Can Chimmy run an orphan MLB team from Week 7?

**Conditionally, in a native league.** A commissioner can assign a vacant team or enable handover according to the league’s rules. The hourly job checks the current owner, playable seat, standings of the season, active period, roster eligibility and lineup lock before action. The optimizer needs enough usable projections and can skip. Waivers need an eligible native waiver period, a usable player pool, and a legal add/drop that passes the league claim pipeline. Trades need an eligible offer type, valid player and pick values, and a compatible active league season. Category or daily MLB behavior still needs end-to-end evidence before promising full-season coverage. The spot can transfer to a new owner, and the active assignment is checked against ownership before action. [Handoff and ownership checks](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/inactive-manager/inactiveManagerService.ts#L623) · [Lineup worker](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/inactive-manager/inactiveManagerService.ts#L766) · [Waiver worker](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/inactive-manager/inactiveManagerService.ts#L944) · [Trade answers](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/inactive-manager/autopilotLeagueTrades.ts#L140)

**The current season manager does not inherit the departing person’s full management history.** It derives a profile from the chosen season style and preset, with a deterministic fallback. The lineup worker sets a projected legal lineup. A draft-as-me history pathway exists for eligible real drafts, which is separate from learning season-wide start/sit choices, trades and waivers. A native history reader currently attributes some historical actions through the current roster owner. That is insufficient to copy the previous manager’s behavior following a transfer. A historical imitation feature needs stable actor-at-event attribution and a minimum sample for each action type. With no valid history, use the commissioner’s selected preset. [Preset resolution](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/inactive-manager/managerProfile.ts#L122) · [Lineup rules](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/inactive-manager/inactiveManagerMode.ts) · [Draft as me](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/draft-room/draftAsMeAutopick.ts#L140) · [Native manager history attribution](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/competitive-edge/nativeManagerHistory.ts#L71)

### What the commissioner can control

| Control | Code status and boundary |
|---|---|
| Lineups | Per-seat switch. The lineup-only mode is separate. The worker keeps eligible slots and existing locks. Missing week or projections can stop it. |
| Waivers | Per-seat enable/disable. The scheduled worker can create a claim or eligible roster move through normal validation. A claim still has to clear the league’s own processing. |
| Incoming trades | `off`, `answer`, and `answer_and_send`. The answer worker can accept or decline supported offers and can counter certain close two-team offers. |
| Counter-offers | No separate commissioner toggle. Under the current implementation, a close incoming trade in answer mode can produce a counter even when proactive sending is off. Some league-grade, multi-team and unpriceable trades cannot be countered. |
| Proactive offers | Requires answer-and-send. The offer scheduler checks native write authority, active season, playoff and move locks, eligible counterparts, and offer limits. |
| Draft-period trades | A separate live draft pick-trade proposal engine exists. No integrated Chimmy worker was found that autonomously accepts, counters, or initiates live draft pick offers under draft-specific permissions. |
| Personality | Commissioner-selectable presets and random assignment exist. Draft and season paths use the assigned preset, with some different effects by sport and context. The lineup optimizer does not imitate an individual preset's historic start/sit behavior. |
| Absent in Round 1 | An assigned orphan can pick through the room's managed pick path. An absent current owner can be covered on eligible timeout rules through a queue or best available, with draft-as-me where entitled and sufficiently sampled. Inactivity or absence alone does not grant full season takeover. Soft clocks and skip rules can wait or skip. Native auction has its own nomination and bid logic. |

[Trade modes and lineup switches](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/inactive-manager/inactiveManagerMode.ts#L52) · [Per-seat controls](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/inactive-manager/inactiveManagerService.ts#L532) · [Incoming counters](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/inactive-manager/autopilotTradeService.ts#L145) · [Proactive offers](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/inactive-manager/autopilotTradeService.ts#L336) · [Managed live draft pick](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/app/api/leagues/[leagueId]/draft/chimmy-manager-pick/route.ts) · [Expired picks](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/live-draft-engine/expired-picks/processExpiredDraftPicks.ts) · [Auction manager](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/live-draft-engine/auction/chimmyAuctionBidding.ts)

## History-informed league mocks

- **Shipped baseline.** The league setup imports real slots where available, some settings, rankings and roster fit. Its simulated opponents rank from the board and roster need. Competitive Edge holds observed draft, trade and waiver facts. The older predictive endpoints and a retired manager-DNA route are separate from what the normal room uses. An owner-triggered weekly endpoint is NFL-only, asks a model for a complete mock, and does not validate picks against a real board or notify the league on a schedule. [Current CPU ranking](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/components/mock-draft/MockDraftSleeperRoomClient.tsx#L628) · [Member-scoped record loader](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/competitive-edge/managerRecordLoader.ts#L53) · [Retired route](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/app/api/mock-draft/manager-dna/route.ts) · [Legacy weekly endpoint](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/app/api/mock-draft/update-weekly/route.ts)
- **First implementation in this worktree.** The active league-room flow offers an opt-in history mode. The server checks league membership and AF Pro or AF Supreme access before serving profiles. Confirmably matched manager records add small score adjustments to standard snake and linear CPU picks. Reports show samples and evidence gaps. Ordinary mocks stay available. Unseeded redraft and keeper history mocks randomize the opposing seats while keeping the slot chosen by the viewer. Native team waiver evidence is used without claiming that a replacement manager made a previous owner's picks and trades. A native snake or linear history mock with a saved order reserves verified keepers before the first pick and places them at their saved round cost. A keeper assigned to a traded slot goes to the resolved owner. A resumed history-aware mock reloads authorization before using private history, and profiles stay out of shared drafts and saved checkpoints.
- **Remaining before full launch.** Verify at least one holdout draft across redraft, keeper and dynasty to measure prediction lift. Preserve official dynasty and traded picks and validate prior-season finish where the league has no official order. Extend keeper reservations to imported leagues and unsupported configurations, including remapped keeper rounds when the league has no finalized order and auction keeper budgets. Preserve ownership of ordinary traded picks across the whole simulated board. Separate startup, rookie, keeper, redraft and auction evidence, and use historical owner-at-event identities. Seed each roster’s needs from its current players and verified settings. Incorporate verified news, transactions and available player pool changes into a scheduled, versioned weekly preview. Announce only after a changed snapshot persists, with commissioner opt-in, paid gating, and one league notice per refresh. Keep sensitive behavioral reports inside member access.
- **Product benchmark.** FantasyPros uses observable past draft patterns in league-specific mock opponents and documents keeper costs. Users can validate an observed tendency from counts and seasons. AllFantasy should carry the same evidentiary bar into its additional waiver, trade and roster signals. [FantasyPros Draft Intel](https://support.fantasypros.com/hc/en-us/articles/7844305180187-What-is-Draft-Intel) · [FantasyPros keeper handling](https://support.fantasypros.com/hc/en-us/articles/115001304467-How-do-I-assign-Keepers-for-my-league-Premium-MVP)

## Verification for the worktree implementation

The changed behavior was tested locally with mock data. The regression run covered the mock access gate, manager identity and sample rules, native keeper placement, draft and season manager policy, score routing, shorthand and missing-evidence behavior. Production was checked read-only. No production league actions were performed.

## The 100-question coverage matrix

**13 grounded** means a specific read, deterministic answer, or authorized refusal exists. **58 conditional** means the code has a credible answer path with provider, permissions, format or data limits. **29 gaps** means a partial answer or sourced fallback is possible for some cases and the requested complete capability lacks a trustworthy path. These are coverage classifications, not a live accuracy percentage.

### League identity, settings, and access

| # | Example question | Coverage | Honest answer or behavior |
|---:|---|---|---|
| 1 | Which leagues am I in? | Grounded | Lists leagues and roster context for the signed-in account. |
| 2 | Open my league named Sunday Keepers. | Grounded | Matches accessible leagues and asks which one if the name matches several. |
| 3 | What is my roster in that league? | Grounded | Uses the selected team, position and eligible slots when the roster is available. |
| 4 | Who is on Alex’s roster? | Conditional | Requires access to the league and a resolved team. A nickname alone may need clarification. |
| 5 | What league format, scoring and roster slots do we use? | Grounded | Reads normalized settings and identifies missing or unsynced fields. |
| 6 | Is this 1QB, superflex, best ball, keeper or dynasty? | Grounded | Reads the selected league’s rules. Ambiguous imported variants need confirmation. |
| 7 | What does our constitution say about collusion? | Conditional | Uses the published season’s excerpt when present and names the section. |
| 8 | Do we allow trades after Week 10? | Conditional | Uses the verified rule and the league’s period. Missing settings remain unknown. |
| 9 | Find me a public dynasty league with an open team. | Conditional | Can return eligible public listings from the match tool when results exist. |
| 10 | Show me the roster in a private league I haven’t joined. | Grounded | Requires league access and offers no private roster details. |

[Chat tool registry](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/chimmyTools.ts#L218) · [League rules and constitution](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/selectedLeagueRules.ts#L10) · [League access](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/league-access.ts#L50)

### Schedules, scores, teams, and standings

| # | Example question | Coverage | Honest answer or behavior |
|---:|---|---|---|
| 11 | What’s the MNF score? | Grounded | Uses the NFL Live Scores feed. Names the score and status or says if no relevant game is listed. |
| 12 | When does Monday Night Football kick off? | Grounded | Uses the scheduled NFL game and specifies ET and whether the game has started. |
| 13 | What MLB games are on today? | Conditional | Reads stored fixtures and states the date window, time zone, and any known coverage gap. |
| 14 | Do the Knicks play twice this week? | Conditional | Uses the team’s NBA schedule and counts fixtures in the specified calendar or fantasy period. |
| 15 | How many games do my NHL starters have this matchup? | Conditional | Uses the selected fantasy period and verified team schedules where available. |
| 16 | Who won Rangers at Bruins on a specified date? | Conditional | Reads the stored NHL result. Clarifies which Rangers team and date if needed. |
| 17 | When is the next Arsenal match? | Conditional | Needs the soccer competition or a reliable team match, and a stored fixture. |
| 18 | Who leads the AL East right now? | Conditional | Reads available MLB standings. Uses standings grouping as stored and distinguishes league from division. |
| 19 | Who leads the ACC in college basketball? | Conditional | Reads stored NCAAB standings and identifies the conference and season. |
| 20 | Show every game in the 1998 NBA season with scores. | Gap | Can retrieve bounded stored results. A complete historical season or all-time archive needs a dedicated data path. |

[NFL primetime scores](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/nflPrimetimeScore.ts) · [Stored game results](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/realGameResults.ts#L12) · [Standings](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/realStatsTools.ts#L689) · [Fantasy-period schedules](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/otherSportPeriodSchedule.ts)

### Current and historical real player stats

| # | Example question | Coverage | Honest answer or behavior |
|---:|---|---|---|
| 21 | How many passing TDs did Josh Allen have in a named season? | Conditional | Reads the specified NFL season total and verifies the athlete identity. |
| 22 | Show Ja’Marr Chase’s last five NFL game lines. | Conditional | Uses up to the requested stored game lines. Distinguishes latest available season from current season. |
| 23 | What were Shohei Ohtani’s hitting totals in a specified MLB season? | Conditional | Reads stored MLB season stats; separates batting and pitching where the feed exposes them. |
| 24 | How many strikeouts did a pitcher have last night? | Conditional | Requires one matched MLB pitcher and a stored completed game line for that date. |
| 25 | What was a named NBA player’s PPG in 2024–25? | Conditional | Uses recorded season stats and states which season convention or rate applies. |
| 26 | Show a named NHL goalie’s last five starts and save percentage. | Conditional | Reads stored game lines with goalie stats. Distinguishes a start from a recorded appearance where possible. |
| 27 | What are a named college quarterback’s passing stats this season? | Conditional | Uses stored NCAAF totals. A player name and team can disambiguate transfers or shared names. |
| 28 | How many points did a named college basketball player score over four games? | Conditional | Reads available NCAAB logs and shows how many games contributed. |
| 29 | How many goals and assists did a named soccer player have in a competition? | Gap | Sourced match logs exist for covered competitions. The current reader specifically declines full-season soccer totals or leaderboards. |
| 30 | Rank every player’s career WS, WAR, xG or on-ice value from the beginning of the sport. | Gap | Has sport-specific leaderboards and stored metrics. No complete career analytics catalog or guaranteed metric coverage. |

[Player stats, game logs and leaders](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/realStatsTools.ts#L166) · [Daily-sport game logs](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/dailySportStats.ts) · [College basketball stats](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/collegeBasketballStats.ts)

### Fantasy scoring, positions, and historical production

| # | Example question | Coverage | Honest answer or behavior |
|---:|---|---|---|
| 31 | Is PPR one point per catch? | Grounded | Can define the glossary term. Uses the league’s actual scoring for a league question. |
| 32 | How many points did my QB score in Week 8 last year? | Conditional | Reads stored league-scored points and starter or bench status with season, week and finalization. |
| 33 | What was my catcher’s actual fantasy production in our last five recorded matchups? | Conditional | Can summarize stored player matchup rows. Missing weeks and players are identified explicitly. |
| 34 | How did my team score in our NHL categories last week? | Conditional | Uses finalized category snapshots where stored and keeps categories separate. |
| 35 | How are batting average and ERA calculated for our roto team? | Conditional | Reads configured categories and preserves rate denominators. Does not average player averages. |
| 36 | Did my benched NBA guard outscore my starter in a past matchup? | Conditional | Can compare two recorded player rows from the same period when both are present. |
| 37 | Show the full season of fantasy points for every position in my league. | Gap | Can read bounded player or team records. Complete positional leaderboards are a separate aggregation. |
| 38 | Recompute every player’s fantasy points for five seasons under today’s custom scoring. | Gap | Historical stored actuals are supported where present. A complete counterfactual scorer with matching historical stat coverage is missing. |
| 39 | Compare fantasy PPG across MLB, soccer and NBA over ten seasons. | Gap | Can compare only normalized, covered samples with a declared scoring system; there is no uniform historical fantasy dataset. |
| 40 | Give WAR-to-fantasy value for all MLB catchers in my points league. | Gap | League rules and available player stats can be explained. A grounded conversion and complete positional result need a defined pipeline. |

[Matchup and league-scored player history](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/chimmyTools.ts#L794) · [Scoring and category inputs](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/selectedLeagueRules.ts#L32) · [Shorthand definitions](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/sportsShorthand.ts)

### Live fantasy, lineup, waivers, and projections

| # | Example question | Coverage | Honest answer or behavior |
|---:|---|---|---|
| 41 | Who is winning my fantasy matchup right now? | Conditional | Uses the current live fantasy matchup and flags live versus final points. |
| 42 | Who would I start at flex this week? | Conditional | Uses roster, eligibility, current projections and availability if grounded in the league. |
| 43 | Who would I start in my MLB categories league? | Conditional | Uses category-aware inputs when present and names missing lineup, schedule or category evidence. |
| 44 | Which of my starters play tonight? | Conditional | Combines current owned starters with the verified sport schedule. |
| 45 | Who’s on waivers at center in my league? | Conditional | Uses the player pool and league availability where that provider’s rosters are current. |
| 46 | How much FAAB should I bid? | Conditional | Can show a grounded bid plan with budget and waiver rules when data exists. |
| 47 | Did my last waiver claim process? | Conditional | Checks saved status, result or next processing time when represented by the league. |
| 48 | What are my chances of making the playoffs? | Conditional | Uses the league playoff outlook where format and schedule inputs support it. Identifies any estimates. |
| 49 | How many projected points does a named player have this period? | Conditional | Uses an available projection with provider, time and league-scoring context. Does not call it a result. |
| 50 | Move everyone in my lineup automatically in external leagues whenever news changes. | Gap | Can provide lineup advice. Autonomous write authority belongs to the league host and supplied permissions. |

[Lineup, matchup and waiver tools](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/chimmyTools.ts#L667) · [Projection and missing data handling](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/playerProjectionTool.ts#L59) · [Waiver status](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/waiverStatusTool.ts)

### Fantasy draft, picks, keepers, and live room

| # | Example question | Coverage | Honest answer or behavior |
|---:|---|---|---|
| 51 | Who’s on the clock in our draft? | Conditional | Uses the current accessible draft board and reports status if it has not opened. |
| 52 | Who went at 1.04? | Conditional | Reads the actual pick in the selected draft and season. Distinguishes current and prior boards. |
| 53 | Which picks do I own next year? | Conditional | Reads the league’s supported future-pick view. Historical ownership and imports may be incomplete. |
| 54 | What is my next pick and how many managers pick before me? | Conditional | Uses saved slots, ownership and available live board evidence. |
| 55 | Who should I take at my next pick? | Conditional | Can use current board, roster needs and market when grounded. Offers options and conditions. |
| 56 | How far did my last pick fall from ADP? | Conditional | Uses recorded overall and matched ADP when both exist. ADP difference is not a grade. |
| 57 | How did my 2024 draft turn out? | Conditional | Can use Draft HQ’s stored evidence and covered outcomes. Does not invent missing draft grades or seasons. |
| 58 | Does my keeper spend our third-round pick? | Conditional | Uses saved keeper rules and draft board slot assignment when that evidence is present. |
| 59 | Put the next available WR in my mock queue. | Conditional | Can propose an eligible mock-queue change and apply after confirmation. |
| 60 | Tell me which player each opponent will draft in our real draft. | Gap | Can report observed behavior and simulation results. A real manager’s future pick is unknown. |

[Draft evidence](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/draftAnalysisTool.ts#L34) · [Draft pick outlook](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/draftPickOutlook.ts#L52) · [Draft chat](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/app/draft/components/ChimmyDraftChat.tsx)

### Fantasy trades, real trades, and roster changes

| # | Example question | Coverage | Honest answer or behavior |
|---:|---|---|---|
| 61 | Who wins this fantasy trade in my league? | Conditional | Uses team, players, assets, lawfully available values and league scoring when covered. |
| 62 | Should I accept the specific offer in my inbox? | Conditional | Uses the actual offer if accessible. Clarifies when multiple offers match and reports unsupported assets. |
| 63 | What is a fair counter? | Conditional | Can propose a sourced counter when the engine can value both sides. Explains it as a recommendation. |
| 64 | What trades did I complete last season? | Conditional | Uses stored transactions and identifies provider gaps or years missing history. |
| 65 | Does my offer include a future first that I actually own? | Conditional | Uses recorded pick ownership and trade validation only when the league can resolve both. |
| 66 | What’s our latest fantasy trade and who was exchanged? | Conditional | Uses completed or pending status from the authorized trade feed and labels it. |
| 67 | List every MLB real-world trade a team made at the deadline. | Gap | Recent events can be sourced from news. The audited chat stack lacks a verified complete typed transaction answer. |
| 68 | Did an NBA player just get traded or is it a rumor? | Gap | News can surface reports with dates. Confirmed transactions need authoritative evidence, and the two states must be labeled. |
| 69 | Which NHL team just signed the player and for how long? | Gap | Can summarize a named source when available. Contract term, cap figures and signing status are not a maintained universal chat lookup. |
| 70 | Show every recent transfer for this European club. | Gap | News may cover individual transfers. A complete club-by-window feed with loan/permanent states is missing. |

[League trade and history tools](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/chimmyTools.ts#L357) · [Trade answer and live search routing](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/app/api/chat/chimmy/route.ts) · [Recent news](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/playerNewsGrounding.ts#L56)

### News, injuries, and injury history

| # | Example question | Coverage | Honest answer or behavior |
|---:|---|---|---|
| 71 | What’s the latest news on an NFL player? | Conditional | Uses recent matching news when available and names source and publication date. |
| 72 | Is this NFL player on my team actually out? | Conditional | Uses fresh designation evidence and distinguishes out from questionable and no report. |
| 73 | Which of my NBA players are injured today? | Conditional | Uses the roster injury reader when NBA reports and the selected rosters are covered. |
| 74 | Is this MLB player on the injured list? | Conditional | Provides recorded status when available; names the effective date and avoids assuming a return date. |
| 75 | Is this NHL player expected to play tonight? | Conditional | Can report fresh injury status and schedule evidence. Expected play and confirmed lineup are distinct. |
| 76 | Did my college football starter get ruled out? | Gap | The canonical injury reader reports no live NCAAF injury source. A recent, attributed team report can answer the individual case. |
| 77 | Do we have a confirmed injury update on this college basketball player? | Gap | The canonical injury reader reports no live NCAAB injury source. A specific credible report can be cited with its publication time. |
| 78 | Is a named soccer player ruled out for the next match? | Gap | The canonical injury reader reports no live soccer injury source. A dated club or competition report is needed for confirmation. |
| 79 | List my player’s entire injury history and missed games in every sport. | Gap | Can summarize particular sourced reports. No unified complete injury-episode and games-missed chat tool was found. |
| 80 | Tell me whether an old injury will recur this season. | Gap | Can summarize source facts and uncertainty. No clinically justified individual recurrence prediction. |

[Player news input](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/playerNewsGrounding.ts#L56) · [Current roster injury scan](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/myRosterInjuriesTool.ts#L140) · [Live web source disclosure](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/app/api/chat/chimmy/route.ts#L1941)

### Retirements, coaches, ownership, and real drafts

| # | Example question | Coverage | Honest answer or behavior |
|---:|---|---|---|
| 81 | Did this player officially retire today? | Gap | Checks reported news and should call it official only if an authoritative source says so. |
| 82 | Show the date each player from this draft class retired. | Gap | Individual events can be researched with sources. No structured class-wide retirement history reader. |
| 83 | Who owns this real team now? | Gap | A current sourced answer may be available. No ownership timeline tool exists in the audited registry. |
| 84 | Who bought the team and when did the sale close? | Gap | Needs reliable event sources and separates agreement, approval and closing. |
| 85 | Who became the team’s new head coach? | Gap | Can report a sourced news item. No verified coach-tenure lookup was found. |
| 86 | List every coach change in this league this season. | Gap | News is partial; the audited chat stack does not assemble a complete effective-dated coach history. |
| 87 | Who picked this player in the real NFL draft? | Gap | May use sourced draft or player metadata where available. No complete real-draft question tool was found. |
| 88 | Who owned this real first-round pick before the trade? | Gap | Needs an authoritative real-draft transaction chain. Fantasy pick ownership cannot answer it. |
| 89 | Show all real MLB, NBA and NHL draft classes historically by team. | Gap | Needs supported typed real-draft data with team and season coverage. The fantasy draft board is a separate data source. |
| 90 | Show the biggest breaking stories in all seven sports right now. | Gap | Uses recent stored news where present; a comprehensive, recency-checked all-sport briefing needs an explicit coverage contract. |

[Registered chat tools](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/chimmyTools.ts#L156) · [News lookup](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/playerNewsGrounding.ts#L56) · [Web fallback](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/app/api/chat/chimmy/route.ts#L1941)

### Evidence, shorthand, and answer boundaries

| # | Example question | Coverage | Honest answer or behavior |
|---:|---|---|---|
| 91 | What does PPG mean in the NBA? | Grounded | It means points per game in that context. Asked separately for the NHL, it means power-play goals. |
| 92 | What does PK mean? | Grounded | Asks for context when multiple meanings remain, such as penalty kick and penalty kill. |
| 93 | What do xG, wRC+, D/ST and CFP mean? | Grounded | Recognizes those abbreviations. Single-term definitions have a direct free path. |
| 94 | Did you use my league’s data or the web? | Conditional | Returns source and provider metadata where available and distinguishes live web from app evidence. |
| 95 | How current is that result? | Conditional | Can cite the observed source time or say which source has no reliable timestamp. |
| 96 | Why did I get a result for the other person with the same name? | Conditional | Supported stat tools check identities and can ask for team or position. Coverage is uneven across routes. |
| 97 | I’m asking about my NBA team, why is an NFL league selected? | Conditional | Can use the explicitly named sport for public sport data. Any private result still requires the right league. |
| 98 | Give today’s score in Spanish. | Conditional | Localized deterministic NFL primetime answers exist. Other routes have uneven coverage and localization. |
| 99 | Can you draft or accept a trade just because I typed a request? | Grounded | Chat tools can propose allowed actions. Effects require the authorized action path or a separately enabled manager rule. |
| 100 | How do I know you covered every league, source and season I requested? | Gap | Some readers expose counts, timestamps and gaps. There is no uniform coverage receipt across the whole answer system. |

[Shorthand disambiguation](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/sportsShorthand.ts) · [Identity handling](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/lib/chimmy/tools/realStatsTools.ts#L288) · [Source and request handling](https://github.com/TheCiege23/allfantasy-v2-main/blob/d88cc47fca0fb14ba99a76d0b5e9b37cf7cf2c90/app/api/chat/chimmy/route.ts)
