# Known Gaps — append here instead of probing

**Purpose:** record what we don't know so nobody re-probes the API to rediscover it.

**Status values:** `UNVERIFIED` (never probed) · `PROBE_PENDING` (queued for next capture) · `RESOLVED` (fixture committed) · `WONTFIX` (vendor doesn't have it)

> **Updated 2026-08-16** after (a) vendor Q&A on Discord and (b) extraction of the new
> pre-release OpenAPI spec at `docs.datafeeds.rolling-insights.com`.
> See `VENDOR-QA.md` for the full exchange. Several gaps below are now RESOLVED.

---

## ✅ RESOLVED 2026-08-16 — do not re-probe or re-ask

| ID | Was | Resolution | Source |
|---|---|---|---|
| `G-01`..`G-04` | Field names for NHL / NCAAFB / NCAABB / SOCCER live | **Available in the new OpenAPI spec.** 84 paths fully typed. Extract per sport as needed rather than probing. | new spec |
| `G-06` | `/injuries` field list | **RESOLVED — five flat fields only:** `player`, `player_id`, `injury`, `date_injured`, `returns`. Envelope `data.NFL[] → {team, team_id, injuries[]}`. | new spec |
| `G-09` | Does `RS-DATA-TYPE` header exist? | **Not in the new spec.** No custom response headers documented anywhere. **Do not depend on it.** | new spec |
| `G-11` | Does `/play-by-play` 404 for NHL/NCAAFB? | **Confirmed: PBP is MLB/NBA/NFL only** in the new docs. Not a client-side guard — the endpoints don't exist. `WONTFIX`. | new spec |
| `G-12` | Live latency quantified? | Still unquantified, but **webhooks exist** (see `N-01`) which makes polling latency moot. | vendor |
| — | Is `full_box.current` populated live? | **YES.** Vendor: populated while live, `null` once complete. **The all-null payload observed was a final-state payload — expected behaviour, not a bug.** | vendor |
| — | Is PBP a separate paid package? | **NO — included with the Live Feed tier.** Removes a cost line. | vendor |
| — | Practice participation (DNP/Limited/Full)? | **❌ DOES NOT EXIST.** Spec search: `practice` = 41 hits, all "Best practices" prose. `participation`/`DNP`/`Limited` = 0. No day-of-week fields. Parse NFL.com reports instead. `WONTFIX`. | new spec |
| — | Injury update speed vs beat reporters? | **Much slower — twice a day.** Daily each morning + ~T-1h per game. Official team reports only, explicitly no reporter tweets. **Revise polling from 35s down.** | vendor |
| — | Projections / rest-of-season? | **❌ NO.** On roadmap only. `WONTFIX` for planning. | vendor |
| — | ADP / trade / dynasty values? | **❌ NO.** Vendor leaves calculated values to customers. `WONTFIX`. | vendor |

---

## 🆕 NEW gaps opened 2026-08-16

| ID | Gap | Status | Blocks | Notes |
|---|---|---|---|---|
| `N-01` | **Webhook contract is entirely undocumented** | BLOCKING | webhook implementation | Vendor confirmed webhooks exist (support-ticket provisioned), but the new spec's `webhooks:` key is literally `{}` and "webhook" appears exactly once in 84 paths — that empty key. Need: payload schema, event types, **whether corrections fire webhooks**, HMAC scheme, retry policy, delivery guarantee, subscription granularity. **Do not build until this is in writing.** |
| `N-02` | **The 304 contradiction** | UNRESOLVED | nothing (we're safe either way) | Skill repo: *"Treat 304 as a cache problem, not a success."* New spec `NotModified` component: *"valid request with no new data to return (empty result set)"* — **opposite readings.** Also 304 is declared on only 14/84 operations, **all DARTS and PGA**; `/live/NFL` declares just `[200,401,403]`. Our cache-bust + hash-diff approach is correct under both readings, so this is a documentation question, not a blocker. |
| `N-03` | `/live` rate limit, and whether 304 counts against it | ASKED, NOT ANSWERED | nothing currently | New spec has zero occurrences of rate limit / 429 / throttle / quota, and declares no 429 on any operation. Follow up via support ticket. |
| `N-04` | `details.distance` semantics (play-by-play) | UNVERIFIED | nothing | Sample showed `0` on a play where `yardsToGo` was `10`. **Do not assume it equals yards-to-go.** |
| `N-05` | `players[].metadata.context` / `.eventType` / `.hasTeamPrefix` semantics | UNVERIFIED | nothing | Fields exist and are typed; prose descriptions not extracted. |
| `N-06` | Is `players[].role == 'fumbler'` the player who fumbled, or who forced it? | UNVERIFIED | IDP forced-fumble alerts | Ambiguous naming. Cross-check against `description` on a real play. |
| `N-07` | Is `sequence` safe as an incremental cursor? | UNVERIFIED | PBP delta fetching | **Non-contiguous** in samples (NFL 2, MLB 41, NBA 6). Spec doesn't state contiguity. Treat as high-water mark; re-read the full plays array each poll. |
| `N-08` | DK fantasy-points calculation breakdown | NOT EXTRACTED | nothing | Documented in the new docs under Player Stats / Team Stats. Moot — we score from raw stats. |
| `N-09` | `returns` field normalization | OPEN (our work) | injury display | Free-form prose, no enum: "Probable", "60-Day IL", "Questionable For Start Of Training Camp", "TBA". Needs our own normalization layer. |
| `N-10` | `date_injured` format varies by sport | OPEN (our work) | injury parsing | Not ISO and inconsistent: `"2026-1-29"` (NFL, unpadded), `"2026-04-15"` (MLB), `"Jul 20, 2026"` (SOCCER). |
| `N-11` | `player_id` type varies by sport | OPEN (our work) | joins | **STRING** for NFL/MLB/NBA/NHL, **INTEGER** for SOCCER. PBP `players[].id` is an **INTEGER** for NFL. Cast explicitly on every join. |
| `N-12` | GraphQL API | NOT MODELLED | nothing | New docs mention a separate GraphQL API — OAuth2 client-credentials, `Authorization: Bearer`, Apollo Sandbox at `datafeeds.rolling-insights.com/graphql`. Deliberately excluded from the OpenAPI spec. Only NFL and MLB per the older skill repo. Ignore unless REST becomes limiting. |
| `N-13` | `season_type` labels for non-regular games in MLB / NBA / NHL `/live` | UNVERIFIED — do not probe | preseason/playoff separation in `player_game_stats` | Only `"Regular Season"` is measured (every game in the three fixtures); the contract lists `Preseason`/playoff labels for NFL only. `lib/sports-data/riSeasonType.ts` classifies known spellings and returns `null` for anything else, and the ingest reports unrecognised labels (`unrecognizedSeasonTypes`) — read the first NHL preseason / MLB postseason run summary rather than probing. Opened 2026-09-24 when 619 NHL preseason rows were found unmarked in season 2026. **NCAABB measured 2026-09-24: `"Postseason"`** (the NCAA Tournament final, `fixtures/live.NCAABB.json`), which the classifier already maps to `post`. |
| `N-14` | NCAABB `/player-stats` season totals stop ~mid-December | ASK THE VENDOR — do not probe | any college-basketball season answer | Measured on our stored copy (`fantasy_stat_lines`, season 2025 = 2025-26, re-fetched 2026-09-24): median per-team max `games_played` **11** (p90 13) against a median **32** team games in ESPN's standings. Duke went 32-2; Cameron Boozer shows 12 GP. The players in the April final (`fixtures/live.NCAABB.json`) show 11-13 GP. `minutes` is non-zero on only 2,496 of 4,732 rows. `/live` DOES return late-season games, so per-game lines can rebuild the season. **Never present these totals as a season.** |
| `N-15` | NCAABB `/live` player box can omit players | OPEN (vendor) | college game logs | In the fixture UConn scored 63 but its 6 box lines sum to 50; Michigan's 8 lines sum to its 69. Compare `sum(points)` with `full_box.<side>.score` per game when ingesting, and report the gap rather than trusting the box to be whole. |
| `N-16` | `schedule-season/2026/NCAABB` returns 304 | OPEN — do not probe; the daily sync reports it | NCAAB week finalizing for 2026-27 | 304 twice on `RSC_TOKEN2` (the entitled account) on 2026-09-24, while 2025 returned 6,027 games — most likely the 2026-27 schedule is not published yet (N-02: a 304 can mean not-yet-started). `lib/sports-data/riSeasonSchedule.ts` writes NOTHING on a 304 and records it in the multi-sport run's `metadata.schedule`; read that rather than re-probing. Until it returns 200, NCAAB weeks cannot seal (the finalizer refuses an unsynced schedule). |
| `N-17` | 🛑 **What player `status: ACT` means DIFFERS BY SPORT** — measured on our stored rows 2026-10-01, no probe | MEASURED | anything that reads `ACT` as "current roster" | **NCAAFB: it IS the current roster.** Median 106 `ACT` per school (p90 119; Navy/Army ~190 are genuinely large squads). Of RI rows whose name + school match a player now in the NFL, 3,611 are `INACT` vs 211 `ACT`, and many of those 211 are namesakes/sons (Antonio Cromartie Jr., FSU). Summer 2026 transfers are `ACT` at the NEW school and `INACT` at the old (Raiola→Oregon, Lagway→Baylor, Leavitt→LSU, Mateer→Oklahoma); 2026 draftees are `INACT` (Klubnik, Tate, Allar, Nussmeier). It is MORE current than our CFBD `SportsPlayer` pool (fetched 2026-06-26, still has Raiola at Nebraska). Stale `ACT` rows survive at some FCS schools (Dartmouth, Wagner, William & Mary). **NCAABB: it is NOT** — Duke has 38 `ACT` rows, 33 absent from ESPN's 2026-27 roster, including players gone for years, and 2026-27 newcomers are missing entirely (`contracts/espn/GAPS.md` M-01/M-02) — consistent with N-16, the 2026-27 NCAABB season not being published yet. Re-measure NCAABB once N-16 returns 200. |
| `N-18` | 🛑 **NFL `/play-by-play` `players[]` stopped carrying `id` (and `teamAbbr`) — measured on our cached feed 2026-10-11, no probe** | OPEN — ask vendor | play-by-play identity joins (headshots, position, club, player card, "your starter" matching) | A read-only look at `sports_data_cache` `pbp:feed:NFL`: of the 20 newest plays, **19 carry the parser's `name:` fallback** (every play detected from ~22:25Z on 2026-10-11; the last with an id was 22:21Z), and every play's team is null. Our parser (`rollingInsightsPlayByPlay.ts`) had not changed since before 10-09, so the payload changed — but we cannot tell from stored data whether `id` is now null, absent, or a non-integer (the parser read only JSON numbers; it now also accepts a numeric string). Names also arrive as short forms ("A.St", "S.La"). Mitigation in our code: plays with no id are matched by FULL name to exactly one NFL `PlayerIdentityMap` row (11 of 12 distinct names on that feed; 0 ambiguous). **Ask the vendor** whether `players[].id`/`teamAbbr` are guaranteed on NFL plays; re-measure on the next NFL slate. |
| `N-23` | NFL `/player-stats` `regular_season.defense_fumble_recoveries` is sometimes the player's GAMES PLAYED — measured on our stored copy 2026-11-20, no probe | OPEN — ask vendor; mitigated in our code | team DEF FR column, IDP fumble-recovery scoring | `defense_fumble_recoveries` is documented as a TEAM stat (`live_team.defense`) but also appears on player season rows beside the documented player field `fumbles_recoveries`. Read-only on `player_season_stats`: when both are present they agree on most rows (2025: 92 agree, 20 differ), so adding them double-counts. On **52 rows (2024) and 61 (2025)** the value equals `games_played`, always with `snap_count_defense` 0 and no `fumbles_recoveries` (one DE: 16 in a 16-game season); summed by team, MIA showed 28. 2026 rows carry `defense_fumble_recoveries` only (no echoes yet). Our rule, `lib/providers/rollingInsightsFumbleRecoveries.ts`: prefer `fumbles_recoveries`; else take `defense_fumble_recoveries` unless it equals games played with zero defensive snaps; never add the two. Every 2025 team then totals 4–12. **Ask the vendor** what the player-row field means and why it echoes games played. |

---

## N-19 — NBA discipline play attribution (measured 2026-10-13)

`fixtures/play-by-play.NBA.json` captures one final 2026-03-15 NBA game (437 plays) via the documented one-time probe. Its only `technical_foul_committed` play is a delay-of-game technical with `players: []`; it has no flagrant foul example. Other fouls include both identified and unidentified participants. Player IDs on identified foul plays are numeric strings and must pass the verified provider registry. This proves the action exists in the feed, but **does not** prove complete player technical/flagrant attribution, zero-event coverage or how later stat corrections appear. Tournament default NBA scoring remains blocked until those contracts are verified and a full-current-game reconciliation is implemented. A local full-snapshot comparison now detects changes to plays when both snapshots are present; it does not prove the provider delivered every correction or resolve unattributed/team events. Do not infer a player from description text or set missing counts to zero.

---

## N-20 — rookies, prospects and draft data for MLB, NHL and NBA (recorded 2026-10-20, no probe)

**Status: OPEN — UNVERIFIED. Do not probe to settle it outside `scripts/probe.sh`.** Raised by the
redraft draft-pool work (Phase 3.2: "the NBA/NHL/MLB pool should include rookies and prospects,
labelled"). Read from this contract only; no API was called.

| Question | What the contract says | Confidence |
|---|---|---|
| Is there a minor-league (MiLB), junior-hockey (CHL/USHL) or European sport code? | **No.** `sports.codes` lists NHL, NBA, NFL, MLB, NCAABB, NCAAFB, SOCCER, DARTS, PGA only. | contract-level |
| Is there a draft / draft-pick / prospect endpoint? | **No.** The endpoint list is schedule*, live, play-by-play, team-info/stats, player-info/stats, injuries, depth-charts. | contract-level |
| Does `player-info/{MLB,NHL,NBA}` carry a draft year, draft round, debut date or years of experience? | **Unknown.** `player_info` documents path and query params only; there is no per-sport field list and **no fixture** for any sport. Our ingest (`lib/sports-data/rollingInsightsTeamsPlayers.ts`) reads nothing draft- or experience-shaped, and `lib/providers/rollingInsightsDocsRegistry.ts` lists `rookie`, `yearsExperience`, `draftYear` as `missingFromDoc`. | none |

**What it blocks.** NHL draftees/prospects and MLB minor leaguers in any draft pool (nothing we
pay for supplies those players at all), and a sourced rookie label for NHL and MLB pros. NBA rookie
labelling now reads `SportsPlayer.yearsExp` (see `lib/draft-room/nonNflRookieFields.ts`), but no RI
writer fills that column — if `player-info` exposes experience it would be the cheapest filler.

**How to resolve, in order.** (1) Ask the vendor whether `player-info` returns draft/debut/experience
fields for MLB, NHL and NBA. (2) Or, as decision D-6 in `docs/DYNASTY_PROSPECT_DATA_PLAN.md`, run
`scripts/probe.sh player-info <SPORT>` on **`RSC_TOKEN2`** (these three sports are not on the first
account) and commit the fixtures in the same change. Prospects themselves (MiLB, NHL rights holders)
need a different vendor; that is §3 of the same plan and an owner decision.

---

## N-21 — how much MLB / NBA / NHL season history we store (measured 2026-10-20, read-only SQL, no probe)

**Status: MEASURED.** Asked because the rookie verdicts in `lib/draft-room/seasonStatsRookieStatus.ts`
and any "no prior rows means rookie" rule are only as good as the seasons behind them. Distinct
players with a regular-season appearance (games played > 0), by table and season (start year):

| sport | `player_season_stats` `rolling_insights` | `fantasy_stat_lines` `rolling_insights` week 0 | `player_game_stats` `rolling_insights_live` |
|---|---|---|---|
| NBA | 2025: 591 | 2025: 591 | 2026 only, preseason (from 2026-10-03) |
| NHL | 2026: 763 (in progress) | 2025: 1,040 · 2026: 836 | 2026 only |
| MLB | 2026: 2,759 rows (1,986 players with games across all three tables) | 2025: 1,469 · 2026: 1,986 | 2026 only |

TheSportsDB rows in `player_season_stats` go back to 1999 (MLB) but cover a few hundred players a
season at most and are deliberately not read (`contracts/thesportsdb/GAPS.md` G-15).

**What it means today.**
- **One complete prior season at most, per sport.** Under a one-season lookback, "active and no
  2025 appearance" named 111 NBA players as rookies for 2026, including Tyrese Haliburton (missed
  2025-26 injured), James Johnson, Georges Niang, Trey Lyles and Elfrid Payton. Absence of rows is
  not evidence of a rookie at this depth. This is why no history-derived `SportsPlayer.yearsExp` is
  written: a known `yearsExp` also outranks the official per-sport rookie verdict in the pool, so a
  season-count rule would override the NHL 25-game and MLB 130-AB rules rather than inform them.
- **NHL and MLB verdicts read nothing prior for a 2026 league.** `loadSeasonStatsRookieVerdicts`
  reads only `player_season_stats`, whose RI rows for those two sports exist only for 2026 (the mirror
  into that table is recent; see the 2026-10-17 note in `lib/stats/rollingInsightsPlayerStats.ts`). Their 2025 seasons sit in `fantasy_stat_lines` only, so every NHL and
  MLB player is `unknown` where 2025 games would prove many `not_rookie`.

**How to resolve.** Re-run the existing ingestion for explicit past seasons:
`/api/cron/import-stat-lines?sport=NHL&season=2025` (and `MLB`, and `NBA`/`NHL`/`MLB` for 2022-2024).
An explicit season disables the bootstrap fallback and goes through the same mirror into
`player_season_stats`, keyed by RI id, so no identity resolution drops rows. ⚠ Unverified: whether
`player-stats/{season}` serves past seasons for these sports on `RSC_TOKEN2` (NFL 2025 was probed);
a 304 or 0 rows is reported, not written. Three or more stored prior seasons is roughly where an
absence starts to mean something for NBA; MLB's rule needs every season since age 16.

---

## N-22 — how `/live` NHL scores a shootout, and whether it marks OT (recorded 2026-10-26, no probe)

**Status: OPEN — ask the vendor; do not probe.** The NHL goalie win is now derived from the box
(`riWinningTeam` in `lib/sports-data/rollingInsightsGameLogs.ts`, `derivedNhlWin` in
`lib/scoring-runtime/dailySportStatNormalization.ts`) because the vendor credited no goalie with
the win in 68 of 179 regular-season 2026 games. `fixtures/live.NHL.json` holds six regulation
finals only, so two things are unknown:

1. **Does `full_box.<side>.score` include the shootout winner's extra goal** (the NHL convention,
   e.g. 3-2), or does it show the tie (2-2)? The derivation handles both: unequal scores decide it;
   a tie is settled only by the box's own goalie decisions or skater `shootout_goals`, and is left
   alone when those are absent or disagree. With the decisions missing (weeks 1–2), a shootout game
   shown as a tie derives no win — safe, but short.
2. **Does `quarter_scores` carry an OT or shootout key?** Without it, a regulation loss cannot be
   told from an OT/SO loss, which is why `loss` / `overtime_loss` are NOT derived even though they
   are short in the same games. The goalie's clock (> 60:00) is not reliable enough: the vendor
   prints `"0"` and `59:50` for full games.

**How to resolve.** Ask the vendor. Or, when a `/live` NHL date containing a shootout game is next
captured through `scripts/probe.sh`, commit it as a second fixture in the same change.

### ✉️ VENDOR ANSWERED 2026-10-27 (Aidan, Rolling Insights support, by email) — partly resolved

1. **Score: ANSWERED — it includes the shootout winner's extra goal.** Their example: Detroit beat
   Edmonton 4–3 in a shootout and the final reads 4–3, not 3–3. So a FINAL `/live` NHL box should never
   show a tie, and `riWinningTeam`'s unequal-score path decides every completed game. The tie-handling
   branch stays as a guard for in-progress or malformed rows, not as the normal shootout path.
2. **`quarter_scores`: PARTLY ANSWERED — there is an `SO` section** holding the shootout goals. That is
   enough to tell a **shootout** loss from a regulation one. Still unanswered: whether an **OT** key
   exists, so an overtime (non-shootout) loss still cannot be told from a regulation loss, and the
   shape of the `SO` value (a number per side, or an object) is not captured. Do not derive
   `overtime_loss` from `SO` alone until a shootout game is in a fixture.
3. **`shootout_goals` (skater field, 0 in every stored season): NOT ANSWERED.** Treat it as
   unpopulated; read shootout goals from `quarter_scores.SO` instead once its shape is captured.

Status: score convention RESOLVED (vendor statement, not yet fixture-verified); OT key and `SO` shape
still OPEN. The cheapest way to close both: the next `scripts/probe.sh` capture of a `/live` NHL date
with a shootout game, committed as a fixture.

---

## Blocking — resolve before shipping that sport

| ID | Gap | Status | Blocks | How to resolve |
|---|---|---|---|---|
| `G-01` | Field names in `/live` for **NHL** | **RESOLVED** | — | `fixtures/live.NHL.json` — probed 2026-03-15 on `RSC_TOKEN2`, 6 games, full player box. Fields in `ENDPOINTS.yaml → fields.NHL`. ⚠ NHL nests `player_box.<side>.{goalies\|skaters}.<player_id>`, one level deeper than NBA/MLB. |
| `G-01b` | Are **NBA / NHL** actually entitled on `RSC_TOKEN2`? | **RESOLVED — yes** | NBA + NHL scoring | Probed 2026-03-15 with `RSC_TOKEN2`: NBA HTTP 200 / 7 games, NHL HTTP 200 / 6 games, both with full player box. Recorded because this question has been answered WRONGLY twice by probing with the first token only — see `N-02` and the CLAUDE.md credential table. A single-credential probe cannot answer "do we have this sport". |
| `G-02` | Field names in `/live` for **NCAAFB** | SHAPE VERIFIED 2026-10-05 | Advanced scoring still incomplete | `fixtures/live.NCAAFB.json`: 54 games / 3,588 player lines, 2026-10-03. See follow-up below. |
| `G-03` | Field names in `/live` for **NCAABB** | **RESOLVED 2026-09-24** | — | `fixtures/live.NCAABB.json` — `probe.sh live NCAAB "" 2026-04-06` on `RSC_TOKEN2`, 1 game (the national final). NBA's shape: `player_box.<side>.<player_id>`, no group level. Fields in `ENDPOINTS.yaml → fields.NCAABB`. ⚠ One game only — see N-15 before trusting a box to be complete. |
| `G-04` | Field names in `/live` for **SOCCER** (all 3 leagues) | PARTIAL 2026-09-28 — no fixture | Soccer scoring | Still no `/live` fixture. What the ingest STORES was read off production `player_game_stats` instead (4,159 rows, EPL + La Liga + Serie A): groups `fielders` / `goalkeepers`, and the fields listed in `lib/scoring-runtime/soccerStatNormalization.ts`. That is the ingest's output, not the vendor payload — capture `probe.sh live SOCCER EPL <matchday>` to close this. |
| `G-05` | `game_id` format for NHL / NCAAFB / NCAABB / SOCCER | SOCCER resolved 2026-09-28 | Per-game polling | SOCCER: `YYYYMMDD-<home>-<away>`, the date being the kickoff's US Eastern day (all 1,140 live rows of `fixtures/schedule-season.SOCCER.*.json`). |
| `G-06` | **`/injuries` field list** for NFL beyond the 5 known keys | PARTIAL | Injury detail | Known: `player`, `player_id`, `injury`, `date_injured`, `returns`. Probe for more. |
| `G-07` | `/depth-charts` field list — **all sports** | UNVERIFIED | Depth-chart features | Probe NFL first. ⚠ 2026-11-26: `data.NBA` came back as an OBJECT (30 entries), not a list, and `probe.sh`'s field listing crashed on it (`KeyError: 0`) BEFORE writing the fixture, so a depth-chart capture cannot be saved until the probe handles an object envelope. |

## Non-blocking but worth resolving

| ID | Gap | Status | Notes |
|---|---|---|---|
| `G-08` | In `game_id` = `YYYYMMDD-{n}-{n}`, is the first number **home or away**? | ✅ **RESOLVED 2026-08-26 — it is `{away}-{home}`** | **The earlier guess was BACKWARDS.** 15 of 15 MLB games in `fixtures/live.MLB.json` are `{away_team_id}-{home_team_id}`, cross-checked against `full_box.home_team.team_id` / `full_box.away_team.team_id` in the same payload; ZERO matched `{home}-{away}`. Anything codified on the old "weak sample" renders every matchup reversed. Confirmed for MLB only — re-check per sport. |
| `G-09` | Does `RS-DATA-TYPE` response header actually exist? | CONTRADICTED | Notion docs mention it (`LIVE-DATA`, `INJURY-REPORTS`). The vendor's own skill repo documents **no** custom response headers. **Do not depend on it either way.** |
| `G-10` | Are NCAAFB/NCAABB injuries genuinely absent, or just undocumented? | UNVERIFIED | Vendor instructs agents not to call them — that's **policy, not a 404 guarantee**. Worth one probe before hard-coding unavailability. |
| `G-11` | Does `/play-by-play` really 404 for NHL/NCAAFB? | UNVERIFIED | Same reasoning as G-10. Vendor scripts hard-block it client-side, which tells us nothing about the server. |
| `G-12` | Actual observed live latency vs broadcast | UNVERIFIED | Vendor says "medium-latency", never quantified. **Measure during the 30-day trial.** Drives UX promises. |
| `G-13` | Payload size of a league-wide `/live` call on a full slate | UNVERIFIED | Determines whether league-wide polling beats per-game (see INTEGRATION.md §4). |
| `G-14` | 304 frequency under 35s cache-busted polling | UNVERIFIED | If busting works, should be ~0. Track via `v_feed_health.cache_304_last_hour`. |
| `G-15` | `season_type` / `status` enum values for non-NFL sports | UNVERIFIED | NFL enums are documented. Others assumed similar — verify. |
| `G-16` | Whether `/team-stats/{SPORT}` (season-less) works per sport | PARTIAL | Documented default only for PGA and DARTS. |

## Vendor doesn't have it — `WONTFIX`, do not probe

| Gap | Confirmed by |
|---|---|
| Play-by-play for NHL, NCAAFB, NCAABB, SOCCER, DARTS, PGA | Support matrix, 4 independent statements in skill repo |
| Injuries / depth charts for NCAAFB, NCAABB, SOCCER, DARTS, PGA | Support matrix |
| **Depth charts for NCAAFB — MEASURED absent, 2026-11-26** | `FORCE=1 ./probe.sh depth-charts NCAAFB` with `ROLLING_INSIGHTS_RSC_TOKEN2` (the account that holds college football) → **HTTP 404**, on both the contract base URL and `ROLLING_INSIGHTS_REST_BASE_URL` (same host). Positive control, same token and URL: `depth-charts NBA` → **200, 30 teams**. So the 404 is the feed, not the token. AllFantasy derives a usage order from CFBD box scores instead (`lib/college/usageDepth.ts`); CFBD has no depth-chart endpoint either. No fixture: a 404 is refused by the probe. |
| Player season stats for SOCCER | Support matrix |
| Team info / team stats for DARTS, PGA | Support matrix |
| Odds endpoints — any sport | Vendor FAQ: "Do you have Odds data? No" |
| Projection endpoints — any sport | Vendor FAQ: "We do not offer projection stats" |
| Bundesliga, Ligue 1, Champions League, MLS | 0 hits in Euro Soccer doc; pricing lists only EPL/LALIGA/SERIEA |
| Practice-participation grid (DNP/Limited/Full) | Injury payload has `returns` status only |
| A fantasy endpoint | Fantasy values are fields inside football payloads only |
| GraphQL for anything except NFL and MLB | Skill repo excludes GraphQL entirely |

---

## Probe protocol

When you genuinely need to resolve a gap:

1. Run `scripts/probe.sh <endpoint> <SPORT> [league]`
2. Commit the response to `fixtures/<endpoint>.<SPORT>[.<LEAGUE>].json`
3. Insert/update the row in `ri.contract_probe_log`
4. Update `ENDPOINTS.yaml` `fields:` with the discovered field list and raise its `confidence`
5. Move the row above to `RESOLVED` with the fixture path
6. **Commit all of it in one change.** A probe whose result isn't committed will be repeated.

**Probe on a game day.** Off-day probes return empty arrays and teach you nothing about payload shape — that ambiguity is the original source of the re-probing loop.


---

## ✅ ANSWERED 2026-08-18 — `N-03` rate limit

**Vendor answer, relayed by the account owner: as many calls as necessary.** No
quota, no throttle.

⚠ PROVENANCE. This is a verbal answer from Rolling Insights relayed through the
account owner, NOT a line in the OpenAPI spec — that spec still declares no 429 on
any operation and contains zero occurrences of "rate limit". Authoritative for
planning; UNVERIFIED in writing. If a 429 ever appears in production this note is
why nobody expected it, and it should go back to the vendor rather than being
silently backed off.

**What it unblocks:** the §4 polling plan in INTEGRATION.md at full rate — `/live`
and `/play-by-play` both at 35s while a game is in progress. That plan's
call-volume estimate (~14,000 on a 13-game Sunday, ~85% of it per-game
play-by-play) carried "confirm during the trial". Confirmed.

**What it does NOT change:** `/injuries` still moves to hourly. That was never a
quota decision — the feed is collected twice a day, so polling it faster buys
nothing no matter how many calls are permitted.

---

## 📏 MEASURED 2026-08-27 — `N-02` RESOLVED IN PRACTICE: **304 can mean NOT SUBSCRIBED**

### The controlled result

**This deployment holds TWO Rolling Insights accounts with DISJOINT sport coverage.** Same URL,
same headers, same millisecond buster, retried once — the ONLY variable is which `RSC_token` is
sent. `team-info/{SPORT}`, measured directly:

| credential | NFL | MLB | NBA | NHL | NCAABB | NCAAFB | SOCCER (EPL·LALIGA·SERIEA) |
|---|---|---|---|---|---|---|---|
| `ROLLING_INSIGHTS_RSC_TOKEN`  | **200** | 304 | 304 | 304 | 304 | 304 | 304 |
| `ROLLING_INSIGHTS_RSC_TOKEN2` | 304 | **200** | **200** | **200** | **200** | **200** | **200** |

That is a proper control, not an inference. **A 304 from this vendor can mean "this account is not
subscribed to this sport"** — a third reading neither the skill repo ("cache artifact to defeat")
nor the OpenAPI spec ("valid request, empty result set") documents.

### There is also a LEGITIMATE 304, and it looks identical

On the entitled account, `player-stats/{season}/{SPORT}`:

| | 2026 | 2025 |
|---|---|---|
| MLB | 200 | 200 |
| NBA | **304** | 200 |
| NHL | **304** | 200 |

NBA and NHL 2026 had not tipped off in August. So 304 there means *not yet started*. **Three
distinct causes, one status code, no way to tell them apart from the response alone.**

### The rule that survives all three

1. Send no-cache headers + a fresh millisecond buster. Retry once. (kills the cache reading)
2. Still 304 → **try the other credential**. (kills the entitlement reading)
3. Still 304 → treat as UNCHANGED and fall back to the prior season. (handles not-yet-started)
4. **Never** write an emptiness on a 304, at any stage.

Implemented in `lib/workers/providers/rollingInsightsRest.ts` (`riCredentialsFor` + the two nested
escalations in `riFetch`). Normal cost is one request — the sport's own account is tried first.

### ⚠ The trap that cost real time here

The first reader took **the first token present and stopped**. `ROLLING_INSIGHTS_RSC_TOKEN` is
set, so `..._TOKEN2` was NEVER tried and all six sports on the second account 304'd forever — while
the pipeline reported itself healthy, because refusing to write on a 304 is correct behaviour. It
was honest about the wrong cause.

Compounding it: the non-NFL rows already in `SportsPlayer` are real, carry real RI player ids, and
are 15 hours to 119 days old. They read as proof of entitlement and are not.

### Still worth asking the vendor (do not probe)

*Should an unentitled sport return 401/403 rather than 304?* A 403 would be unambiguous and would
let a client report "not subscribed" instead of "unchanged". Until then, credential fallback is the
only way to tell them apart.

---

## ✅ CAPTURED 2026-08-26 — `/live` for **MLB** (`fixtures/live.MLB.json`)

15 completed games, via `scripts/probe.sh live MLB "" 2026-08-26`. Envelope `data.MLB`.

### The one thing worth reading twice

**The player box hangs off the GAME ROOT, not the team shell.**

```
game.player_box.{away_team|home_team}.{batting|pitching}.<PLAYER_ID> = { player, POS, AB, H, … }
```

Our first parser was written from the NBA hint in `rollingInsightsFieldMaps`
(`playerBox: 'player_box'`, listed under the team shell) and looked for
`full_box.<side>_team.player_box`. It found **zero games on a slate of fifteen**, while the
provider returned HTTP 200 with no error — so nothing failed, the pipeline just wrote nothing.

Three separate mistakes, all invisible:
1. `player_box` is a SIBLING of `full_box`, not a child of the team node.
2. The innermost level is an OBJECT KEYED BY PLAYER ID, not an array.
3. The entry carries **no `player_id` field at all** — the key IS the identifier. A parser
   requiring `player_id` drops every line even after it finds them.

⚠ **The batting/pitching FIELD names were already correct** in
`ROLLING_INSIGHTS_FIELD_MAPS.MLB`. What was missing was the SHELL PATH. A field map without a
shell path cannot parse a payload, and having one is easy to mistake for having both.

### Now pinned

`__tests__/sports-data/rolling-insights-game-logs.test.ts` asserts the parser against this
fixture, including "finds a game at all" — the exact silent failure above.

### Still unverified: `/live` for NBA, NHL, NCAABB, NCAAFB, SOCCER

`G-01`..`G-04` stay open. Those seasons were out of session on 2026-08-26, so probing then would
have captured an empty slate and taught nothing — which is the re-probing trap this file exists to
prevent. **Probe each on a game day for that sport.** The parser accepts both the id-keyed object
form and an array form until each has its own fixture; do not narrow it to the MLB shape.

#### 📌 2026-09-19 — `G-01` has a fantasy-scoring consumer, not just `/live` display

A consumer arrived. `lib/scoring-runtime/dailySportStatNormalization.ts` converts NBA/NHL game rows
into weekly fantasy stats, and `syncPlayerWeeklyScoresForRedraftSeason` dispatches to it.

It reads `player_game_stats.normalized_stat_map` — the table THIS module's own ingest writes on the
`?multiSport=1` schedule — not `playerGameLogCache`, which has no scheduled writer at all. That
choice is the difference between a pipeline that can work and one that reads an empty table while
reporting itself healthy.
Everything in that module that could be derived from committed sources was: the canonical output
keys are taken from `lib/sportConfig/configs/{nba,nhl}.ts` and a test asserts they match, so the
scoring engine can score whatever is produced.

✅ **THE PROVIDER SPELLINGS ARE NOW VERIFIED against the fixtures `36fcfe71f` committed.** This
section originally said they were unknowable and the alias tables were "assumed to be partly
wrong" — written from a branch that predated that commit. They were partly wrong, and the fixtures
said exactly how. Six corrections:

| canonical | guessed | measured |
|---|---|---|
| NBA `threes` | `three_pointERS_made` | `three_pointS_made` |
| NBA `reb` | `rebounds` | `total_rebounds` |
| NHL `ppp` | `power_play_points` | `power_play_goals` + `power_play_assists` |
| NHL `shp` | `short_handed_points` | `short_handed_goals` + `short_handed_assists` |
| NHL `g_win` | `wins` | `win` |
| NHL `g_ga` | `goals_against` | `goals_allowed` |

🛑 The special-teams pair is not a spelling fix: the feed carries **no `*_points` total at all**,
only the goal and assist halves, so a single-key alias could never have matched. They are summed.

⚠ `player_game_stats` is fed from the `/live` player box, so these fixtures DO cover the shape that
pipeline consumes — the earlier worry that a `/live` fixture might not resolve the
`/player-stats` shape does not apply on this path.

Two deliberate safety properties, so the guess cannot ship silently — this is the same failure the
MLB note above records, where a parser written from a sibling sport's hint returned zero rows
across fifteen games and said nothing:

- Unrecognized numeric keys are collected and reported on the sync summary
  (`Unrecognized NBA provider stat keys (alias table may be wrong): …`). A run that scores nobody
  **and** lists unmapped keys is an alias problem; a run that scores nobody and lists none is a
  genuinely empty week. Without the report those are identical.
- A player whose stats do not map is skipped, never written as zero, so a wrong table cannot
  persist wrong scores.
- `SEASON_CAPABLE_SPORTS` in `lib/sport-scope.ts` was NFL-only when this was written. Widening it
  claims a season can run to completion, and the mapping being right is necessary but not
  sufficient for that claim. (It now lists NHL and NCAAB, each with its evidence, and NBA — below.)

**What is left before the gate can move**, now that the spellings are verified: no NBA or NHL row
has ever reached `player_game_stats` (measured 2026-09-19 — NFL 253,054 / MLB 66,525 / SOCCER 3,322
/ **NBA 0 / NHL 0**), because neither season had started. NHL 2026-27 opens **2026-09-29** and NBA
**2026-10-20**, both recorded in `lib/season-week/dailySportSeasonStarts.ts`. So the remaining step
is observational, not a probe: after the opener, confirm rows land, confirm the sync reports no
unmapped keys, and then widen the gate.

⚠ **NBA's gate moved 2026-09-25, BEFORE its opener, so for NBA that observation is still OWED.**
The order above could not hold for NBA: the week finalizer only sweeps three weeks back
(`WEEK_FINALIZE_LOOKBACK_WEEKS`), so widening after calendar week 4 would leave week 1 unsealable
and every NBA league on week 1 for good. What stands in for the observation until then is that a
WHOLESALE wrong mapping or missing slate REFUSES rather than seals — `stat_coverage_below_floor`,
`no_games_on_slate` in the score-sync telemetry. A partial gap under the 0.8 coverage floor does
not refuse; it seals those starters at zero, which is what the first-week read is for. After 2026-10-20: confirm NBA rows land in
`player_game_stats`, and that the first NBA week seals. ⚠ "The sync lists no unmapped keys" is NOT
a usable check for NBA as written: unlike NCAAB (`NCAAB_KNOWN_UNSCORED`), NBA has no list of fields
it deliberately leaves unscored, so `fouls`, `minutes`, the `*_attempted` counts and the rebound
halves will always be listed. Read that warning for a key that looks like a SCORED stat instead.

#### 📏 MEASURED 2026-09-19 on prod (`icy-field-51189449`) — three more blockers, none about field names

The alias question above is NOT the only thing between these sports and a scored week. Measured
directly, because the first version of the consumer above assumed otherwise and was wrong:

- 🛑 **`weekOrRound` IS 0 ON EVERY DAILY-SPORT ROW.** All 66,525 MLB rows (April–September) and all
  3,322 SOCCER rows. NFL by contrast has a clean 1–18. The ingest says so itself: *"Football carries
  a real week; the daily sports do not, and 0 is this column's documented 'no week' value."*
  `lib/season-week/sportWeekSignal.ts` measured the same on the schedule feed — NBA writes 0, NHL
  writes 500 — and excludes both from `WEEK_SIGNAL_SPORTS` for it.
  **Selecting a daily sport by `weekOrRound` matches nothing, forever, and reports no error.**
  The consumer now selects on `gameDate` instead.
- 🛑 **`season` IS NOT DEPENDABLE EITHER.** One real NBA/NHL season is split across two values:
  `SportsGame` has NHL season 2026 holding 1,415 games spanning 2026-04-24 → 2027-04-11, while
  season 2027 holds the 7 games of 2026-09-19. Dropped from the filter for the same reason.
- 🛑 **`seasonType` IS NULL FOR EVERY NBA AND NHL GAME, SO PRESEASON CANNOT BE EXCLUDED BY IT.**
  The multi-sport ingest never reads `season_type` at all. Preseason exclusion therefore has to come
  from the date window: a window anchored on the regular-season opener cannot contain a September
  preseason game. That is a property, not a filter, and it is covered by a test.

✅ **The anchor that window needs is now recorded in code** —
`lib/season-week/dailySportSeasonStarts.ts`, NHL 2026-09-29 and NBA 2026-10-20. It is NOT in
`season_calendars`: that table holds **0 rows** in production (still true 2026-09-19) and the
`SeasonCalendar` model stores only MONTH granularity (`{ monthStart, monthEnd }`), so it cannot
express "opens on the 20th". Moving these there later needs a day-level column first.

Each date carries TWO independent sources, which is the bar for anything that silently mis-assigns a
whole season: the league's published schedule, and game density measured in production `SportsGame`
(NHL — no games on 28 Sep, resuming the 29th; NBA — none 18-19 Oct, then 2 on the 20th and a full
slate the 21st). An unrecorded season still returns null and the sync **declines naming the file to
edit**, rather than falling back to a nearby year.

⚠ Residual, pre-existing: `gameDate` is a UTC DATE derived from game time, so a late-evening Eastern
game lands on the following UTC date — the US-Eastern-vs-UTC trap this file already records for
`/live/{date}`. That shifts boundary games by a day at week edges. It belongs to the ingest, not to
the anchor.

---

## 📏 MEASURED 2026-08-28 — `/live/{date}` is keyed on the **US EASTERN** date

**A UTC date blinds the live feed every game night.** `buildRestPathCandidates` in
`lib/workers/providers/rolling-insights.ts` built the path from
`new Date().toISOString()`. Between **00:00Z and 04:00Z** — 8pm to midnight Eastern — that is
TOMORROW in the vendor's terms, and it answers:

    404 {"error":"Bad Request",
         "message":"You cannot request live data for future dates as there are no live games yet."}

That window is NFL primetime and the entire evening college slate. The endpoint this contract
calls PRIMARY for game day was dark exactly when games are played, every night, and the failure
was indistinguishable from a vendor outage.

Controlled, one variable, same token, same headers, same buster:

| path | result |
|---|---|
| `/live/2026-08-28/NFL` (UTC today) | 404 future-dates |
| `/live/2026-08-27/NFL` (Eastern today) | **200** — Steelers at Bills, `game_status: "1:50 2nd 4th & 10"` |

Fixed by formatting the date in `America/New_York`, with the previous Eastern day kept as a
fallback CANDIDATE — a late west-coast game runs past Eastern midnight and after the rollover
belongs to yesterday's date.

⚠ **UNRESOLVED (2026-12-29): the vendor's day seems to open about an hour after Eastern midnight.**
The college box read asks for the Eastern date every hour. At 05:45 UTC (00:45 Eastern) on 2026-12-29
both `/live/2026-12-29/NCAABB` and `/live/2026-12-29/NCAAFB` answered **HTTP 400**; one hour later the
same job had no complaint. The job failed at 05:45 UTC on each of the seven days from 2026-12-23. Midnight
Central (06:00 UTC) would fit. Read from production logs, not probed: the response body was not logged, so
the reason is inferred from the future-date refusal above. Ask the vendor which time zone opens a date.

⚠ **The cache-buster was ruled out before the date was blamed.** Removing `_` left the 404
unchanged, so this is not the buster and not `304_conflict`.

## ✅ ANSWERS the open vendor question above — **`/live` DOES disambiguate entitlement**

The `N-02` section asks: *"Should an unentitled sport return 401/403 rather than 304?"* On
`team-info` it does not. **On `/live/{date}/{SPORT}` it does**, with an explicit message:

    404 "You are not signed up for the sport you are requesting."

Measured 2026-08-28 on a PAST date, both credentials, disjoint exactly as the `N-02` table says:

| | `RSC_TOKEN` | `RSC_TOKEN2` |
|---|---|---|
| `/live/2026-08-27/NFL` | **200** (live game) | 404 not-signed-up |
| `/live/2026-08-27/NCAAFB` | 404 not-signed-up | **304** (entitled; empty) |

**So `/live` is the cheapest unambiguous entitlement probe this vendor offers** — a 404 with that
message is a definite "no", where a 304 anywhere else could be cache, entitlement, or no-data.

⚠ **ORDER OF CHECKS: the future-date check fires BEFORE the entitlement check.** Probing a FUTURE
date returns the date message and hides entitlement entirely. Always probe a PAST date when the
question is "are we subscribed".

🛑 **A CORRECTION, RECORDED SO NOBODY REPEATS IT.** This session first concluded "the RI
subscription does not include college football" — from a probe that hard-coded
`ROLLING_INSIGHTS_RSC_TOKEN` and stopped. That is exactly the trap `N-02` already documents
("the first reader took the first token present and stopped"). **NCAAFB IS entitled, on
`RSC_TOKEN2`.** A single-credential probe cannot answer an entitlement question on this
deployment — `riCredentialsFor` exists for this reason, and any ad-hoc probe must iterate
credentials the same way.

---

## `age` on the player payload is a DATE, not an age — inferred, not documented

**Status: UNRESOLVED in the contract. Inferred from production data, never probed.**
`ENDPOINTS.yaml` does not describe the player object's `age` field.

`lib/sports-data/rollingInsightsTeamsPlayers` stored it with a generic `intOf`, which does
`parseInt(s.replace(/[^0-9-]/g, ''))` — it strips every separator and keeps the digits. Measured
on production 2026-08-28, **all 13,763 RI rows carrying an age held an impossible value** (9,550
NFL, 4,213 SOCCER; 0.0% impossible for Sleeper, 0.6% for TheSportsDB). Nothing rejected them
because `291996` is a perfectly good integer.

The shape is unmistakable once seen:

| stored | reads as |
|---|---|
| `291996` | `2/9/1996` |
| `41988` | `4/…/1988` |
| `312001` | `3/1/2001` |

**The year is recoverable; the day and month are not.** Separator positions are gone and the
components are variable-width, so `41988` is `4/19/88` or `4/1/988` or `4/1988` with no way to
choose. Validated by taking the last four digits as a birth year and comparing against Sleeper's
own age across 3,091 known-good pairs: **93.9% land within one year**, in a bimodal 0/1 split,
which is exactly what a correct birth year looks like depending on whether the birthday has passed.

⚠ **`dob` was arriving and being thrown away.** The ingest writes `dob` from
`p.dob ?? p.birth_date ?? p.date_of_birth`; those keys are populated on **5 of 9,563** NFL rows.
The vendor puts the date in `age`, so the full date reached us every sync and `intOf` destroyed it
before anything could store it. The ingest now salvages `dob` from `age` when it parses as a date,
so rows ingested from now on carry an exact birth date and a later backfill can compute an exact
age. Rows already in the table can only ever be ±1 year.

**What is still unknown, and what would settle it:** whether the field is documented anywhere,
whether the format is stable across sports (NFL and SOCCER both show it; the other sports have no
ages at all), and whether the vendor also exposes a real `birth_date` on an endpoint we do not
call. Per the repo rule this was NOT probed — resolving it needs `scripts/probe.sh` on a new
endpoint/sport pair with the fixture committed in the same change, or an answer from the vendor.


### NCAAFB live capture — October 5, 2026

Captured through the contract probe on the entitled second account for October 3.
The existing box parser extracts all 3,588 player lines from 54 games. All 107 kicker
lines have a field_goal_distances array whose length equals field_goals_made,
including zero-make lines. This supports further distance reconciliation; it does
not authorize summing distances as makes or enabling a second scoring source.

Team boxes include safeties, defensive interceptions/recoveries, sacks, defense
TDs, defense points allowed and team two-point counts. Player boxes do not contain
verified two-point, forced-fumble or assisted-tackle fields. Total team two-point
counts cannot be assigned to individual athletes. RI player IDs and its week
number are separate source namespaces; scoring must reconcile athlete and game
identity before combining these lines with CFBD. No runtime scoring is changed.

The probe no longer requires jq, refuses to overwrite a committed capture, and
withholds curl errors and non-200 bodies so a failed request cannot print the
credential-bearing query URL. Credentials must still be supplied only via env.

Production has no ri.contract_probe_log table (to_regclass returned null). The committed fixture and this contract record the capture; no schema was created merely to log a probe.

## 📏 MEASURED 2026-10-26 — NHL 2025 `player_season_stats`: goalie decisions and shutouts are short IN THE VENDOR'S DATA

Read-only SELECTs on our own tables. No provider call was made.

| NHL goalie totals (`/player-stats/{season}/NHL`, `regular_season`) | 2022 | 2023 | 2024 | 2025 | 2026 (to 10-25) |
|---|---:|---:|---:|---:|---:|
| goalie games | 2,782 | 2,798 | 2,764 | 2,730 | 369 |
| wins | 1,283 | 1,279 | 1,299 | **651** | 173 |
| losses | 899 | 913 | 933 | **446** | 128 |
| overtime losses | 302 | 271 | 270 | **163** | 41 |
| shutouts | 115 | 142 | 151 | **0** | **0** |

Saves, shots against, goals allowed and time on ice are complete for 2025 (7,484 GA against 7,377 in
2024), and skater totals look like a full season (8,068 goals against 8,085 in 2023 and 7,898 in 2024).
`shootout_goals` is 0 in every stored season.

**Verdict: the vendor's numbers, not our ingestion.** Settled on these points:

- **Short per player, not by missing rows.** Karel Vejmelka (RI id 2558, Utah) 2025: `games_played` 64,
  `saves` 1,457, `shots_against` 1,626 — and `win` 20, `loss` 8, `overtime_loss` 1, 29 decisions in 64
  games. Juuse Saros (1022): 59 GP, 13-8-5. A partial sync or a dropped row would shorten saves and games
  too; they are full.
- **Stored verbatim.** `rollingInsightsPlayerStats.ts` passes `regular_season` through, only flattening
  nested objects (NHL has none). `fantasy_stat_lines` keeps the same block UNFLATTENED from the same run,
  and carries the same values (Saros 13-8-5, `shutouts: 0`).
- **No other key.** The 2025 goalie rows carry exactly the 2022–2024 key set (`win`, `loss`,
  `overtime_loss`, `shutouts`, `saves`, `shots_against`, `goals_allowed`, `time_on_ice`, `games_played`),
  all numbers; nothing nested, nothing renamed.
- **One write, not a stale one.** Every 2025 NHL row has one `updatedAt` (2026-10-22 23:26 UTC); the
  2022–2024 backfill ran 2026-10-23 through the same code and its decisions are full.
- **No season split.** 2026 is the 2026-27 season (369 goalie games, 342 decisions, as expected).
- **Shutouts are 0 in `/live` too, in 2026.** Jake Oettinger, DAL vs BUF, 2026-10-08: `time_on_ice`
  60:00, `saves` 26, `shots_against` 26, `goals_allowed` 0, `win` 1, `shutouts` 0 (`player_game_stats`,
  source `rolling_insights_live`). Five such lines this season, all `shutouts: 0`. So
  `dailySportStatNormalization.ts` (`g_so` <- `shutouts`) scores no NHL shutout this season either —
  a separate, LIVE scoring consequence, not only a prior-season one.

**Consequence today:** the daily-sport prior-season blend (`lib/projections/dailySportSeasonTotals.ts`)
uses 2025 season totals for NHL skaters only. Goalies are excluded and `so_g` is left unmapped.

**Open — vendor question, do not probe:** why 2025 goalie W/L/OTL in `/player-stats/2025/NHL` cover about
half the decisions, and whether `shutouts` is still populated anywhere (`/player-stats` 2025 and 2026,
`/live` 2026). A re-sync would not help until the vendor answers: we already store what they send.

### ✉️ VENDOR ANSWERED 2026-10-27 (Aidan, Rolling Insights support, by email) — confirmed vendor bugs

- **Goalie W/L: a KNOWN vendor bug, fix in progress.** They are "aware of some inaccuracies with goalie
  wins and losses for both the current season and last season" and have a development ticket open.
  The fix includes **backfilling every game from last season (2025)**. This also covers the `/live`
  2026 games with no goalie credited with the win (68 of 179).
- **Shutouts: a vendor bug, newly ticketed.** Support confirmed `shutouts` = 0 is a bug and opened a
  development ticket.
- **They will email when the goalie fixes are deployed.** No date was given.

**What to do, and when.** Nothing until that email; our derivations (`derivedNhlWin`,
`derivedNhlShutout` in `lib/scoring-runtime/dailySportStatNormalization.ts`) cover live scoring in
the meantime. When the fix email arrives: (1) re-run the 2025 NHL season sync
(`/api/cron/import-stat-lines?sport=NHL&season=2025`), because we store what they sent on
2026-10-22 and nothing refreshes a finished season on its own; (2) re-measure the table above (wins
should be ~1,280, shutouts ~115–150); (3) only then consider letting goalies back into the
prior-season blend (`lib/projections/dailySportSeasonTotals.ts`) and mapping `so_g`. The
derivations take max(vendor, derived), so a vendor fix can never double-count.

## 📌 2026-11-28 — No CONFIRMED starting goalie in any contract; projected from our own box scores

**What exists.** Nothing in `contracts/` documents a confirmed (or "probable") NHL starting goalie:
`/live` NHL lists a game's goalies only once the game has a box (`fixtures/live.NHL.json` — the
`goalies` group, starter and dressed backup, the backup at `0:00`), and no other contract has a
pre-game lineup. `lib/core-app/weeklyScheduleForecast.ts` already records the gap as
`confirmed-goalie-starts`.

