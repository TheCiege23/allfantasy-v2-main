# CollegeBasketballData (CBBD) — open questions

CBBD is CollegeFootballData's sister API. One key and one monthly call quota cover both
(<https://collegefootballdata.com/api-tiers>; the CBBD tier page says "one Patreon membership unlocks
both sites"). Commercial use is permitted (<https://collegefootballdata.com/terms>).

Captured endpoints and their shapes are in `ENDPOINTS.yaml`, from the fixtures in `fixtures/`
(`scripts/probe.sh`). The app calls CBBD only from ingestion: `lib/cbbd/cbbdFetch.ts` (the adapter), imported by
`lib/devy/cbbdDraftPicksStore.ts` and `lib/devy/cbbdDraftHistoryIngest.ts`. The Python client's snake_case model
names (<https://github.com/CFBD/cbbd-python>) are NOT the wire names: the API is camelCase.

## B-01 — Can an NBA draft pick be linked to our college basketball player without names? — **ANSWERED 2026-11-22: yes, by id**

**Why it matters.** The C2C / Devy pipeline for basketball needs to know which college players were
drafted to the NBA: they move up to the manager's NBA roster, and the rookies nobody held make up
the shortened rookie draft. The football version links a CFBD draft pick to our player by
`collegeAthleteId` == `PlayerIdentityMap.cfbdId` (lib/devy/cfbdDraftPicksStore.ts).

**The chain, every link measured on committed fixtures (3 calls, 2026-11-22):**

```
/draft/picks?year=Y      athleteId
        ==  /teams/roster?season=Y&team=<sourceTeamLocation>   players[].id
/teams/roster            players[].sourceId   (ESPN athlete id, a string)
        ==  PlayerIdentityMap.espnId   (sport NCAAB)
```

1. **Wire names are camelCase:** `athleteId`, `sourceTeamLocation`, `sourceId`, `teamSourceId`.
2. **A pick's `athleteId` is the roster player's CBBD `id`.** The 2025 draft's three Duke picks
   (`draft-picks-2025.json`) are 205 Cooper Flagg, 206 Kon Knueppel and 204 Khaman Maluach; Duke's
   2024-25 roster (`roster-2025-duke.json`) has the same three ids on the same three players.
   The roster to read is the season ending in the draft year (2025 draft → `season=2025`).
3. **`sourceId` is the ESPN athlete id.** Duke's current roster (`roster-2026-duke.json`) has 13
   players. 5 of their `sourceId`s are stored as `espnId` in our NCAAB identity rows, and all 5 are the
   same person (Caleb Foster, Cayden Boozer, Dame Sarr, Sebastian Wilkins, Patrick Ngongba II). None of
   the 13 is held by a different player. The other 8 are in our data with `espnId` NULL, so they
   cannot be compared yet — not a disagreement. `teamSourceId` is 150, Duke's ESPN team id.

**Limits, so nobody overreads it:**

- **Coverage is our `espnId` coverage.** A pick links only if the player's NCAAB identity row has an
  `espnId`. 5 of 13 Duke players did. The ESPN NCAAB roster ingest (`lib/espn/ncaabEspnIngest.ts`)
  is what fills it; check its coverage on rostered players before relying on the pipeline.
- **Non-college picks carry no `athleteId`** (13 of 59 in 2025: France, China, Serbia...). Correct to
  skip — they were never on a college roster.
- **A college pick can lack `athleteId` too:** Egor Demin (BYU, 8th overall, 2025), 1 of 46. That pick
  cannot be linked by id and must not be linked by name; report it as unlinked.
- One school roster per draftee school is one call each (about 20–30 a draft). Fine once a year.

**Next:** build the basketball pipeline on this chain — store the picks once after each June draft,
resolve each to `PlayerIdentityMap.espnId` through the draft-year roster, and feed the drafts card's
"Moving up" section the way football does.

## B-02 — Can NCAAB → NBA devy prospects be priced the way NCAAF → NFL ones are? — **OPEN 2026-11-28: no, two datasets are missing**

**Why it matters.** Football prices a devy prospect as `P(drafted | position, rating) × E[board value | drafted]
× horizon discount` (`lib/devy/devyOptionValue.ts`), both factors MEASURED and generated
(`lib/devy/draftRates.generated.ts`: 8 recruit classes × 10 draft years, 10,028 recruits;
`lib/devy/arrivalValues.generated.ts`: 3 draft classes on the FantasyCalc board). The owner asked for the same
for basketball devy and C2C. Checked the repo, the schema and its writers, and every contract — no provider was
called.

**What exists:**

- **NBA draft history — one class.** `fixtures/draft-picks-2025.json`: 59 picks, 46 from college (G 27, F 11,
  C 8), 45 with an `athleteId`. `overallRank` (58 of 59 set, values up to 98) is a pre-draft rank, but the
  endpoint lists DRAFTED players only, so it has no denominator: it cannot say how often a rank-N prospect goes
  undrafted. The stored copy (`cbbd:draft-picks:v1:<year>`, `lib/devy/cbbdDraftPicksStore.ts`) is written for
  the latest draft year only, so production holds at most a year or two, not a history.
- **A pre-draft NBA rank board.** `lib/adp/nbaProspectRanks.ts` (`trade:nba:prospect-ranks:<year>`), imported by
  hand from a licensed publisher, next draft class only, 30-day TTL.
- **An NBA value scale — but not a fixed one.** The NBA grade is points over replacement under each league's own
  scoring, summed over five aged seasons (`playerDynastyValue`, `lib/decision-os/trade/sportDynastyValue.ts`).
  There is no league-independent NBA dynasty board (FantasyCalc is NFL-only), so a generated
  E[value | drafted] table would be in no league's units.

**What is missing, and who would supply it:**

1. **NCAAB recruiting ratings.** Nothing stores them: `DevyPlayer.recruiting*` is written only by the CFBD
   (football) ingestion, and `seedCollegeBasketballPlayers` never sets it. No contract in `contracts/` captures a
   basketball recruiting endpoint. CBBD is the likely source (CFBD's sister API has one for football); it would
   need a new `/recruiting/players`-style capture via `scripts/probe.sh` and a committed fixture before anything
   reads it. **Unverified — do not assume the endpoint or its shape exists until it is captured.**
2. **A multi-year NBA draft history with a cohort denominator.** P(drafted) needs the recruit class (or every
   ranked prospect) AND who of them was drafted, over several classes. `/draft/picks` is captured and takes any
   `year`, so the drafted half is an ingestion backfill of ~8–10 years; the denominator is item 1.

**What prices today instead (2026-11-28).** An NBA devy league is graded as an NBA dynasty league, and a held
prospect is priced ONLY from a verified pre-draft rank for the next draft, as the pick that rank implies, on the
league's own rookie pick curve (`nbaProspectValue`). That is the same curve the league's picks use, so prospect
and pick values are one scale by construction. It carries **no P(drafted) discount** — the rank board is the
evidence, not a measured rate — and every unranked or later-class prospect withholds the deal. No NCAAB prospect
is ever priced on the NFL devy option (`devyOptionValue` refuses a non-NCAAF row).

**Next:** capture a CBBD recruiting endpoint (item 1), then backfill `/draft/picks` for the matching years
(item 2); only then can a `basketballDevyOptionValue` be generated the way football's was.

**Update 2026-11-28 — the plumbing for both items is built; no data is.** Item 2's writer exists (B-03), item 1's
capture mode exists (B-04), the measurement script and an EMPTY generated table exist, and the NBA grade has a
measured-cohort path that prices nobody until the table is filled. The owner's run order is B-05. No CBBD call was
made building any of it: the session had no key.

## B-03 — A multi-year NBA draft history — **RUN 2026-12-21: 2010-2026 stored, older years lack athlete ids (B-06)**

B-02 item 2. `/draft/picks?year=Y` is captured (`fixtures/draft-picks-2025.json`), so this needed no new shape.

- **Store:** `cbbd:draft-history:v1:<year>` — every pick exactly as CBBD sends it (fields from the fixture only),
  keyed on CBBD's `athleteId`, one row per year, expiry 2100. Written by `lib/devy/cbbdDraftHistoryIngest.ts`.
  It is a SECOND key on purpose: the C2C pipeline's `cbbd:draft-picks:v1:<year>` links picks to our players by
  ESPN id at ~25 roster calls a year, and a past year written there with no linked picks would read as "nobody
  drafted". The measurement joins a pick to a recruit, so it needs one call a year, not 25.
- **Backfill:** `scripts/backfill-cbbd-draft-history.ts`. Default 2010 through the newest draft whose window has
  closed (2026 today: **17 calls**). Idempotent (a final row is never refetched, so a re-run makes 0 calls),
  bounded (range 2000+, at most 30 years, never a draft still in its window), paced (2 s between calls),
  stops at the shared CFBD background reserve and on the first failed call, keeping the rows already written.
  The key goes only in the Bearer header inside `cfbdGet`; the script prints counts and failure kinds.
- **The scheduled writer keeps history too.** `refreshCbbdDraftPicks` (import-players cron) still stores the
  current year's linked row; it now also writes that year's history row from the draft call it already makes
  (0 extra calls), before the roster reads, and both rows carry the 2100 expiry instead of two years. It writes
  only its own year's keys and deletes nothing.

## B-04 — Does CBBD serve basketball recruiting, and in what shape? — **ANSWERED 2026-12-21: yes, with the athlete id**

**Answer.** `/recruiting/players?year=Y` exists. `fixtures/recruiting-2019.json` holds 534 rows; `ENDPOINTS.yaml`
`recruiting_players` lists every field. A row carries `athleteId`, the same id `/draft/picks` uses, so the join is
by id. `year` is the graduating class. Positions are PG / SG / CG / SF / PF / C; the writer folds them to G / F / C.
Steps 1 and 2 below are done: the writer is `lib/devy/cbbdRecruitsIngest.ts`, its backfill is
`scripts/backfill-cbbd-recruits.ts`, and classes 2009-2021 are stored (13 calls). Step 3 was done on 2026-12-21: B-07.

The text below is the 2026-11-28 record.

B-02 item 1, the denominator of P(drafted). `ENDPOINTS.yaml` `recruiting_players` records the belief:
`/recruiting/players?year=Y`, **confidence none**. The only evidence is that CFBD serves football recruits at that
path and CBBD mirrors CFBD's layout for the two endpoints captured so far. No CBBD document, client or response in
this repo names it. Its fields, whether a row carries the `athleteId` that `/draft/picks` uses, what `year` means,
and the position and rank vocabulary are all unknown.

**What exists:** the capture mode `scripts/probe.sh recruiting <YEAR>` (1 call, writes
`fixtures/recruiting-<YEAR>.json`, refuses to overwrite), and the STORED shape the measurement reads,
`lib/devy/cbbdRecruitsStore.ts` (`cbbd:recruits:v1:<classYear>`: `athleteId`, `name`, `position` G/F/C,
`nationalRank`). That shape is ours — what a writer must FILL, not a claim about CBBD — and **nothing writes it**.

**Next, in order, and nothing out of order:**
1. Run the probe for ONE class (B-05 step 1) and commit the fixture. A 404 means the path is wrong: record that
   here; do not try other paths blind.
2. From that fixture only, write the parser and an ingestion module that maps it into `StoredBasketballRecruit`,
   plus its backfill script (one call per class, same pacing and reserve rules as B-03). If the rows carry no id
   that equals a draft pick's `athleteId`, stop: the join has to be designed from the fixture, and a name join is
   not acceptable (B-01).
3. Fill `nbaProspectRecruiting` on the NBA dynasty context from those rows (by ESPN id, via the B-01 roster link),
   so the measured pricing path has prospects to price.

## B-05 — Owner run commands for the basketball devy measurement

**Run 2026-12-21: steps 0-4 done (31 calls). Step 4 measured classes 2017-2021 only: see B-06.**

The key is on Railway, not in this repo. Run from a checkout of `main`, with the Railway CLI linked to the project.
**`railway run` injects that service's `DATABASE_URL` — production.** The backfills WRITE `sportsDataCache` rows
there (new keys only; nothing is deleted); the probe and the measurement write no database rows. A local `.env`
works the same way (`node --env-file=.env …`) — check which database its `DATABASE_URL` names first.

```bash
# 0. Which service holds the key (names only — never print the values):
railway variables --service allfantasy-v2-worker --kv | cut -d= -f1 | grep -E '^(CFBD_API_KEY|CFBD_KEY|COLLEGE_FOOTBALL_DATA_API_KEY)$'
#    (the worker runs the CFBD/CBBD crons; if it shows nothing, try --service allfantasy-v2-main)
SVC=allfantasy-v2-worker
RUN="node --require ./scripts/_audit-preload.cjs --import tsx"

# 1. Capture ONE recruiting class (1 call), then commit it (B-04 step 1).
railway run --service $SVC bash contracts/cbbd/scripts/probe.sh recruiting 2019
git add contracts/cbbd/fixtures/recruiting-2019.json && git commit -m "contracts(cbbd): capture recruiting 2019"

# 2. NBA draft history 2010-2026 (17 calls; a re-run makes 0).
railway run --service $SVC $RUN scripts/backfill-cbbd-draft-history.ts --dry-run   # 0 calls: lists what it would fetch
railway run --service $SVC $RUN scripts/backfill-cbbd-draft-history.ts

# 3. Recruiting classes 2009-2021 (13 calls, one a class; a re-run makes 0). Written 2026-12-21.
railway run --service $SVC $RUN scripts/backfill-cbbd-recruits.ts --dry-run
railway run --service $SVC $RUN scripts/backfill-cbbd-recruits.ts

# 4. Measure (0 calls: reads stored rows only), then commit the generated table.
railway run --service $SVC $RUN scripts/basketball-devy-draft-rate-backfill.ts --dry-run
railway run --service $SVC $RUN scripts/basketball-devy-draft-rate-backfill.ts
git add lib/devy/basketballDraftRates.generated.ts && git commit -m "devy: measure basketball draft rates"
```

**Call budget, against the shared CFBD/CBBD month** (75,000 calls on the plan in use 2026-11-21; background jobs
stop at 15,000 left, `lib/cfbd-quota.ts`): probe 1 + draft history 17 + recruiting ~13 = **~31 calls**, about
0.04% of the month, once. The draft history then grows by one row each June at no extra cost (B-03).

**Until step 3 is done, step 4 prints `NOT MEASURED — no stored basketball recruiting classes` and exits 1**,
leaving the committed table EMPTY — the correct result, not a failure to chase. The measurement measures classes
whose five-draft window has closed (2009-2021 today: a class C is drafted in C+1..C+5), aborts if any of those
drafts is missing, and aborts if fewer than half the window's college picks match a stored recruit by id. A cell
prices only at ≥ 50 recruits and ≥ 10 drafted (`lib/devy/basketballDraftRates.ts`).

## B-06 — Drafts before 2018 mostly lack `athleteId`, so the measurement undercounts old classes — **GUARDED 2026-12-21: old classes are left out; the ids are still missing**

Found running B-05. `/draft/picks` returns no `athleteId` for most college picks in older drafts, and a pick with
no id can never be matched to a recruit. College picks carrying an id, by draft:

    2010 0/53   2011 31/47   2012 0/52   2013 0/46   2014 0/46   2015 13/46   2016 24/44   2017 35/50
    2018 47/52  2019 52/53   2020 48/48  2021 50/50  2022 44/44  2023 46/46   2024 43/43   2025 45/46   2026 54/54

The 2012 recruiting class also has no `athleteId` on any row. The effect, per class (share of the class's
five-draft window that carries an id, then top-25 recruits counted as drafted):

    2009 13% 0/25   2010 19% 0/25   2011 16% 0/25   2012 31% 0/25   2013 50% 0/25   2014 70% 18/25
    2015 83% 14/25  2016 92% 15/25  2017 98% 16/25  2018 100% 15/25 2019 100% 15/25 2020 100% 15/25  2021 100% 18/25

Zero of the top 25 recruits drafted in five straight classes is the missing ids, not basketball. Over all 13
classes the measurement reads guards ranked 1-10 at 45.7% drafted; over 2017-2021 alone it reads 60.0%, and
forwards ranked 1-10 move from 42.9% to 90.0%.

🛑 **The join check does not catch this.** It counts only picks that HAVE an id (331 of 532 matched, 62.2%, which
passes `--min-join 0.5`), so a draft with no ids at all drops out of both sides and the check stays green.

**So `lib/devy/basketballDraftRates.generated.ts` was NOT written on 2026-12-21** and is still the empty table.
Before step 4 of B-05 writes it, the measurement needs a per-class guard on the id share of its window, and an
owner decision on the trade it forces: classes 2017-2021 are clean but small, and at the current floors
(50 recruits, 10 drafted) only five cells price (G 26-50, G 51-100, G 101-300, F 51-100, F 101-300); no top-25 cell does.
Do not lower `--min-join` or name-match picks to recover the old drafts (B-01).

**Owner's decision, 2026-12-21: measure 2017-2021 only, keep the floors.** What changed:

- `classIdCoverage` (`lib/devy/basketballDraftRates.ts`) leaves a class out when under 95% of its five drafts'
  college picks carry an athlete id (`MIN_WINDOW_ID_SHARE`, `--min-id-share`), when none of its own recruits does,
  or when a draft in its window is not stored. 95% keeps 2017 (98%) on and drops 2016 (92%) and earlier. The
  classes left out, with the reason for each, are printed and written into the generated file's provenance.
- `--min-join` now gates `recruitLinkCheck`: the id link, asked only of drafts whose whole feeder window of classes
  (Y-5..Y-1) is stored, against every stored class. The old check compared every pick in the measured drafts with
  the measured classes only, so narrowing the classes made it read 49.2% (players from other classes counted as
  misses). Measured the new way: 218 of 241 college picks in drafts 2018-2022 are a stored recruit, 90.5%.
- `lib/devy/basketballDraftRates.generated.ts` is written: 1,523 recruits, 199 drafted, classes 2017-2021.

**What prices at the floors (50 recruits, 10 drafted):** G 26-50 23.3%, G 51-100 13.9%, G 101-300 4.0%, F 51-100
15.2%, F 101-300 6.9%. No top-25 cell and no centre cell does: the top bands hold 20 to 37 recruits over five
classes. They are in the file with their counts and return null from the lookup. Each June adds a class (2022
next, once the 2027 draft is held).

**Still open.** The missing ids themselves. A source that links pre-2018 picks to recruits by id would bring back
up to eight classes; a name join is still not acceptable (B-01). B-04 step 3 is done: see B-07.

## B-07 — Recruiting ranks feed NBA prospect pricing — **BUILT AND RUN 2026-12-21; this season's freshmen cannot be linked yet**

B-04 step 3. `nbaProspectRecruiting` on the NBA dynasty context is now filled, so a held college prospect with no
usable pre-draft rank is priced from the measured table instead of the generic floor, when his cell has enough
history.

**The chain, all by id:**

```
cbbd:recruits:v1:<classYear>     name, position, national rank, athleteId, committedTo   lib/devy/cbbdRecruitsIngest.ts
cbbd:athlete-espn:v1:<season>    athleteId -> ESPN athlete id                            lib/devy/cbbdAthleteEspnLinkIngest.ts
                                 read together, keyed espn:ncaab:<id>                    lib/devy/nbaProspectRecruiting.ts
```

- **`committedTo` is an object on the wire** (`{ id, name, conference }`), not a string. The recruiting row now
  stores its `name`: it is the school name `/teams/roster` accepts. Classes stored before 2026-12-21 lack it.
- **The link** is one `/teams/roster?season=S&team=<name>` call per school a stored recruit committed to. A roster
  player's `id` is the athlete id and `sourceId` the ESPN id (B-01). An id seen with two partners is dropped.
- **The price is over the drafts still ahead of him.** The table now records which draft of the window each
  drafted recruit went in (`byDraftOffset`). A guard ranked 26-50 is drafted 14 of 60 times, but 8 of those go in
  the first draft: among those still in college after it, 6 of 52. Pricing a sophomore at 23% would be wrong, and
  6 is under the floor, so he is not priced from the table at all. `remainingDraftWindow` applies the same
  minimum n (50 at risk, 10 drafted) to the part of the window that is left.

**Run 2026-12-21 (294 calls):** classes 2022-2026 stored (5 calls); season 2027 links stored from 287 of 288
schools (289 calls with the one-school check; "Chicago" returned no roster), 4,393 links, 0 conflicts.

**What it prices today**, measured on production: the loader returns 927 college players, 920 of them in our
prospect pool. 292 get a measured price (class 2025: 166, 2024: 72, 2023: 54, 2022: 0). The rest are in a cell
with too little history for their year, and price as before.

**Limits:**

1. **Class 2026, this season's freshmen, has no athlete id on any of its 400 rows.** CBBD had not linked them on
   2026-12-21, so no freshman can be joined to a roster and none is priced from the table. Classes 2022-2025 carry
   one on about 87% of rows. Store the class again once CBBD fills it: delete nothing, the backfill skips a stored
   class, so that needs a `--refresh` it does not have yet. A name join is still not acceptable.
   ✅ 2026-12-24: the backfill takes `--refresh`, and the class is asked for weekly without anyone running it (B-14).
2. ✅ *Superseded 2026-12-24 by B-14: both now run on a schedule, and the commands below are for a hand run.*
   **Nothing refreshes these rows on a schedule.** Both backfills are hand-run. A stale link row still covers
   every returning player (the loader also reads last season's row); it misses players new to a roster. Each
   autumn: store the new class, then run the link backfill for the new season.
3. **The slots are pooled over the whole window.** The table says how many went in each draft and at which
   overall picks, not which pick went in which draft.
4. **`lowestEvidencedProspectValue` now sees these prices.** The generic floor is capped at the lowest evidenced
   prospect value in the league, and a low-probability measured price (a 3.5% cell) is now among them, so the
   floor for an unpriced NBA prospect can be lower than it was.

**Yearly commands** (production, under `railway run` as in B-05):

```bash
railway run --service $SVC $RUN scripts/backfill-cbbd-recruits.ts --from=2027 --to=2027
railway run --service $SVC $RUN scripts/backfill-cbbd-athlete-espn-links.ts --dry-run      # lists the school count, 0 calls
railway run --service $SVC $RUN scripts/backfill-cbbd-athlete-espn-links.ts --schools=Duke # 1 call: does the season have rosters?
railway run --service $SVC $RUN scripts/backfill-cbbd-athlete-espn-links.ts                # about 290 calls
```

## B-08 — Class year, recruiting rank and draft outlook on prospect rows — **BUILT AND RUN 2026-12-21**

Every NCAAB `DevyPlayer` row (source `espn_ncaab_roster`) had no class year, no rank and no value, and the devy
draft pool ordered by `devyAdp`, which is null on all of them: it returned an arbitrary 200 of about 5,500.

`lib/devy/ncaabProspectProfile.ts` fills those rows from stored rows only (no provider call) and runs on the
`/api/cron/import-players` tick after the roster pool, so it stays current without a hand-run:

| column | from |
|---|---|
| `classYear`, `classYearLabel` | the ESPN roster snapshot for the season (1-4) |
| `draftEligibleYear` | this season's NBA draft: every player on a college roster is eligible for it |
| `recruitingRanking` | his national rank as a recruit, by id through the B-07 link |
| `draftProjectionScore` | 0-100: the measured chance he is drafted in what is left of his five-draft window |
| `devyValue` | 0-1000: that chance times how high such recruits went. An ordering index, not a trade price |

The outlook uses his own position's cell when what is left of it reaches the minimum n (50 undrafted, 10 later
drafted), else his rank band over every position under the same minimum, else nothing.

The draft pool now orders basketball by `recruitingRanking`, nulls last (`devyPoolOrderBy`).

**Run 2026-12-21 on production:** 5,547 rows; 5,533 with a class year; 920 ranked; 552 with an outlook. A second
run changes nothing.

**Limits:**

1. **The best recruits still in college have a rank and no outlook.** A top-25 recruit who stayed past his first
   draft is in a cohort of about 16: under the minimum, so no number is shown. They still sort first, by rank.
2. **This season's freshmen have no rank** (B-07 limit 1), so they sort after every ranked player.
3. **ESPN's class year is the college year, not the recruiting class.** 37 players ESPN lists as freshmen carry a
   rank from an earlier recruiting class (redshirts and late enrollees). The outlook uses the recruiting class.
4. `devyAdp` is left null: it is a real average draft position (Fantrax, football), and nothing here is one.

## B-09 — NBA draft graduation, and Devy opened to NBA — **BUILT 2026-12-21**

The rights lifecycle already had a basketball branch (`syncDraftedStatus`: not devy-eligible, draft status
`drafted`, draft year), and nothing ever wrote that state. Three things were in the way:

1. **No writer.** `lib/devy/ncaabDraftGraduation.ts` now marks a prospect row from the stored NBA draft
   (`cbbd:draft-picks:v1:<year>`), by ESPN id, on the `/api/cron/import-players` tick. No provider call.
2. **The football classifier undid it daily.** `classifyDraftStatus` read every `DevyPlayer` row with no sport
   filter; a basketball row is on no CFB roster, so each one was rewritten to college / devy-eligible every day.
   It now skips NCAAB.
3. **The commissioner's sync assumed football.** `devy/admin/automation` defaulted `sport` to NFL. It reads the
   league's sport.

A player on a college roster in a season AFTER his draft is not marked: 1 of the 54 college picks of 2026 is on
a 2026-27 roster. Dry run on production 2026-12-21: 54 picks, 1 with a prospect row, that 1 still in college,
0 to mark. No league held a basketball prospect on that date (0 `devy_rights` rows on NCAAB players).

🛑 **CORRECTED 2026-12-24: this section said "ESPN numbers college and NBA athletes separately", so automation had to
stop at "drafted, rights held". That was asserted and never measured, and it is false.** An athlete keeps his ESPN id
when he turns pro: 51 of the 54 college picks of 2026 are in `PlayerIdentityMap` (NBA) under the id their college row
had. The join is built; see B-13.

**Devy on NBA in the create catalog** (`options-catalog-seed-data.ts`): sport list, `nba_points`, 8 to 30 teams.
League creation had football-only fallbacks: an NBA devy league was given `collegeSports: ['NCAAF']`. It now gets
`['NCAAB']`, 5 devy seats and a 4-seat taxi, the constants `defaultCommissionerSettings` already used. Proved by
`create-every-format-db.test.ts` against a local PostgreSQL: 85 of 85 pairs, NBA Devy among them.

**Not built:** an NBA devy settings snapshot (the preset engine builds one for football only, so the NBA league's
roster comes from the NBA dynasty template), and college-side scoring for an NBA devy league (it is stash-only).

## B-10 — B-08's "the draft pool now orders basketball by recruiting rank" WAS ONLY HALF TRUE — **CORRECTED 2026-12-22**

B-08 changed the QUERY's `ORDER BY`. That decides which 200 prospects are read and nothing else: two later sorts
re-order every entry by ADP, then projected scoring, then name (`compareDraftEntriesByStableRank` on the server,
`applyPoolSort` in the draft room), and a prospect has no ADP. So the board, and auto-pick, did not lead with
the best recruit. The claim was written from the query and never checked against a board.

Found by running one NBA Devy league end to end (`__tests__/devy/nba-devy-draft-db.test.ts`, real PostgreSQL):
the first assertion on the board failed. Fixed by carrying `recruitingRank` on a devy league's college entries
through to both sorts. Not for C2C, whose college players score: that board stays on projected scoring.

The same run found two more, neither about CBBD:

- **The college draft had 4 rounds for 5 devy seats** in an NBA devy league (a football-only fallback).
- **A Devy / C2C league's pro startup picks never reached a roster.** When the pro draft completes it opens the
  college draft, and the finalizer read the newest session, the unstarted college one. The season roster was
  later built from the college board alone: 40 prospects and 0 of 168 pros in the test league. Any sport. No
  production league had completed both drafts on 2026-12-22, so nothing live was damaged. The roster half was
  fixed the same day by the draft-recovery rework (#4991, `followUp` in `completeDraftSession`); the season
  half is fixed here (`syncCompletedDraftToRedraftSeason` now includes the pro board for a college draft, as
  it already did the veteran board for a rookie draft).

## B-11 — B-10 SAID AUTO-PICK WAS FIXED. IT WAS NOT — **CORRECTED 2026-12-22**

B-10 reads as if carrying `recruitingRank` to "both sorts" fixed the board AND auto-pick. It fixed the board.
Auto-pick has a third sort of its own (`resolveBestAvailableAutopickCandidate`), and the end-to-end test made
every college pick itself, so nothing exercised it. The claim also went into #4997's description.

Seen the same day on a seeded NBA devy league (96 real prospects): 25 automatic picks took every center in name
order, then everyone else by first name, while three prospects ranked #17 were never taken. Two causes:

- **The starter guard ran in a draft where no pick is a starter** (`autopickStarterGuard.ts`). A devy league's
  college draft fills DEVY seats; the pro draft built the lineup. Five college rounds against the NBA devy
  lineup's seven starting spots made the guard bite from pick 1, and a college `G` fits no G slot (`PG`/`SG`)
  and a college `F` no F slot (`SF`/`PF`). Only centers were allowed. The same guard skipped a manager's QUEUED
  guard or forward when his clock ran out. `loadStarterGuard` now takes the session and returns no guard for
  `isDevyCollegeDraft` (`startupCollegeDraft.ts`); all three callers pass it.
- **The order fell to the name.** No ADP, no projection, and the rank was dropped when the pool entry became an
  auto-pick candidate. It is carried now and compared where the board compares it: after ADP, before name.

A "need-based" auto-pick setting also skips the pro-lineup recommender in that draft, for the same reason.

Not for C2C, whose college players are set in a lineup and score. The two cases left "not checked" here were
checked the same day and both were broken: see B-12.

`__tests__/devy/nba-devy-draft-db.test.ts` now makes the first three college picks through the real auto-pick
and asserts they are the board's first three.

## B-12 — The two cases B-11 left unchecked, and the board's order — **FIXED 2026-12-22**

**1. A team with no manager could not pick in a college draft.** `executeDraftPickForOrphan` built its candidates
from the league sport's PRO pool, and a startup college draft (Devy or C2C) takes college players only, so every
pick it built was refused and the team waited out its whole clock. A college draft now goes straight to the
shared best-available pick, which reads the draft's own board (`isStartupCollegeDraft`). The end-to-end test
makes its fourth college pick this way.

**2. A C2C league's two startup drafts each read BOTH lineups.** Its template holds a pro lineup and a campus one
(`C2C_*` slots). Measured on the templates creation writes, by walking the guard pick by pick:

| draft | what the guard did |
|---|---|
| NBA pro draft | allowed nine point guards where the pro lineup takes four (the extra five were "seated" at C2C_G and C2C_UTIL); with eight campus spots always open, the last pick was never forced to be the missing starter |
| NBA college draft | seated a college center at the pro C before the campus one, so extra centers were allowed |
| NFL college draft | seated the first quarterback at the pro QB, so the campus QB spot stayed "open" |

The pro draft now reads the pro slots and the college draft the campus slots (`templateSlotsForDraft`). A merged
C2C draft, which fills both lineups in one draft, still reads the template whole.

**3. The board listed by recruiting rank alone.** Rank is per class, so a top-ten recruit of four years ago, still
in college after three drafts passed him by, was listed above this year's 30th-ranked sophomore; and equal ranks
fell to the name. The board, the room's list and auto-pick now compare the measured draft outlook first, then
rank (`ncaabBoardOutlook`).

🛑 **"Outlook first" alone would have listed the best recruits LAST.** A top-25 recruit still in college is rare,
so his cell never reaches the minimum n. Production, 2026-12-22: all 38 top-25 recruits on the board had no
outlook, against 552 lower-ranked prospects who did. A ranked prospect with no outlook therefore takes the best
measured figure of a LOWER rank band at the same point of the window, marked as a floor ("19%+"). The one
assumption is that a better-ranked recruit of the same age is at least as likely to be drafted. The figure is
computed when the board is read; nothing new is stored.

⚠ The floor reads the roster's college year (1-4) as drafts passed. That is exact for a player who never
redshirted and one draft generous for one who did. A stored outlook is unaffected: it was measured from his
real high-school class.

⚠ Still true: this season's freshmen have no rank (B-07), so they have no figure and are listed last, by name.

## B-13 — From the NBA draft to a manager's pro roster, by id — **BUILT 2026-12-24**

Measured on production 2026-12-23, read only: of the 54 college picks of 2026, **51 have an NBA row in
`PlayerIdentityMap` with the same ESPN id** they had in college, every one with the Rolling Insights id a native NBA
roster uses. 50 carry the same name and 1 differs by "Jr.". The other 3 were on no ESPN NBA roster yet.

`lib/devy/nbaGraduationSweep.ts` runs on every import-players intel tick, on stored rows only:

1. marks the prospects the NBA drafted (B-09's step, moved out of the college roster pass, which is **off from May to
   September**: the draft is in late June, so nobody would have graduated before October);
2. moves the rights to "drafted, rights held";
3. matches each to his NBA player (`nbaProLink.ts`) and makes him ready to promote;
4. promotes him where the league chose automatic promotion. "Manager must choose", the default, stops at 3.

**A match is refused, never guessed:** no NBA row with his id, two rows with it, no roster id, or a different name on
the same id (the name only vetoes, it never matches). He waits, and is asked about again on the next tick.

Four defects the same work found and fixed:

- **Promotion left the college player on the roster** beside his pro self, and never told the season roster, so he
  held two spots and would have scored nothing in a lineup.
- **The roster check counted prospects.** A team with a full devy section was told its roster was full.
- **The manager's Promote request accepted any player id the browser sent.** It must now be the stored match; naming
  another player is the commissioner's. (C2C's promotion screen still asks the manager to type an id. Not changed here.)
- **A drafted prospect's NBA self was free to claim** on waivers and in the rookie draft while his manager decided.

C2C leagues are covered by the same run since 2026-12-24.

**Undrafted signings — BUILT 2026-12-25.** No draft row ever names a player nobody picked, so he stayed a college
prospect for good and his rights led nowhere. The run now also marks a prospect who is on one of ESPN's NBA team rosters
as we last stored them (`lib/espn/proRosterSnapshot.ts`), by the same ESPN id he had in college:

- only once the draft that followed his last college season is on file, so nobody still in college is ever marked;
- only when the names agree; the id finds him and the name can only veto;
- as `nba_active` with no draft year, never as drafted. Screens say "Signed". A pick linked to him later makes him drafted.

Measured on production 2026-12-25, read only: about 20 undrafted players of the class of 2026 were on NBA rosters that
week, and the 8 of them found in the committed ESPN college captures all kept their college id. No prospect in the pool
qualifies yet: all 5,553 are on a 2026-27 college roster. The first real use follows the June 2027 draft.

**Still open:** a team roster is re-read about every day and a quarter, so a signing can take a day or two to show. For
that long his NBA player can be claimed by another team, as a drafted player's can between the draft and his match.
Leagues that pair a college league with a pro league on another platform list drafted players only.

## B-14 — Recruiting ranks keep themselves current — **BUILT 2026-12-24**

B-07 limits 1 and 2. `lib/devy/cbbdRecruitingRefresh.ts`, on the same tick, behind the shared CFBD background reserve:

- **Classes:** a class still in its draft window is asked for again weekly while it is missing or fewer than 80% of
  its recruits have an athlete id. Classes 2022-2025 settled at 83-88%, so today that is class 2026 alone: one call a
  week. A poorer answer (fewer ids, or a tenth fewer recruits) never replaces the stored class.
- **Links:** read when the season has none, about 290 calls in ~30-second slices over two to three days, and again
  only if the row is a month old and most of the new class is not in it.

**What the freshmen are waiting for is one thing, and it is CBBD's.** 1,120 of the 1,389 freshmen in the prospect pool
were already in the season's links on 2026-12-24. What is missing is the athlete id on their recruiting rows (0 of 400).
The week CBBD adds them, one call gives them their ranks. A name join is still not acceptable.
