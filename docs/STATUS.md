# AllFantasy — feature status (Phase 0 audit)

**Measured at:** `main` @ `14d38bd7abf` (2026-12-11), in a clean detached worktree.
**Method:** static read of the code by area, then the highest-impact claims re-checked by hand
(marked ✔ below). Nothing was run against production and no provider API was called.

> ⚠ **"Wired" means the code path exists end to end. It does NOT mean it works at runtime.**
> Nothing here was executed. A feature can be wired and still fail in production (an env flag
> off, a cron host not firing, a provider down). The format simulation in Phase 0 settles that.

Legend: **Wired** · **Partly** (pieces missing, stubbed or flag-gated off) · **Not found** · **Broken**
(only with concrete evidence in the code).

Update this file as work lands — it replaces the founder-reported table in the build plan.

---

## 1. Feature table

| Area | Feature | Plan said | Code says | Evidence / gap |
|---|---|---|---|---|
| Import | Sleeper | Built | **Wired** | `lib/league-import/sleeper/*`; pending trades read (`lib/provider-trades/scanPendingSleeperTrades.ts`). ~114 test files. **No committed contract fixtures** (`contracts/sleeper/` has only `GAPS.md`). |
| Import | ESPN | Built | **Wired** (NFL, MLB) | `lib/league-import/espn/EspnLeagueFetchService.ts`; pending trades via `mPendingTransactions`. 26 fixtures in `contracts/espn/fixtures/`. No e2e. |
| Import | Yahoo | Unverified | **Partly — switched off** | Fetch + OAuth + 403 handling all exist (`lib/league-import/yahoo/*`, `lib/yahoo/oauthConfig.ts`, `yahooRejection.ts:28`). Gated off: `lib/league-import/provider-ui-config.ts:52` `available: false`; connect routes return 409 `coming_soon` (`lib/yahoo/yahooAvailability.ts:100`). **No `yahooId` column on `PlayerIdentityMap`.** No fixtures. To turn on now that Yahoo approved: flip the flag, capture fixtures, smoke test. |
| Import | MFL | Built | **Wired, never proven** | `lib/league-import/mfl/MflLeagueFetchService.ts`. Own comment says not verified against a real league (`provider-ui-config.ts:88`). No fixtures, no route test, no pending-trade read. |
| Import | Fantrax | Built | **Wired** | `lib/league-import/fantrax/*`. Fixtures in `contracts/fantrax/fixtures` + `tests/fixtures/fantrax`. No pending trades (no API for them). |
| Import | League Tycoon | Built | **Not found** | No adapter, route or provider enum. Only a brief marked BLOCKED (`AF_LEAGUETYCOON_IMPORT_BUILD.md:3`). Note `LeaguePortfolioService.ts:18-23` calls League Tycoon a *native game mode* — the plan treats it as an external platform. Needs a decision. |
| Import | Fleaflicker | (not in plan) | **Wired** | `provider-ui-config.ts:112`, 14 fixtures. |
| Import | Guest import `/api/legacy/guest-import` | Built | **Wired, Sleeper only** | `server/api-route-modules/legacy/guest-import/route.ts`. Queues a job; drained by client polling + `/api/cron/legacy-import-drain`. No behaviour test. ✔ **500 body leaks raw error text** (`details: String(error)`, :200). |
| Import | Trial import `/api/legacy/import` | Built | **Wired, Sleeper only** | `.../legacy/import/route.ts`. Only an e2e mock covers it. ✔ Same leak at :123. |
| Import | Error tracking per platform | Needed | **Partly** | Sentry via `withApiUsage` → `lib/error-tracking/api.ts`, tags endpoint + status, **no platform tag**. ✔ `app/api/leagues/import/commit/route.ts` is **not wrapped** — commit failures never reach Sentry. |
| Dashboard | Player Finder, Chimmy, Bracket Challenge | Built | Not audited in depth | Out of this pass's scope; Chimmy covered under Trades below. |
| Native | Create-a-league | **Broken** | **Wired, with real bugs** | Route users reach: `/create-league` → `CreateLeagueV2Client` (quick 3-question flow by default, full wizard on `?flow=wizard`) → `POST /api/leagues` → `lib/league-creation/canonical/*`. Bugs in §3. |
| Native | Drafts, matchups, lineups, waivers, settings | Unverified | **Wired** | Draft room `app/drafts/[draftId]`, scoring via `/api/redraft/score-sync` (5 min) + `live-score-tick` (2 min), lineups `app/api/redraft/roster`, waivers `/api/cron/waivers` (5 min) **and** `/api/redraft/waiver-process` (hourly — possible overlap, unverified), settings `lib/league/execute-league-settings-patch.ts`. Server-side draft autopick is behind `DRAFT_TICK_CRON_ENABLED` (default **off**, `app/api/cron/draft-tick/route.ts:42`): if it is off in production, an expired pick timer only advances while someone has the draft open. |
| League Hub | One-tap league switching | Unverified | **Wired, one gap** | `components/core-app/ScopeSwitcher.tsx` + swipe (`lib/core-app/railArrange.ts:141`), data from `getDashboardLeagueListForUser` (all providers + native). **Guest/legacy Sleeper leagues never appear** (`hasUnifiedRecord:false` at `get-dashboard-league-list.ts:296`, filtered by `lib/core-app/playedLeagues.ts:38`). No e2e. |
| Integrity | Anti-collusion, anti-tanking | Built | **Wired** | `lib/integrity/CollusionDetectionEngine.ts:166`, `TankingDetectionEngine.ts:182`; native = event-driven (on trade accept / week finalize), imported = daily via `commissioner-workspace-refresh`. ~29 tests. Lineup-integrity audit is NFL only, Sleeper only among imports. |
| Integrity | League health meter | Built | **Wired** | `lib/league-health/league-health-engine.ts:202` (0.35 engagement + 0.30 fairness + 0.35 sustainability). Risk: missing inputs default to *healthy* values (12 active managers, 100% lineups), which inflates a score built from partial data. |
| Lineups | Illegal-lineup alerts | Built | **Partly** | Manager alert (Chimmy pre-slate check) and commissioner flags exist. **"How long the lineup has been illegal" is not tracked anywhere** — only weeks-flagged after the fact — yet the commissioners page sells it (`commissionersCopy.ts:93-109`). |
| Drafts | Keeper auto-placement | In progress | **Wired** | `lib/keeper/keeperAutoBoard.ts`, cost rules `keeperRules.ts`. Possible contradiction: an `AUCTION_DRAFT` refusal code still exists while the header says auctions are handled. |
| Drafts | Auto dynasty rookie draft order | Not started | **Wired** | `lib/rookie-order/automaticRookieOrder.ts`, lottery `lib/draft-lottery/rookieDraftLottery.ts`, 12 test files. The plan is out of date here. |
| Lineups | AF Pro auto-fill; commissioner option | Built; option undecided | **Wired (both)** | AutoCoach `lib/autocoach/AutoCoachEngine.ts`; commissioner `fill_empty_starters` (on unless switched off), auto-switch injured, auto-bench byes — all in `/api/redraft/waiver-process`. |
| Payments | Dues tracking | Not started | **Wired (tracker only)** | `lib/dues/duesTracker.ts`, LeagueSafe email ingest `app/api/integrations/leaguesafe/inbound`. The plan is out of date here. ⚠ See §5: dormant code that *would* hold entry fees. |
| Trades | Trade evaluator v1, emailed | In progress | **Partly** | Grader `lib/decision-os/trade/leagueTradeGrader.ts`; email `lib/trade-intel/tradeNotifyService.ts` via Resend. **Email reaches imported Sleeper leagues only** (`tradeNotifyService.ts:575`). |
| Trades | Chimmy uses engine numbers | (Phase 5 goal) | **Partly** | ~40 tools (`lib/chimmy/tools/chimmyTools.ts`), grade letters must come from the engine (`tradeGradeCheck.ts`). Free-text numbers are checked by a second model that **lets the answer through if the check fails** (`decisionAnswerCheck.ts`). |
| Data | Unified data layer | Built | **Partly** | An adapter interface exists (`lib/sports-data-gateway/adapter.ts`) but only 4 providers implement it; real ingestion is per-provider (`lib/workers/providers/*`). Season-awareness lives inside each handler, not in the schedule. |
| Data | Canonical player IDs | (Phase 1) | **Exists, incomplete** | `PlayerIdentityMap` (`prisma/schema.prisma:366`) + `PlayerProviderIdentity` (:18598). **No Yahoo column.** |
| Formats | Guilly, Survivor, Zombie | In progress | **Selectable** | Survivor and Survivor Guilly are open to everyone; only `SURVIVOR_RELEASE_ACCESS=reserved` closes them (`lib/survivor/reservedRelease.ts`). |
| Formats | Big Brother, Pirate | Unverified | **Selectable** | — |
| Formats | King Buffalo Tournament | Unverified | **Selectable elsewhere** | Created at `/tournament-hub/new`, not in the wizard. |
| Formats | King of the Hill | Built | **Selectable** | A Redraft or Keeper league with `leagueVariant = king_of_the_hill`, all seven sports. Engine in `lib/king-of-the-hill/`; public page `/formats/king-of-the-hill`. |
| Formats | Merged Devy, EFL Dynasty | Unverified | **Variants, not formats** | Merged Devy = `merged_devy_c2c` variant; EFL = a Commissioner OS template applied to an existing dynasty league. |
| Commissioner | Hub + minutes saved | (Phase 3) | **Hub wired; minutes saved not found** | `components/core-app/screens/CommissionerHub.tsx` has a large card set; no time-saved metric anywhere. |
| Growth | Referral / partner codes | In progress | **Wired, behind `PARTNER_CODES_ENABLED`** | `lib/partner-codes/*` incl. Stripe Connect payouts of AF's own commission. |
| Billing | Subscriptions, token packs | Built | **Wired** | `lib/monetization/catalog.ts`, webhook `app/api/stripe/webhook/route.ts`, cancel via billing portal. |
| Apps | iOS, Android | Built | **Wired** | iOS = Capacitor remote-URL shell (`ios-app/`), Android = TWA (`docs/play-store/twa-manifest.json`). |
| Brand | AF Crest defaults | In progress | **Mostly wired** | `lib/league-media/leagueCrest.ts`; robot king remains as fallback and in commissioner art, ChimmyFab, PlayerVerdict, bracket board. |
| Growth | Anonymized public demo league | Not started | **Exists** | `app/demo/*`, `lib/demo-league/*`, refuses to serve if real identifiers survive. The plan is out of date here. |
| Analytics | Humans separated from bots/crons | Unverified | **Partly** | Server side tags cron/bot UAs (`lib/observability/requestContext.ts:71,91`). **PostHog has no bot filter.** No `import_failed`, `paywall_viewed` or `trade_graded` event exists. |
| Infra | Railway + Neon; no Vercel/Supabase | Unverified | **Partly** | Still on Vercel packages: `@vercel/blob` **is the live storage for avatars, chat photos and uploads** — removing it is a migration, not a cleanup. `@vercel/functions` `waitUntil` in 5 import paths (behaviour on Railway unknown). Supabase: no packages, but ~45 root `supabase_*.sql` files, a `supabase/` folder, and a health monitor that reports "down" when `NEXT_PUBLIC_SUPABASE_URL` is unset. |