**What ships meanwhile.** `lib/nhl/goalieStarts.ts` PROJECTS each team's next starter from its own
recent `:goalies` lines in `player_game_stats` (most starts in the last 10; the backup on the second
night of a back-to-back) and says "in net" only once the game's box exists. Every surface labels it
"Projected" with its reason, and never "confirmed". Read path: `/api/nhl/goalie-starts`, DB-only.

**Open — a vendor decision, not a probe.** Confirmed starters come from services that gather
morning-skate and beat-reporter news. Whether to buy one (and which) is the owner's call; until
then do not probe any provider for a "starters" endpoint. If a feed is added, its fixture is
committed in the same change, and `goalieStarts.ts` should take it as `status: 'confirmed'` ahead of
the projection, never mixed into it.

## 📌 2026-11-28 — R-NBA-POS: NBA `/live` lists ONE position per player per game; no minutes-by-position

**What the fixture shows** (`fixtures/live.NBA.json`, 2026-03-15, 145 player lines): every player line
carries exactly one `position` (PG/SG/SF/PF/C), bench players included (OKC lists 2 PF and 2 C; Wiggins
`PF` for 5:32), and there is no `starter` flag. So it is a roster LABEL per game, not a lineup slot and
not a minutes-by-position split like Basketball-Reference's play-by-play estimate. Some labels are
current rather than historical (Caruso `SF`, Flagg `PG`).

**What is unknown — and must not be probed:**
1. Does the label change during a season (re-labelled per game, or only when RI updates its roster)? One
   slate cannot say. If it never changes mid-season, counting games per label is a weak signal.
2. Does any RI endpoint give minutes or possessions by position (lineup data)? Nothing in
   `ENDPOINTS.yaml` documents it. `play_by_play` NBA has substitutions in principle, but on-floor
   POSITION is not in it either.
3. `minutes` arrives as `"MM:SS"` and `rollingInsightsGameLogs.ts` does not store it for NBA (only NHL's
   `time_on_ice` is parsed), so `player_game_stats` has games, not minutes.

**What ships meanwhile.** The commissioner position-eligibility tool
(`lib/league-eligibility/`, docs/audits/nba-position-eligibility-2026-11.md) shows "games this season
by box-score position" from `player_game_stats` as EVIDENCE beside a human decision, labelled as box-score
position. It never grants eligibility on its own.

**Open — ask the vendor (owner).** Questions 1 and 2 above, by email. Automatic usage-based eligibility
waits on the answer.
