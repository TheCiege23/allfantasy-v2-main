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
| Formats | Guilly, Survivor, Zombie | In progress | **Selectable** | Survivor is gated in production unless `SURVIVOR_RELEASE_ACCESS=public` (`lib/survivor/reservedRelease.ts:11-18`). |
| Formats | Big Brother, Pirate | Unverified | **Selectable** | — |
| Formats | King Buffalo Tournament | Unverified | **Selectable elsewhere** | Created at `/tournament-hub/new`, not in the wizard. |
| Formats | King of the Hill | Unverified | **Not built** | "Coming soon" (`app/formats/[format]/page.tsx:23`); only a planning handler exists. |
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
| King of the Hill | **Nothing** | No engine; the handler only plans events. |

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

## Decisions

- **2026-12-12, owner: label generated text "Chimmy", never "AI".** Where the build plan says AI-written text
  is labeled (Phase 5), the label names Chimmy (short form "CI"). The word "AI" does not appear in the product's
  visible text, including aria labels, titles and both languages.