## 2. Format automation (what actually triggers each format's weekly rules)

`SS` = `/api/redraft/score-sync`, every 5 min (`cron-schedule.json:155-157`).

| Format | Trigger | Gap |
|---|---|---|
| Zombie | SS (activation, weekly resolution, housekeeping) | — |
| Tournament / King Buffalo | Hourly `/api/tournament/automation`; daily weekly scores; hourly announcements; **season KBI every 5 min** via a fast-tier overlay (`scripts/cron-fast-tier-loop.mjs:218`) | — |
| Survivor | SS (scores, planned season runner, NBA tribe sit-outs, notifications) + draft-tick overlay | — |
| Survivor Guillotine | Weekly rules in `/api/cron/waivers` (5 min); provider ingest overlay returns 503 unless `SG_PROVIDER_INGEST_ENABLED=true` | — |
| Guillotine / Guilly | SS (chops, stat corrections, re-entry draft, alerts) | — |
| Best Ball | SS → `scoreRosterBestBall` | The generic `weeklyProcessor` optimizer has no scheduled caller. |
| Devy | Intel refresh inside `/api/cron/import-players` | **Devy worker has no launcher**; graduation/promotion (`runLifecycleAutomationSync`) is **manual only**. |
| C2C / Merged Devy | SS + hourly `season-week-roll` | — |
| Salary Cap | **Nothing scheduled** | Rollover/expiration/advance only via commissioner routes. |
| Big Brother | GitHub Actions every 15 min (POST), **only if** `/api/af-debug/sha` reports `capabilities.bigBrotherDeadlines === 1` | Verify the capability is on in production. |
| Keeper | Hourly `/api/keeper/session` | — |
| Pirate | SS (claims, reminders, lineup evidence) | — |
| King of the Hill | SS (`runKingOfTheHillForSeason`: crown, bonus, releases, chat post) | Season finalize crowns the champion. |

