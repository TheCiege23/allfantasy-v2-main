# C2C and Devy release checks

## Verified

| Area | Evidence |
| --- | --- |
| Creation and home | Seven Chromium checks covered C2C and Devy wizard review, commissioner pairing, and searchable 34-team Pro and 140-team College standings. Viewports included desktop, tablet, phone and a phone with two display segments. |
| Separate championships | Local PostgreSQL created a 140-team NBA C2C league and an eight-team NFL Devy league, advanced each startup workflow to the College draft, and persisted College standings, playoff results and a College champion with the Pro season still active. The tests supplied synthetic scoring evidence. |
| Combined championship | Three local PostgreSQL rehearsals covered NBA C2C draft assignment, lineup carryover, scoring corrections and the unified championship. |
| College calendar | The basketball refresh worker picks up unresolved College weeks after the Pro season has ended. |
| Mock draft scale | A synthetic 140-team, 15-round board produced 2,100 unique picks and loaded one market snapshot. The large-board view renders one round at a time. |
| Workbook | The shared tracker lists the two Fantrax IDs in League Setup. Saving a connection can now update both leagues in a reciprocal pair with the same owner. Re-imports preserve the workbook and layout settings. |
| Artwork | Connected rosters use sport-scoped provider identities and batched headshot lookup. Tests exercised Fantrax and Sleeper identity and media fallbacks. The mock board uses images supplied in draft results and team logos from the selected sport. |

## Road to Glory migration rehearsal

Fantrax returned 34 NFL teams with 1,308 roster entries and 140 NCAA football teams with 4,955 roster entries in both current rosters and standings. AllFantasy’s normal importer then read both public leagues into isolated PostgreSQL and retained 34 Pro and 140 College teams in the paired workspace. A separate full-size fixture persists every College affiliation, resolves a manager’s selected College roster, checks commissioner permissions, and publishes all 174 rows to a simulated Google Sheets endpoint. Six Chromium checks covered the import page, team assignment and standings across desktop, tablet, mobile and an emulated dual-screen phone.

Connect the two existing imports in the C2C import flow. Franchise standings lets the commissioner assign College programs to a Pro franchise by provider team ID. The manager uses the College lineup picker to open an affiliated roster. The existing designated scoring team still supplies the combined-score matchup.

In Commissioner Operations, **Save with Road to Glory layout** reads League Setup beginning at row 4 with columns C, D and F. The watch uses Fantrax's original source ID, and the connected pair shares the workbook. For publication, grant the service account edit access, configure `COMMISSIONER_WORKBOOK_PUBLISH_IDS` and `COMMISSIONER_SHEETS_PUBLISH_SERVICE_ACCOUNT`, and enable publication in the connected workspace. Publication adds or updates the dedicated AllFantasy Standings tab, verifies the written rows, and skips unchanged data. The season-week worker also picks up enabled pairs. The live workbook's existing tabs retain their data and formulas.


## Production Road to Glory preflight, December 8, 2026

The production imports match every Fantrax team to exactly one AF roster in the 34-team Pro and 140-team College competitions. All 174 AF standings rows agree with the source snapshot's wins, losses, ties and points for. The two production imports have different owners and have no league-wide pair, workbook connection or saved franchise affiliations.

| Competition | Teams | Rostered player IDs | Native identities still unresolved | League status |
| --- | ---: | ---: | ---: | --- |
| Road To Glory NFL | 34 | 1,308 | 62 | In season |
| Road To Glory NCAA Football | 140 | 4,955 | 229 | Complete status, in-season lifecycle |

Both Fantrax rosters require separate defensive tackle, defensive end, cornerback and safety starter slots. The worktree adds those exact starter slots to both native catalogs. The full-size fixture saved the imported slot counts and verified each slot's eligibility through the native roster template. Fantrax reports 16 College reserve slots, which resolves the discrepancy between the stored College lineup's 16 and the import summary's 19. The live College source also has distinct LB and OLB slots. The current import folds those into two LB slots. Verify that narrower OLB eligibility before moving College scoring. Fantrax shows 49 Pro and 223 College injured-reserve players, and AllFantasy retains those placements while both league capacity settings show zero IR slots. Fantrax also shows 70 Pro and 408 College players under MINORS. Confirm the source capacity rules and the native destination for MINORS before setting IR or developmental limits.

The same AllFantasy account claimed both seats in two cases. Los Angeles Chargers and Georgia Tech Yellow Jackets are one shared claim. Jacksonville Jaguars and Samford Bulldogs are another. The claims establish who can access those seats. The commissioner still needs to supply or approve the franchise assignments, including which programs are intentionally unaffiliated.

