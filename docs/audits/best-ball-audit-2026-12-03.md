# Best ball audit — create to season's end (2026-12-03)

**Headline:** best ball creates correctly and joins correctly, but the draft and the season still treat it as an
ordinary lineup league in about a dozen places. This branch fixes ten of them. The rest are listed below with
the file to change. Five need a decision from you first.

The rule this audit checked everything against: **best ball differs from redraft and dynasty in one way only.
Nobody sets a lineup; each week the highest scorers count.** Anything that asks a manager to set, fix or start
someone, or that ranks a season-total league by wins, is a bug.

---

## 1. What this branch fixes

| # | Area | What was wrong | Fixed in |
|---|---|---|---|
| 1 | Create | No way to choose a reversal round. NFL snake best ball quietly got 3RR. | `CreateLeagueWizard.tsx` (Off · 3RR–7RR chips), `submit.ts`, `state.ts`, `createCanonicalLeagueInTransaction.ts` |
| 2 | Create | Quick Create (the default path) showed none of the best ball rules. | `QuickCreate.tsx` shows the rules summary and an "Adjust" link |
| 3 | Create | A season-total league saved a median game it can never use. | `submit.ts`, `CreateLeagueWizard.tsx` (checkbox hidden) |
| 4 | Draft | The board's direction arrows, the draft runtime, the canonical draft state, Chimmy's pick planning and the league mock tools all read any reversal as 3RR. A 5RR league's round 4 ran the wrong way. | `DraftBoard.tsx`, `canonicalDraftRuntime.ts`, `getCanonicalDraftState.ts`, `DraftContextAssembler.ts`, `leagueMockDraftOrder.ts` |
| 5 | Mock draft | The league mock room flipped every even round, whatever the league ran (no 3RR at all). | `native-league.ts` sends the reversal; `MockDraftSleeperRoomClient.tsx` and `DraftBoardPreview.tsx` use the one order rule |
| 6 | Draft | Rounds did not match roster seats. NFL drafted 18 into 21 seats, NCAAB 13 into 17, soccer 15 into 20. No waivers, so those seats stayed empty all season. | NFL template bench 12 → 9 (18 seats, matches Underdog's 18); NCAAB (17) and soccer (20) now size from their template |
| 7 | Alerts | "Fix your lineup" injury and news pushes went to best ball managers. | `lineupImpact.ts` leaves best ball leagues out; they still get the ordinary bell update |
| 8 | Storyline | Season-total leagues named the most-wins team as leader and wrote "stuns" / "routs" about games that count for nothing. | `weeklyStorylineBuild.ts` + `weeklyStoryline.ts`: points leader, no head-to-head lines |
| 9 | Chimmy | Trade and waiver answers were computed and charged in native best ball leagues with trades / waivers off. | `decisionFormatGate.ts` reads the league's own switches (native Classic only; imports unchanged) |
| 10 | Subscription | Three best ball Chimmy tools (grade, draft rec, leverage) sat behind the Commissioner gate. They are player tools. | `app/api/bestball/ai/{grade,draft-rec,leverage}` now use the member player gate (AF Pro). Power rankings and weekly health stay Commissioner. *Later (item J): grade, leverage, power rankings and weekly health were placeholders and were deleted.* |
| 11 | Commish Hub | The health meter scored best ball on missed lineups (always "missed") and on trade / waiver activity that is switched off. | `commissionerHubHealth.ts`, `league-health-engine.ts`, `activityScore.ts` |

Every fix has a test, and every new test was made to fail by putting the old behaviour back (mutation control),
then restored.

## 2. Confirmed working (no change needed)

- **Create → league with your settings → invite link.** `LeagueInvite`, `joinCode`, `/join/{token}`, capacity
  checks and the post-draft join lock all work for best ball.
- **Draft types.** Snake, linear, offline and auto all create and run. Auction creates and runs live.
- **Scoring.** The weekly optimizer and the season finalizer score the same roster (parity tests pass).
- **Player photos, cards and stats** in the draft room, roster and matchup screens use the shared components.

## 3. Still broken — next fixes, in order

| # | What | Where | Size |
|---|---|---|---|
| A | **Trade tab shows when trades are off.** The league page gets a pruned list of settings keys, so it cannot see `bbTradesEnabled`. Add the column to the sidebar select census, then drop `trades` / `trade_ideas` in `LeagueShell` tab assembly. | `lib/league/clientLeagueSettings.ts` (`SIDEBAR_LEAGUE_FIELDS`), `app/league/[leagueId]/page.tsx` (`LIST_LEAGUE_SELECT`), `app/league/[leagueId]/LeagueShell.tsx` | S |
| B | **Season-total leagues are shown and pushed as head-to-head** ("You won your matchup"). | `NativeMatchupScreen.tsx:150`, `nativeResultNotify.ts:86-93` | M |
| C | **The matchup screen mid-week uses saved slots**, not the best-ball optimizer's current lineup. | `nativeMatchupCenter.ts:340-356` | M |
| D | **Best Ball tab:** no headshots, no player-card tap, no "points left on the bench" total. | `LeagueShell.tsx` Best Ball tab (~line 2876) | M |
| E | **No way to switch live / offline / auto after create**, and auto + auction stalls. | draft settings panel; auction runner | M |
| F | **Chimmy's live draft help is the redraft engine.** `bestball/ai/draftAssistant` exists with no caller; `buildLiveDraftBrainPayload` `mapDraftFormat` has no BEST_BALL. | `lib/draft-helper`, `lib/bestball/ai` | M |
| G | **Standalone mock draft has no best ball option.** | `MockDraftSleeperRoomClient.tsx` settings | S |
| H | **Draft recap has no best ball notes** (stacks, bye clusters, position counts). | draft recap builder | S |
| I | A settings save silently changes the draft rounds. | league settings save path | S |
| J | Four best ball AI stubs have no callers. | `lib/bestball/ai/*` | **Done: deleted.** Five tools (grade, leverage, power rankings, weekly health, storylines) returned fixed text or a fixed "B" and no screen called them. `draft-rec` stays: it is a real engine. |

## 4. Decisions needed from you

1. **ADP for best ball.** AF ADP files best ball drafts under redraft ADP (`lib/adp/draftContextKey.ts`). A separate
   best ball board is more accurate (no K/DEF, deeper benches). But AF ADP never falls back to market ADP, so a new
   board shows blanks until enough best ball drafts exist. *Recommend:* split it, and show market ADP labelled
   "Market" until the AF board has samples. **Decided 2026-12-04: split it — #4586.**
2. **Pick trading in best ball drafts.** It is on by default (`DraftUISettingsResolver.ts:92`) while best ball
   trades default off. *Recommend:* off by default, a commissioner toggle. **Decided 2026-12-04: off by default in
   Classic Best Ball, the commissioner can switch it on — #4587.**
3. **Reversal range.** The engine allows 2RR up to the last round; the create picker offers 3–7. *Recommend:* keep 3–7
   in the UI, accept the wider range from the API. **Decided 2026-12-04: as recommended; no change needed.**
4. **NFL 3RR default for API and legacy callers** (`lib/bestball/rules.ts:377`). The wizard now defaults off.
   *Recommend:* off everywhere. **Decided 2026-12-04: off everywhere — this branch turns off both default sources,
   `getDefaultBestBallSettings` and the preset contract in `lib/league-concepts/bestBallDefaults.ts`.**
5. ~~**Dynasty best ball**~~ **Built (see section 8).** One piece left from this item: renewing a Classic Best Ball
   league *into* dynasty still keeps `bestBallMode` (`renew/route.ts:553-563`), so it becomes a Best Ball league with
   dynasty columns rather than a dynasty best ball league.

Odd team sizes (Commissioner tier) apply to best ball the same as redraft; nothing to decide unless you want
best ball to differ.

## 5. How AF compares

| | Underdog | Sleeper | Yahoo | FFPC | MFL | DraftKings | **AF today** |
|---|---|---|---|---|---|---|---|
| Rounds (NFL) | 18 | league-set | league-set | 28 | league-set | 20 | **18** |
| Reversal (3RR) | — | yes | — | — | yes | — | **3RR–7RR** (new) |
| Dynasty best ball | — | — | — | yes | yes | — | **yes** (new) |
| Season-total format | tournaments | — | yes | yes | yes | tournaments | yes |
| Playoff weeks | 15–17 pods | league | league | yes | league | 15–17 | league |
| Waivers / FAAB | none | none | none | Best Ball Plus | optional | none | optional (off) |
| Exposure / stacks | 3rd-party | — | — | — | — | — | Chimmy (gated) |
| Lineup alerts | none | none | none | none | none | none | **none** (fixed) |

What they do well that AF does not yet: Underdog's tournament pods and advance rates; FFPC's TE premium and
"Best Ball Plus" FAAB; MFL's full dynasty best ball.

## 6. Ways to make best ball AF's own

Ranked by value for the work:

1. **"Who counted" card** — each week, which of your players scored for you and who sat on the bench, with the
   bench points. Nobody shows this well; it is the best ball story.
2. **Dynasty best ball done right** — see decision 5. MFL has it with a dated UI; nobody else.
3. **Stack and exposure meter in the draft room** — Underdog players use outside tools for this. AF can show it live.
4. **Chimmy draft grade and uniqueness** after the draft, posted to league chat.
5. **Advance odds** for leagues with playoffs: your chance to make it, updated weekly.
6. **Fair-clock kit** for slow drafts: autopick from your rankings, a nightly pause window.
7. **League of leagues ("AF Mania")** — many best ball leagues feeding one tournament, the way Underdog's pods work.
8. **Cutline mode** — season-total with the bottom team cut each week (best ball Guilly, already built, sold as its
   own format).
9. **Cross-sport best ball** — one roster across NFL and NBA, scored by the week.
10. **Storyline awards** — "most points on the bench", "best late-round pick", from the same week data.

Other league types best ball fits: **dynasty** (decision 5), **devy / C2C** (best ball on the pro side, keeps the
college side simple), and **playoff-only** leagues (draft in January, best ball over the playoff weeks).

## 7. How this was checked

- Every fix has a test; every new test was turned red by restoring the old code, then the code was restored and
  byte-compared.
- Related suites: 923 tests across best ball, league defaults, create, scoring and health (1 timeout under load,
  passes alone); 5,065 tests across drafts, mock drafts, league creation and the live draft engine. Three
  failures there are not from this branch: two fail identically on the untouched base commit, and the third
  passes every assertion with a longer timeout (it loads the whole draft route inside a 30-second limit, and
  takes about 29 seconds on base too).
- TypeScript: the repo's error ratchet reads 117 errors against its committed baseline of 117, so no file gained an
  error. The new `/e2e/best-ball-create` harness is excluded from that check, so it was compiled on its own (it was
  confirmed to be in the compile set): zero errors in it.
- Light mode, seen in the screenshots and not from this branch: in the harness the draft board's header and labels
  go dark-on-dark (the live room keeps its own dark theme, so this may be harness-only), and Quick Create's
  Create button has dark text on purple.

## 8. Dynasty best ball (built)

A dynasty league with a "Best ball lineups" switch. Built the way best ball Guilly is built: it stays a dynasty
league (rookie drafts, taxi, future picks, trades) and only its lineups change.

| Part | What it does | Where |
|---|---|---|
| Saved shape | A dynasty league plus `settings.best_ball` and `settings.dynasty_best_ball`. Never `bestBallMode`. The second key is what separates it from an imported Sleeper best ball league, whose provider sets the lineup. | `lib/dynasty/dynastyBestBall.ts` |
| Create | A "Best ball lineups" box in the wizard for a pro dynasty league (not devy, C2C or IDP). | `CreateLeagueWizard.tsx`, `submit.ts`, `createCanonicalLeagueInTransaction.ts` |
| Commissioner | The same switch on League Settings → General, under "Lineups". Changeable until the draft starts, then locked. | `GeneralTab.tsx`, `execute-league-settings-patch.ts` |
| Season | Scoring, lineup saves and the Team tab's lineup editor follow the one test (`lineupSetsItself`); lineup alerts and lineup reminders read the `best_ball` flag. Both say best ball. Rookie draft order by max points works unchanged (best ball's points are already the max). | `guillotineBestBall.ts`, `bestBallLeagueState.ts` (new `dynasty` shape) |
| Trades | On, as in any dynasty. Classic Best Ball refuses trades because one trade path moved the roster row whole. Dynasty trades go through the league trade engine, which closes the sender's row and opens the receiver's at the trade time, so each team is scored for the part of the week it held the player. A player whose game has started cannot be traded that week. | `tradeProcessor.ts` → `redraftRosterMoveSync.ts` |
| Health meter | No missed lineups; trades and waivers still count, as in any dynasty league. | `commissionerHubHealth.ts` |
| Renewal | Keeps all settings, so both keys carry into next season. | `renew/route.ts` (unchanged) |