Cross-cutting, all confirmed:
- The shared specialty automation orchestrator has **no scheduled caller** (manual route, commissioner manual run, worker, weekly processor).
- The league-engine/BullMQ worker has **no launcher** in production (`instrumentation.ts:92-96`); integrity and AutoCoach were moved inline because of it. Anything still queued there never runs.
- `processAllActiveLeaguesForWeek` has **no caller** outside one test.
- **Cron hosts:** GitHub Actions fast/slow tiers, `big-brother-deadlines`, `wc-cron`, plus a Railway `allfantasy-cron` service (`Dockerfile.cron`) that stays **dry-run unless `CRON_SCHEDULER_LIVE=1`**, plus `Dockerfile.bracket-results` and a zombie staging cron. All target `APP_URL` = the worker service on `worker-release` (moves once a day).
- **The cron registry is at its 60-schedule limit**, so many jobs ride inside `/api/redraft/waiver-process` and `commissioner-workspace-refresh`. One failing route takes out many features.
- `lib/engine-testing/simulation` is a **preset/payload dry run only**: no fake clock (`new Date()`), no bot managers, no week-by-week rules. The plan's Phase 0 season simulation has to be built, not extended.

## 3. Create-a-league bugs (top fix priority)

1. ✔ **Server field errors never reach their field.** `lib/create-league-v2/submit.ts:329` keys each server error by the text before the first dot of its path, so `conceptSetup.totalCap` becomes `conceptSetup`, while the wizard reads `fieldErrors['conceptSetup.totalCap']` (`CreateLeagueWizard.tsx:1935`), `draftDate`, `draftTime`, `timezone`. Server uses `concept`; wizard reads `leagueType`. Only the Review banner shows them.
2. ✔ **Server errors land on a step the user is not on.** Submit runs from Review; errors merge only into Basics/Draft, nothing navigates there, and any edit clears them.
3. ✔ *No user impact (checked 2026-12-12).* Only `playoffByeCount`, `taxiAllowNonRookies` and `taxiAllowMoveOutAfterDeadline` are actually sent; `commissionerAi`, `userAi` and `introVideoUrl` live in wizard state and are never sent. The server does not keep `conceptSetup` whole for dynasty (it reads named keys). None of these has a control in the wizard, and the server defaults match what is sent (taxi rookies-only: wizard `false`, `League.taxiAllowNonRookies @default(false)`), so no choice is lost. Dead payload, not a dropped setting.
4. *No user impact.* Same shape: state-only defaults with no wizard control.
5. ✔ Devy/C2C playoff/bye numbers are not refitted when team count changes, but the Draft step blocks on them with no control to fix it.
6. ✔ **C2C taxi size ignored:** client sends `taxiSlots` (`submit.ts:152`), server reads `taxiSize` (`createCanonicalLeagueInTransaction.ts:1106`).
7. ✔ **One create path now (2026-12-12).** Deprecated `POST /api/league/create` served `/startup-dynasty` (toast-only errors), Guilly setup, the mobile `/api/app/leagues` proxy and the zombie universe. All moved or retired, and the route is deleted.
   - ✔ 2026-12-12: **Guilly setup** now posts to `POST /api/leagues`. Before the old route was deleted, a real-database test created the same Guilly league through both routes and found no field that differed except ids, timestamps and the creator's name; it now checks the saved league directly.
   - ✔ **`/startup-dynasty`** retired: it was unlinked and its default mode linked a Sleeper/ESPN league by ID. It now redirects (temporarily) to `/create-league`, which has import.
   - ✔ **Zombie universe create route** deleted with the unused `LeagueCreationWizard`, its only caller.
   - ✔ **`/api/app/leagues` POST** removed and **`POST /api/league/create` deleted.** The iOS app is a web view that creates through `/api/leagues` (production logs show it), and 14 days of logs showed zero requests to either old path. GET `/api/app/leagues` stays.
8. ✔ **No default test hits the real create API.** Now `__tests__/create-league-v2/create-league-db.test.ts`: the wizard's own submit → the real handler → a real Postgres, NFL redraft and dynasty, run by `.github/workflows/create-league-db.yml` on every PR touching create-league code.
9. ✔ **Name rule.** The real defect was worse than the mismatch: the server checked length *before* trimming, so `"   "` passed and was saved as an empty name (same for `scoringPreset`). Now trimmed first. The minimum stays 1 on purpose: Survivor Guilly setup posts here and only requires a non-empty name, so raising it to the wizard's 3 would start refusing names that work today.

## 4. Site speed (PageSpeed mobile, 2026-12-11, production)

| Page | Perf | FCP | LCP | TBT | SI | SEO |
|---|---:|---:|---:|---:|---:|---:|
| Landing | 89 | 2.1 s | 2.1 s | 320 ms | 3.3 s | — |
| Sign-up | 67 | 1.8 s | 6.2 s | 370 ms | 3.4 s | 69 |
| Sign-in | 72 | 2.6 s | 6.2 s | 140 ms | 3.3 s | 100 |
| 404 | 78 | 1.8 s | 1.8 s | 760 ms | 4.2 s | 54 (expected for a 404) |

Causes found:
- **Sign-up/sign-in LCP:** the whole server response for `/login` and `/signup` is a "Loading…" shell (`components/auth/ClientOnlyAuthPage.tsx`); the form mounts only after all JavaScript downloads and hydrates. This is deliberate and test-enforced (`__tests__/root-language-provider-layout.test.tsx:524`) to stop an earlier hydration crash whose stated cause (a proxy-stripped header) was since fixed separately in `SafeGlobalChrome`.
- **404 TBT:** the page itself is static; the cost is global code in `app/layout.tsx`. `SafeGlobalChrome` bails only on auth routes, so the 404 also loads the service-worker lifecycle and the **Facebook SDK**.
- **Every page:** a render-blocking Google Fonts sheet with 7 families (5 used only by format pages); PostHog with session recording initialised on mount; no `browserslist`, so legacy polyfills ship.

**Measured locally 2026-12-11** (production build of `main`, `next start`, Playwright with Lighthouse's
mobile throttling: 150 ms RTT, 1.6 Mbps, 4x CPU; 7 alternating runs each, medians):

| | FCP | LCP | TBT |
|---|---:|---:|---:|
| Sign-up | 2.46 s | 4.19 s | 145 ms |
| Sign-in | 2.51 s | 4.07 s | 116 ms |
| 404 | 2.71 s | 2.71 s | 188 ms |