The production web service has the shared RTG tracker in its publishing allowlist. Live sync still needs the dedicated writer credential, workbook edit permission, the publisher release, and commissioner opt-in for the authorized league pair. The allowlist was applied without a deploy or a write to the tracker. The existing worksheet formulas and tabs still use their current sources.

A read-only production audit and an isolated import of both current public Fantrax leagues confirmed the cutover refusal with the current blockers. A separate PostgreSQL fixture converted 34 Pro and 140 College teams with 6,263 test roster entries. It verified one-to-many affiliations, the manager's selected native College roster, both source IDs in the workbook, and publication and readback of all 174 standings rows through a simulated Sheets endpoint. Keep Fantrax authoritative until the NFL season is final, the College lifecycle is reconciled, all rostered player IDs resolve, and the commissioner verifies each sport's native scoring, roster rules, schedule and outstanding assets.


### Player and roster reconciliation

Production identity repair reduced the unmatched count from 291 to 143. The Pro side now resolves 1,307 of 1,308 IDs. The College side resolves 4,813 of 4,955. Pro matches used the shared SportsRadar and RotoWire identifiers. College matches used a current-season official school and athlete record with an unambiguous source identity. The readback found no ambiguous resolutions or shared native IDs among matched rostered players.

The remaining Pro ID is Brendan Sorsby. Fantrax files him under MINORS, and the verified AllFantasy identity is for College football. The remaining College entries comprise 43 active starters, 79 bench players, six injured-reserve players and 14 players in MINORS. They still need an authoritative source-to-native link.

The conversion worktree now keeps OLB separate from LB, retains IR, taxi and explicit devy placements, and carries those sections into native scoring rows. The full-size PostgreSQL fixture exercised 34 Pro and 140 College teams, 6,263 roster entries and 522 reserve scoring rows. Readiness refuses conversion when the saved reserve limits cannot hold the source placements. Both live leagues currently have teams carrying five IR and five MINORS players. These counts establish the minimum capacity needed for the current snapshot. Confirm the official limits and whether either league uses MINORS as devy before enabling native rules.

## Build and typecheck

The production build completed and generated all 635 static pages. The built import page returned HTTP 200 with the connect UI. Both the import connection API and the affiliation write API returned HTTP 401 without a session. The final full TypeScript run reported zero diagnostics in changed application files and 110 in untouched parts of the application.

## Open release items

| Area | What remains |
| --- | --- |
| Road to Glory and Peach/Cream migration | Confirm the actual member claims and franchise assignments. Rehearse historical records and live provider permissions. The connected import preserves two source schedules with one shared workspace. A native AllFantasy cutover for an unequal pair still needs a hosting migration and reconciliation. |
| Drafts and draft order | Prove combined and separate live and mock drafts at RTG scale, including traded picks, reconnects, clock expiry and assignment to Pro, College and Taxi. Exercise all six dynasty order methods and future-pick ownership through rollover. |
| Rosters and trades | Exercise full-size inventory and concurrent settlement, including Pro and College IR eligibility, Taxi locks, Devy promotions, Pro players, College players, future picks and FAAB. Joined trades need an atomic settlement path for the applicable assets. |
| Waivers | Verify sport-specific eligibility, processing windows, priorities and FAAB. A shared budget needs one authoritative ledger so simultaneous claims on different sports cannot spend the same balance. |
| Seasons and playoffs | Rehearse the live football calendar through the College Football Playoff. The independent football schedule currently uses CFBD regular-season periods. Check rollover, staggered playoff dates, both title paths and recovery after late provider data. |
| Tracker sync | Verify the production publishing credentials and connection on both halves. Confirm the managed tab updates after the live worker runs. The tracker’s weekly, monthly, daily and award tabs continue to use their existing sources. |
| Chimmy Intelligence and OS | Verify grounding for both sides' players, schedules, assets and league rules. The mock simulator uses roster needs and market trends. Verify league-specific drafting tendencies and a shared league chat timeline for results, drafts, trades, waivers and milestones. |
| Tier access | Exercise AF Pro, Commissioner and Supreme against the new routes and UI for owners, co-commissioners and managers on both sides. |
| Responsive layout and media | Repeat the full live flows on physical foldables. Verify provider artwork coverage across supported sports and check the live and mock boards, trade and waiver screens, rosters and postseason views with real RTG-sized data. |