- **Every page ships ~445 KB of gzipped JavaScript before its own code** (1.5 MB raw). The largest piece is
  the full English dictionary (`lib/i18n/translations-en.ts`, ~147 KB gzipped), bundled on purpose so
  English needs no request; then PostHog (~84 KB gzipped); then React.
- **The local 404 blocks for ~190 ms; production measured 760 ms.** The build used here has no GTM,
  PostHog or Meta IDs, so the gap is third-party tags (the GTM container carries Meta, TikTok and Reddit;
  PostHog runs session recording; the Facebook SDK). Those are the biggest remaining cost on every page.
- **Moving the invisible global widgets to load after the page is interactive** (push prompts, music
  dock, service worker, sync jobs, trackers) saves ~26 KB gzipped on every page and ~15–20 ms of TBT
  locally. Real but small.
- **Sign-up/sign-in LCP is the form appearing after hydration** (the LCP element is the form's legal
  line). Only server-rendering the form moves it; see `ClientOnlyAuthPage` above.

## 5. Risks found in passing

- **Dormant code that would hold league money.** `app/api/leagues/[leagueId]/finance/entry-checkout` creates Stripe checkouts for league entry fees and the webhook writes a league treasury balance; payout routes exist too. ✔ Off unless `ALLFANTASY_LEAGUE_ENTRY_FEE_ENABLED` is exactly `'true'` (`lib/monetization/leagueEntryFeeKillSwitch.ts`). It contradicts "AF never holds money" — candidate for deletion, not just a flag.
- **Partner payouts move real money** (AF's commission via Stripe Connect), gated by `PARTNER_CODES_ENABLED`, run from the `stripe-key-health` cron.
- **Two cron executors** exist; CLAUDE.md documents only the GitHub one.

## 6. Not yet known (needs production reads, not code reads)

- Whether `CRON_SCHEDULER_LIVE`, `DRAFT_TICK_CRON_ENABLED`, `SG_PROVIDER_INGEST_ENABLED` and the Big Brother capability are on in production.
- Last successful run per cron route (the plan's Phase 0 step 1).
- Whether each importer passes against a real league (needs committed fixtures first — Sleeper, MFL and Yahoo have none).

## 7. Phase 1: player ID match rate (measured 2026-12-12)

**Measured on production, read-only**, with `npm run report:player-id-match-rate` (`scripts/report-player-id-match-rate.ts`).
The connection is put into `default_transaction_read_only` and the server must refuse a write before
anything is read. It uses the app's own matcher, `resolveRosterPlayerIdentities`, which covers imported and native
(`platform: 'manual'`) leagues. A run with any failed query prints
no rate, because those matchers turn a failed query into "no match".

**Gate: 99% or more of rostered players match a canonical ID. Overall 99.8% (382,553 of 383,387 slots),
re-measured 2026-12-12 after the fixes below** (first run: 99.7%). Sleeper NFL is 93% of all slots, so the
per-platform rows are what matter:

| Platform · sport | Leagues | Slots | Matched | Rate | Before | What the misses are |
|---|---:|---:|---:|---:|---:|---|
| Sleeper NFL | 1,019 | 355,589 | 355,587 | 100.0% | 100.0% | 2 ids |
| Sleeper NBA | 17 | 4,490 | 4,490 | 100.0% | 100.0% | — |
| Fantrax NCAAB | 3 | 8,579 | 7,986 | **93.1%** | 93.1% | 309 Fantrax ids with no player record |
| Fantrax NCAAF | 3 | 6,717 | 6,551 | 97.5% | 97.5% | 152 Fantrax ids with no player record |
| ESPN NFL | 14 | 2,467 | 2,467 | 100.0% | 91.9% | — (were team defenses) |
| Fantrax NFL | 2 | 1,786 | 1,784 | 99.9% | 99.9% | 2 ids |
| Fantrax NBA | 3 | 1,026 | 974 | **94.9%** | 94.9% | 52 Fantrax ids with no player record |
| Native (all sports) | 35 | 2,210 | 2,210 | 100.0% | 99.5% | — (were team defenses) |
| Fleaflicker NFL | 1 | 261 | 244 | **93.5%** | 86.2% | 17 players, mostly kickers: the import stored their club wrongly (fixed for the next import) |
| Yahoo NFL | 1 | 153 | 151 | 98.7% | 0% | 2 players whose club differs from ours (Singletary, Dobbins): refused, not guessed |
| Fantrax NHL | 1 | 109 | 109 | 100.0% | 100.0% | — |
| Fantrax MLB | 1 | 0 | — | — | — | 36 rosters are empty (a 2027 league before its draft), not unreadable |

Not counted as players: 1,757 Sleeper empty-slot markers (id `0`).

Found while measuring:
- ✔ **Fixed 2026-12-12: one shared team-defense id.** It is the team code (`MIN`), which `SportsPlayer` already
  holds for every defense because Sleeper uses it. `lib/player-identity/rosterLabelResolution.ts` maps ESPN
  `-16026`, native `CIN` / `nfl:def:ARI`, pasted Yahoo `seahawks|DEF|SEA` and Fleaflicker `2345` (from the
  roster's own labels, only when they agree) onto it, inside the shared matcher.
- ✔ **Fixed 2026-12-12: Yahoo leagues pasted before 2026-11-26** still held `yahoo-paste:` ids. The shared matcher
  now names them by the paste import's own rule (name, current club, position; a name that fits two players is
  refused). No Yahoo id column was needed: a pasted league carries no Yahoo ids.
- ✔ **Fixed 2026-12-12: the Fleaflicker import stored each player's short name ("T. Bass") as his club**, so its
  kickers could not be matched. It now stores the club (`proTeamAbbreviation`); existing rosters improve on re-import.
- **Still open: Fantrax NCAAB, NCAAF and NBA.** Those ids have no player record to link to; the weekly Fantrax
  linkers (`fantrax:*-identities:last-run`) report hundreds unmatched per sport. The review queue now records
  each with the name the roster holds, so they can be worked through.
- ✔ **Fixed 2026-12-12: Chimmy could not name players in native leagues.** `RosterContextProvider` (and
  Chimmy's injury, start/sit and portfolio tools, player cards, draft HQ) go through
  `resolveRosterPlayerIdentities`, which had no `manual` branch: it matched 0 of 2,210 native slots while the
  trade screen named them through `resolveNativeRosterPlayers`. It now delegates native leagues to that
  resolver; re-measured on production, 2,198 of 2,210 (the 12 misses are team defenses).
- **No League Tycoon importer** exists, so there are no League Tycoon ids to map.
- ✔ **Review queue added 2026-12-12** (migration `20261212230000_player_id_review_queue`): the shared matcher writes
  every rostered id with no player record to `player_id_review_items`, one row per (platform, sport, id),
  at most once per id per process every 6 hours, never blocking the read. Team defenses are tagged
  `team_defense`. Rows stay `open` until linked or ignored; no screen for that yet.

## 8. Work order 2026-12-12 — progress log

### §1 Crash when reopening the app after a deploy (in review, not yet live)

**Cause, confirmed in code:** after a deploy, a tab or suspended app still runs the previous build.
Its next lazy screen asks for that build's hashed `/_next/static` chunk, the new container does not
have it, and the request 404s. The build id is pinned (`af-stable-1`), so Next cannot see the skew.
The old recovery path (`reloadIfNewVersion`) waited on a version-marker read and skipped the reload
whenever that read failed or music was loaded.

**What changed:**
- **Old chunks stay servable for 7 days** (`scripts/lib/static-archive.cjs`, called from
  `scripts/next-build.cjs` after a build that passed). Each web build archives its static files and
  copies the last 7 days of older ones into its own `.next/static`, never overwriting its own.
  Railway buckets are private-only, so `assetPrefix` pointing at a bucket (the work order's
  suggestion) cannot work; restoring into the image keeps static serving as fast as today. A file is
  pruned only once no build has shipped it for 7 days. This step can never fail a build. The worker
  skips it.
- **Reload on resume:** `NewVersionReload` reads the version marker fresh (with retries) when the
  page comes back after more than 2 minutes in the background, or from the back/forward cache.
  If the deployment changed, the page reloads before the reader can tap anything. Draft rooms,
  loaded music, unsaved work and typed text get the banner instead. Every page now records the
  deployment it booted on (one small read once the page is idle). Before this, only `/core`
  recorded it, so a resume check anywhere else would have compared the new deployment with itself.
- **Global chunk-error handler** (`components/shell/ChunkErrorRecovery.tsx`, imported statically in
  the root layout). On `ChunkLoadError`, a failed dynamic import or a 404'd `/_next/static`
  script/stylesheet, the page reloads once at once, with a 30 s loop guard. If music, unsaved work or
  typed text would be lost, it shows "AllFantasy updated. Tap to refresh." instead of an error panel.
- **Error panels** (`app/error.tsx`, `app/global-error.tsx`, the `/core` `error.tsx`): Reload (a
  full reload) is the primary button, and Home / Dashboard / My leagues are secondary. A chunk
  failure caught there reloads at once without waiting on the marker. `CoreScreenErrorBoundary`'s
  "Try again" also reloads fully when the failure was a missing chunk.
- **Tests:** `__tests__/static-archive.test.ts` (two-deploy simulation, retention, no overwrite, size
  cap, failed uploads), `__tests__/core-app/reopen-after-deploy.test.tsx` (resume and global handler
  against the real deployGuard), `__tests__/core-app/reload-after-deploy.test.tsx` (panels), and
  `e2e/chunk-skew.spec.ts` (real browser: chunks 404 after load → reload; music → banner;
  back/forward-cache return onto a new deployment → reload). All three browser tests pass in
  Chromium against a dev server (2026-12-12).
- **Banner position:** on a phone inside `/core` it sits 12 px above the tab bar (measured when it
  appears), and elsewhere 16 px above the bottom edge.
- **Proposal, not built:** `docs/deploys/staging-and-batched-promotion.md`.

**Still open / unverified:**
- The archive has not run on Railway yet. Its first build only seeds the archive, so protection
  starts with the second deploy after this lands. Check that build's log for the
  `[next-build] static archive (...)` line.
- Where the archive lives. Without `AF_STATIC_ARCHIVE_S3_CONFIG` it lives in the Railpack build-cache
  mount (`.next/cache/af-static-archive`). It is unproven that this mount persists between web builds,
  and a cache can be evicted. A dedicated private bucket is the durable option and needs the
  founder's OK: create the bucket and set the variable on `allfantasy-v2-main` (setting a variable
  redeploys).
- Image size grows by the restored files, capped at 1 GB (`AF_STATIC_ARCHIVE_MAX_MB`). Measure
  after the first week.
- Baseline metrics 1–6 from the work order were not measured in this pass.

### §2 Cost and job health (in progress)

**§2a.1 — tracked leagues not linked to a league row (measured 2026-12-12, read-only).** The audit's
"2,085 tracked vs 1,036 leagues" gap is mostly NOT orphans: `league_sync_state` keeps two rows per
Sleeper league (`sleeper:<id>:2026` and `sleeper:<id>:2026:active`), so 2,085 rows are 1,043 distinct
leagues, and 2,072 of the rows match a `leagues` row. The true orphans are 16 rows, every one a
synthetic id created 2026-12-08/09 (`commissioner-story-private-…`, `commissioner-private-pattern-…`,
`commissioner-private-provider-roto-…`, `yahoo-private-…`), with "league gone at provider" or "no
stored credentials". They look like test fixtures that reached production. **Waiting on approval to
drop them from sync.** The duplicate row-per-league is worth folding into the §2a.5 merge.

**§2d — honest job statuses (done in code, in review).**
- `withSyncJobRun` statuses are now `success | no_work | waiting | partial | failed`. `no_work` and
  `waiting` are opt-in, never inferred. A `partial` that names no failing step now says so in
  `error_message` instead of leaving it empty.
- `normalizeRunStatus` treats `no_work` and `waiting` as healthy.
- `cron-freshness-check` alerts (DEGRADED) on `partial` twice in a row, as well as on `failed`.
  Measured on the day, this names 4 jobs: season-week-roll, draft-analysis-maintenance, trade-agent
  and decision-os-activity-ingest. The first three are on the §2e broken list.
- **`cron-redraft-score-sync` was not partial because weeks were waiting.** It was partial on 726 of
  727 runs because one of the two active zombie leagues threw on every tick and the error was
  discarded (no log line either). The row now names the league, week and error, and the run reports
  `waiting` only when the sole reason for no work is a week whose games are not final.

**§2e — broken jobs.**
- `draft-analysis-maintenance` (157/157 failed): the source inventory (~3,000 Sleeper NFL drafts)
  passed a hard 2,000 cap, so every run threw before doing anything. It is now read in chunks up to
  20,000. The cron row records a safe error class instead of dropping the error.
- `season-week-roll` (2 `RUNTIME_REFUSED` every run): the row now names each refused league with the
  runtime's code and message, plus the `FORMAT_NOT_SUPPORTED` leagues. All 14 leagues it considers
  are native (none imported). Fix the two once the next run names them.
- The rest of §2e is in PR #4739 (stacked on #4735). Each fix starts from production rows or logs:
  - **adp-refresh:** failed whenever an FFC format answered with 0 players (dynasty and rookie have 62/61
    drafts and 0 players off-season). Now it fails only when a feed does not answer; a stale sample warns
    only in Jul–Sep.
  - **af-market-values:** the worker was SIGKILLed at 09:03–09:08 UTC on 6 of the last 8 days (RSS
    5.5–6.3 GB). The dispatcher's retry started a second rebuild 2 min after the first. The trade read
    is now paged (2,000 rows), and a retry while a rebuild runs records `waiting` and exits.
  - **Survivor feeds:** NFL failed 101/2,037 runs on single fetch errors (now 2 retries). NBA failed
    381/2,037 on box scores still inside their normal delay (now `waiting` until a grace window passes).
  - **Player game log import** (read 688 NHL / 308 NBA / 1,441 NCAAB rows, wrote 0, every run): the
    cache is week-keyed and `/live` rows for daily sports carry no week. The weekly scorer reads
    `player_game_stats` for those sports, so nothing needed this write. Removed (one fewer Rolling
    Insights fetch per sport per run). Team lookups no longer read "ambiguous" just because `SportsTeam`
    has one row per source.
  - **trade-agent** (40/51 partial, no reason): a time-budget stop is by design; it is now `success` with
    a named warning. Any `partial` that names its step only in warnings now shows it in `error_message`
    (college-weekly-projections' 181 partials were "NCAAB final box feed unavailable for <date>").
  - **X news is broken, not quiet:** no `x_grok_search` row since **2026-09-16**, yet every run recorded
    success in 1–4 s. A refused xAI call was turned into "no news". It is now a recorded error with the
    HTTP status, so the first run after deploy names the cause. Likely an xAI key or model problem; that
    fix needs the error text.
  - **Odds and devy-intel:** working, but their heartbeats never recorded counts (`game_odds` got 126 NFL
    rows in 2 days while every run said 0). Counts are recorded now. Odds stay an input signal only.
  - **ncaab-devy-pool** (failed daily): Rolling Insights rows name the player in `player`, which the seed
    never read, so it rejected all ~21,900 rows and never wrote one. All 5,532 NCAAB devy players come
    from `espn-ncaab-rosters`. Fixing the key would duplicate every player (RI spells schools
    differently and the unique key includes the school), so the RI seed is stopped instead.
- Still open in §2e: espn-ncaab-rosters (1 rejected snapshot or school per run, minor); player images
  (the all-sports run stops after 1 of 7 sports on budget); X news root cause (after the next run).

### §2a.1 Orphan sync rows: dropped (approved 2026-12-12)

The 16 `league_sync_state` rows with synthetic ids (`commissioner-story-private-…`,
`commissioner-private-pattern-…`, `commissioner-private-provider-roto-…`, `yahoo-private-…`;
13 sleeper, 1 fantrax, 2 yahoo, all created 2026-12-08/09) were deleted. Before deleting, each was
checked to have no row in `leagues`, `LeagueBinding` or `league_seasons`. The 4 real leagues that
never synced (2 with no stored credentials, 2 gone at Sleeper) were kept. Nothing in the repo or on
`origin/main` builds these ids, so they most likely came from a one-off test run against production,
not a recurring job. Re-check with:
`SELECT count(*) FROM league_sync_state WHERE "externalLeagueId" ~ '^(commissioner-story-private-|commissioner-private-pattern-|commissioner-private-provider-roto-|yahoo-private-)'`
(0 right after the delete).

### §5 SEO (part) and §7 Security (part)

- **§5.1 Scheduled blog posts:** already fixed on the read side. `lib/automated-blog/liveArticles.ts`
  makes a scheduled post live the moment its time passes, on /blog, the sitemap and the feed. The
  audit read a stale comment. One public reader still bypassed it (`GET /api/blog`) and now uses it.
  Production: 21 published (last Nov 17), 3 scheduled (one due Dec 3, live now), **16 drafts waiting
  on human review**. The stall is review, not code, and the human step stays.
- **§5.2 Sitemap:** zen, meditation, breathing and horoscope are no longer listed. The pages stay live.
- **§5.3 / §7.8 robots.txt:** disallows /api (except the share-card image routes `/api/share/` and
  `/api/push-card/`, which X's card crawler needs), /core, /dashboard, /admin, /settings, /messages,
  /onboarding and other signed-in or machine routes. Blocks GPTBot, CCBot, Google-Extended and
  Bytespider; AI search bots stay allowed. `/dev` is written as `/dev$` and `/dev/`, because a plain
  prefix would also block the public /devy pages.
- **§5.5 Player pages (in PR):** 14,393 player identities resolve to a page; 10,791 have no team, and all
  were indexable. A page with no team, no season stats and no projection now sends `noindex, follow`: it still
  renders, and its links still count (`lib/seo/playerIndexing.ts`). The sitemap already listed only players with
  a team (3,596). A failed data read keeps the page indexable. How many no-team pages still have stats is not
  measured; stats are read per page, not stored on the player row.
- **§5.4 League-type pages (part, in PR):** all 13 format pages now carry FAQPage structured data built from
  the same list the page shows, and a test compares the two on the rendered HTML. Each page already had its
  rules (from the demo league) and a link to a full sample season. **Not done:** a written example week and
  longer rules on the page (that changes how the pages look), and a page for tournament,
  which has none yet. §5.6: nothing here needs Search Console or Bing access yet; checking
  that Google honours the new noindex will.
- **§7.6 Secret comparison:** `lib/security/secretCompare.ts` (`crypto.timingSafeEqual` over SHA-256
  digests, so length isn't leaked either) replaces `===` in 6 cron routes, internal GraphQL, and both
  checks in `lib/ai/opponents/apiGuards.ts`. Middleware and `requireCronAuth` already used a
  constant-time compare; middleware runs on Edge, so it keeps its own.
- **§7.5 Headers:** HSTS max-age is now 2 years. `Cross-Origin-Opener-Policy: same-origin-allow-popups`
  is sent everywhere EXCEPT `/import/yahoo-receive` and the login hop back to it: the Yahoo "Send to
  AllFantasy" bookmark talks through `window.opener` from a Yahoo page, and COOP would break that import
  silently. **Waiting on approval: `includeSubDomains; preload`.** Railway serves only the apex and
  www, but other DNS records (e.g. an email click-tracking host) are not visible from here, and
  preload is hard to undo. Nonce CSP mode was not switched; that needs a production probe first.
- **§7.9 Crypto inventory:** `docs/crypto-inventory.md`. Fixed: league join codes and World Cup invite
  codes came from `Math.random` (now `crypto.randomInt`, same format). Left for a decision: league
  join passwords use PBKDF2 at 10,000 iterations (OWASP: 600,000; raising it needs rehash-on-join);
  no key-rotation id on stored league credentials; Cloudinary upload signing is SHA-1 (needs an
  account setting to move to SHA-256).
- Not started in §7: Redis rate limiter, Chimmy cost guard, prompt-injection tests, dependency
  updates, login protection.

### §2f Neon (measured 2026-12-12, read-only; nothing changed)

- **Slowest by total time** (pg_stat_statements): roster scope query 2.9 s mean × 3,835 calls =
  **3.1 h**; `platform_notifications` distinct users 2.7 s × 1,013 = 46 min; the `player_game_stats`
  stat-key scan 1.6 s × 1,365 = 37 min; `player_game_stats` JSON averages 2.4 s × 819 = 33 min.
- **Index gaps found:**
  - `platform_notifications` has no index that starts with `createdAt`. The digest query walks
    `(userId, createdAt)` on its second column: 66 ms and 13,500 pages warm, seconds cold.
  - `redraft_roster_players` (455k rows) is indexed on `rosterId` alone, but the roster-scope query's
    per-player `NOT EXISTS` filters roster + player + `droppedAt IS NULL`.
  - **Approved 2026-12-12, in PR (migration `20261213000000`), applied to production on merge:**
    `("createdAt")` on platform_notifications, and a partial covering index
    `("rosterId", "playerId") INCLUDE ("acquisitionType") WHERE "droppedAt" IS NULL` on
    redraft_roster_players. EXPLAIN ANALYZE of the roster-scope query (2.8 s) put 2.26 s in 14,239
    probes that each read ~45 heap pages only to test those three columns; the index can answer them
    without the heap. Re-run the EXPLAIN after deploy to confirm.
- **Retention:** `sync_job_runs` is the largest table (2.9 GB, 3.09 M rows since 2026-04-27) and
  nothing pruned it. 1.77 M rows are older than 30 days, 167k older than 90. **Approved 2026-12-12, in
  PR:** the hourly reaper (`/api/cron/reap-sync-runs`) now deletes success/skipped/no_work/waiting rows
  after 30 days and failed/partial/timed_out after 90, never `running`, never a job's newest row,
  5,000 rows per batch, 15 s per run (`lib/production-health/pruneSyncJobRuns.ts`). The backlog
  clears in about a day. The table stops growing; its on-disk size will not shrink without a
  `VACUUM FULL`, which locks the table and would be a separate decision.
  `SYNC_JOB_RUNS_PRUNE_DISABLED=true` turns it off.
- Not done: the SportsInjury write-on-change hash, domain_os_facts reads, the 18 test ADP-seed leagues,
  and the Neon always-on setting.

### §7 Security, second pass (2026-12-12, in PR)

- **7.1 Rate limiting.** `consumeSharedRateLimit` (`lib/security/sharedRateLimit.ts`) is the shared
  limiter: Upstash REST when configured, otherwise the BullMQ Redis (`REDIS_URL`), always with an
  in-process floor, so a Redis outage degrades to per-instance, never to unlimited. Each Redis command
  is raced against 800 ms because the BullMQ client never gives up on a command. Signup and password
  reset (IP and per-phone SMS budgets) moved onto it; sign-in, magic link, admin TOTP and phone-code
  sign-in already used it. **Still on the in-process `lib/rate-limit.ts`:** ~100 importers (imports,
  invites, most public GET routes). The full list of unprotected API routes is **not yet written**.
- **7.2 Chimmy cost guard.** Sign-in and per-user daily caps already existed. Added: the per-minute AI
  limit (`runAiProtection`) now counts in the shared store; a platform-wide daily ceiling of AI
  requests (default 5,000 per UTC day, about 150x the 474 calls measured over the last 14 days;
  `AI_PLATFORM_DAILY_CALL_CEILING` overrides) refuses with 429 and raises one alert a day through the
  error tracker; every refusal logs one `[ai-refusal]` line with a hashed user id and no message
  text. It is a ceiling in calls, not dollars: AF stores no token-level billing.
- **7.3 Prompt injection.** An audit of the Chimmy chat path found ~20 sites putting league, team
  and manager names, public league names and player-news headlines into the prompt raw. All now go
  through `sanitizeUntrusted`. A screenshot's text can no longer close its own evidence fence. Every
  write tool (lineup, trade, automation, league settings, draft queue) was already a confirm card:
  only `app/api/chimmy/actions/confirm` executes, with a signed, single-use, same-user token. New
  tests plant instructions in league data and in an image. Not covered: the free-prose fields in
  `lib/decision-os/grounding/serialize.ts`, and live web results, which the provider's server-side
  search tool handles on a path with no write tools.
- **7.7 Login protection.** Per-account (`lib/auth/passwordGuessBudget.ts`) and per-IP sign-in limits
  were already shared. Added a breached-password check on signup, reset and change: Have I Been
  Pwned's range API, where only 5 hex characters of the SHA-1 leave the server, failing open after
  1.5 s. `BREACHED_PASSWORD_CHECK_DISABLED=true` turns it off. **Turnstile needs Cloudflare keys.**
- **Not started:** 7.4 dependency updates and the xlsx replacement; 7.5 HSTS preload and the nonce
  CSP, both waiting on approval.

### §7 Security, third pass (2026-12-17)

- **7.1 Code-sending limits.** Sign-up, sign-in and add-a-phone texts, their code checks, the resend-verification
  email and passkey options now count in the shared store. They were per process, so every deploy refilled
  them. Adding a phone also gained a ceiling of 10 texts an hour per account: the resend pause alone
  allowed about 90 an hour to numbers of the caller's choosing.
- **7.6 Secret comparison.** The last five plain comparisons (three crons, schedule-stats ingest, World Cup QA)
  use `secretsMatch`. `__tests__/security/secret-compare.test.ts` fails if a server route adds another.

### §4 Invites and importing

- **4.1–4.3 The "Play in other leagues?" card (in PR):** `components/import-nudge/ImportOtherLeaguesCard.tsx`.
  - It asks for a Sleeper username, with "Other platforms" as a link. The join flow is unchanged.
  - Submitting opens `/import?provider=sleeper&username=…`, with the name filled in.
  - **Who sees it:** a member of a league they do not own who has imported no league of their own
    (`/api/import-nudge`).
  - **Where:** first on the league home. After one dismissal it appears once more, under a trade grade or
    under playoff odds (Standings, Season Outlook). The League Hub's empty state shows it until the second
    dismissal. After two dismissals it never shows again on that device. It is always an inline card, never
    a pop-up.
- **4.4 How imported data is used (in PR):** the import screen's first page now says, under the read-only
  promise: "We never use your league data to train models. To improve Chimmy we use only de-identified,
  combined usage," linking to privacy policy §4.2. The work order asked for copy saying imported data is
  used, anonymized, in AF's models. That contradicts §4.2, so you kept the current promise and the policy
  is unchanged. The line repeats §4.2's own terms, and a test pins it.
- **4.5 Invitee import rate:** `/admin/sync-capacity` shows the share of invitees who import a league of
  their own within 7 days (`lib/import-nudge/inviteeImportRate.ts`).
  - Baseline, last 60 days: **1 of 5 (20%)**.
  - Card events are in analytics as `import_nudge_shown`, `import_nudge_dismissed`,
    `import_nudge_submitted` and `import_nudge_other_platforms`, broken down by placement.
- **4.6 Capacity dashboard:** `/admin/sync-capacity` shows leagues per platform, the share on time against
  each tier's target and the average sync age.
  - Tier targets: every league within 12 h; leagues opened in the last 30 minutes within 15 min.
  - The 30-minute sync job checks the same numbers after each run. It emails the owner when on time drops
    below 95%, at most once every 6 hours across replicas.
  - Baseline today: **1,060 of 1,065 unique leagues (99.5%)** synced within 12 h.
  - The plan to move to a queue-backed, horizontally scaled worker is in
    `docs/scale/SYNC_WORKER_QUEUE_PLAN.md` (trigger: about 10,000 unique leagues).
  - Not measured yet: the game-day tier (20 minutes around kickoffs).
- **Checked:** screenshots of the card (league home, value moment, hub empty) and the import line at the 31
  device sizes, light and dark (248 shots). No control under 44 px, no text under 12 px, nothing past the
  edge, contrast 4.5:1 or better.

### §6 In-app ratings

- **iOS (in PR):** a new app plugin, `AppReview` (`ios-app/ios/App/App/AppReviewPlugin.swift`, registered beside
  `CareerWidgetPlugin`), shows Apple's own rating sheet. The page decides when
  (`lib/platform/appReviewPrompt.ts`):
  - after a trade the manager accepted goes through, or when a finished draft's summary loads;
  - at most once every 60 days per device, never in the first 3 days on a new install;
  - never in a visit where something crashed (the error boundary and uncaught errors mark the visit).
  - Apple adds its own cap (three a year) and may show nothing.
- **Needs a new App Store build.** The Swift was written on Windows and has NOT been compiled; build it in
  Xcode before submitting. Until that build ships, the page's request is refused by the old app and quietly
  ignored (it does not use up the 60 days).
- **Android: not done, and cannot be from the website.** The Play Store app is a Trusted Web Activity
  (`docs/play-store/twa-manifest.json`): the page has no bridge to native code, and Google's in-app review
  API is native-only. It needs a native Android wrapper (or a TWA with a custom native activity) — a
  decision for you, not a code change here.

### §3 Performance, first pass (2026-12-12, in PR)

- **3.7 Images:** `images.minimumCacheTTL` is 30 days (it was Next's 60 s default, so sharp
  re-encoded every crest and logo about once a minute). Sleeper and ESPN headshots already skip the
  optimizer (`unoptimized` or a plain `<img>`) in every component checked.
- **3.8 Caching:** `/public` media (videos, crests, badges, icons) is now served with
  `public, max-age=86400, stale-while-revalidate=604800`; it was `max-age=0`. The file names carry no
  content hash, so this is one day rather than `immutable`. `/_next/static` stays immutable. Not done:
  a size cap on the service worker's image cache, stale-while-revalidate for league screens.
- **3.9 Middleware geo:** already done. Cloudflare's `cf-ipcountry` / `cf-region-code` come first;
  the outside IP lookup runs only when no edge placed the request, cached per IP.
- **3.3 Modern browserslist: needs a decision.** Dropping the flagged legacy transforms means a
  Safari 16.4 floor, and an iPhone on iOS 15 or 16.0–16.3 would get JavaScript it cannot parse (a
  blank screen, including in the iOS app). Not done without a read of real browser versions.
- **3.11 `<main>` on the landing page (in PR):** the landing's root element is now `<main>` instead of a
  `<div>`, so every `.af-lp > *` gutter rule still matches. The footer now sits inside `<main>`, so it no
  longer counts as the page footer landmark; Lighthouse does not require one.
- **3.4 Fonts:** done separately in #4754: the Google Fonts stylesheet is inserted by a script, so it no
  longer blocks first paint (PageSpeed measured 750 ms on mobile), and `fonts.gstatic.com` is preconnected.
  Not done: splitting the rare display faces into their format pages, and metric-matched fallbacks.
- **3.6 Images, first step (in PR):** the landing's two small images were 122 KB for 36 px and 34 px
  marks (the Chimmy avatar was a 1024 px JPEG named `.png`). WebP copies at 3x display size are 4.5 KB;
  the originals stay for their other users. Not done: the other PNG/JPGs over 300 KB, the `<img>` width
  and height audit, `fetchpriority` on LCP images.
- **3.1 iOS app-bound domains (in PR, untested on a device):** `WKAppBoundDomains` lists allfantasy.ai and
  www.allfantasy.ai, and `limitsNavigationsToAppBoundDomains` is on, so WKWebView can run the service worker.
  Capacitor already opens hosts outside `allowNavigation` in Safari. A test keeps `server.url`'s host in the
  list. Nothing changes until the next App Store build, and **sign-in (Google, Apple, passkey), push, Face ID
  and in-app purchase must be tried on an iPhone before that build ships.**
- **3.2 Root-layout JavaScript (in PR):** the Meta Pixel library now downloads when the browser is
  idle (the `fbq` queue is still installed at once, so no event is dropped); the page-view tracker,
  partner beacon, the flag-off Spotify widgets and the comparison drawer left the first download.
  Push sheet, iOS push registrar and music dock were already lazy. On a dev server, before -> after:
  `fbevents.js` started ahead of DOMContentLoaded -> after the load event; 21 -> 17 script requests;
  landing screenshots match. Not done: analytics behind cookie consent (no consent banner exists),
  and splitting the remaining long tasks.
- **Not started:** 3.5 videos (375 MB, needs a quality sign-off), 3.10 unused CSS, 3.12 before/after
  comparison on live PageSpeed. No PageSpeed numbers have
  moved yet: nothing measured here is live.

## Decisions

- **2026-12-12, owner: label generated text "Chimmy", never "AI".** Where the build plan says AI-written text
  is labeled (Phase 5), the label names Chimmy (short form "CI"). The word "AI" does not appear in the product's
  visible text, including aria labels, titles and both languages.
