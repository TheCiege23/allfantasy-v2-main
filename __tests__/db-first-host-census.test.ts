// @vitest-environment node
/**
 * A CENSUS OF OUTBOUND HOSTS, complementing scripts/check-db-first-api-boundary.mjs.
 *
 * That guard watches DATA_API_HOST_PATTERNS — a list. CLAUDE.md says so in as many
 * words: "The monitored-host list is NOT a census of our providers — check it
 * before you assume a provider is watched." A provider absent from it is invisible
 * to the guard no matter how heavily it is used, which is exactly how CFBD, api-sports
 * and Rolling Insights each stayed unwatched until someone happened to look.
 *
 * This scans instead. Every outbound host literal in lib/ and app/ must fall into a
 * declared category, so a NEW host fails on the commit that introduces it rather than
 * whenever someone next audits by hand.
 *
 * ⚠ IT CLASSIFIES, IT DOES NOT ENFORCE. Deciding a host is a data API that belongs
 * behind the DB-first rule is a real migration with real call-site work; this test's
 * job is to make sure no host is UNEXAMINED. DATA_API_UNMONITORED below is the
 * standing list of ones that are examined and known-unresolved.
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const repo = process.cwd()
/*
 * ⚠ `server/` IS A THIRD SOURCE TREE OF LIVE REQUEST PATHS.
 * `app/api/legacy/[...path]/route.ts` is a dispatcher that lazily imports handlers
 * from `server/api-route-modules/`, so a provider call there is as reachable as one
 * in `app/api` while being invisible to any `app/**` glob.
 *
 * The enforcing guard already walks it — it scans from the repo root — and reports
 * three violations there today. This census did not, which is the asymmetry worth
 * removing: the thing that CLASSIFIES saw less of the repo than the thing that
 * ENFORCES, so a genuinely new host could have landed in `server/` already
 * triaged-looking.
 *
 * Adding the root finds nothing today: `server/` names 7 hosts and all 7 are already
 * classified from their `lib`/`app` call sites. That is the intended outcome for a
 * preventive change — recorded here so the next reader does not mistake a quiet scan
 * for an unnecessary one. The same blind spot DID cost real coverage twice on
 * 2026-08-27: an api.sleeper.com caller in this tree, and two unguarded AI provider
 * calls found by the sibling spend census.
 */
const ROOTS = ['lib', 'app', 'server', 'scripts']
const SKIP_DIR = new Set(['node_modules', '.next', 'dist', 'build', '__tests__', '__mocks__'])

/** Pulled from the guard itself so the two cannot drift apart. */
function monitoredPatterns(): RegExp[] {
  const src = fs.readFileSync(path.join(repo, 'scripts/check-db-first-api-boundary.mjs'), 'utf8')
  const start = src.indexOf('const DATA_API_HOST_PATTERNS = [')
  const block = src.slice(start, src.indexOf('\n]', start))
  return [...block.matchAll(/\/\^?\(?[^\n]*?\/i/g)]
    .map((m) => {
      try {
        return new RegExp(m[0].slice(1, m[0].lastIndexOf('/')), 'i')
      } catch {
        return null
      }
    })
    .filter((r): r is RegExp => r !== null)
}

/**
 * The AI spend guard's declared exceptions, read out of its own test so the two files
 * cannot drift apart — the same reason monitoredPatterns() reads the guard directly.
 *
 * ⚠ COMMENTS ARE STRIPPED FIRST, AND THAT IS NOT COSMETIC. A bare /'([^']+)'/ over this
 * block returns 2 of 5 entries: the apostrophe in "the guard module's own docstring"
 * pairs with the OPENING quote of the next entry, which shifts every pairing after it
 * and silently swallows the rest. It fails quietly and in the direction that looks
 * clean, so the count is asserted below rather than trusted.
 */
function spendGuardExceptions(): string[] {
  const src = fs.readFileSync(path.join(repo, '__tests__/ai/ai-spend-guard.test.ts'), 'utf8')
  const start = src.indexOf('const PERMANENT_EXCEPTIONS = [')
  const raw = src
    .slice(start, src.indexOf('\n]', start))
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
  return [...raw.matchAll(/'([^']+)'/g)]
    .map((m) => m[1])
    .filter((v) => /^[\w./-]+\.(tsx?|mjs|js)$/.test(v))
}

/**
 * Categories that are NOT data-API reads, with the reason each is exempt.
 * A host matching one of these is examined and dismissed, not ignored.
 */
const CATEGORIES: Array<{ name: string; why: string; test: RegExp }> = [
  { name: 'report-export', why: 'Google Sheets receives tournament standings already computed from stored AllFantasy scores', test: /^sheets\.googleapis\.com$/i },
  { name: 'request-origin', why: 'NBA website used only as Origin and Referer headers; official JSON is fetched from the NBA stats and CDN hosts', test: /^www\.nba\.com$/i },
  { name: 'oauth', why: 'Google OIDC issuer used to authenticate signed Pub/Sub purchase notifications', test: /^accounts\.google\.com$/i },
  { name: 'platform-infra', why: 'Google Play purchase verification, fulfillment and catalog management, not fantasy data', test: /^androidpublisher\.googleapis\.com$/i },
  { name: 'payment-platform', why: 'Digital Goods payment method identifier and Google subscription-management link', test: /^play\.google\.com$/i },
  // Reviewed college/NFL biographies in verifiedNcaafReserves.ts are attribution
  // links returned with season-readiness evidence, never live provider reads.
  // The NEVER_FETCHED assertion below must continue to fail if a caller fetches them.
  { name: 'share-link', why: 'official athlete biography/season evidence links, never fetched at runtime', test: /^(broncosports\.com|byucougars\.com|gseagles\.com|hawaiiathletics\.com|hokiesports\.com|miamiredhawks\.com|msuspartans\.com|southernmiss\.com|txst\.com|utahstateaggies\.com|www\.bengals\.com|www\.chiefs\.com|www\.raiders\.com|www\.vikings\.com)$/i },
  { name: 'namespace', why: 'OOXML chart, drawing and relationship identifiers in locally generated Excel files; never fetched', test: /^schemas\.openxmlformats\.org$/i },
  { name: 'share-link', why: 'Stats Guy public attribution website; the separate API host is monitored', test: /^statsguyfantasy\.com$/i },
  { name: 'share-link', why: 'FantasyCalc public website, the credit link beside its trade values; the separate API host is monitored', test: /^fantasycalc\.com$/i },
  { name: 'first-party', why: 'isolated AllFantasy import browser QA', test: /^allfantasy-import-staging-staging\.up\.railway\.app$/i },
  { name: 'first-party', why: 'private CPU text service on the Railway network', test: /^chimmy-specialists\.railway\.internal$/i },
  { name: 'first-party', why: 'private Chimmy inference service inside our Railway project', test: /^chimmy-inference\.railway\.internal$/i },
  { name: 'first-party', why: 'our own origins', test: /(^|\.)allfantasy\.(ai|app|com|io|local)$/i },
  { name: 'first-party', why: 'isolated AllFantasy Pirate rehearsal cron calls to our authenticated staging app', test: /^pirate-web-staging\.up\.railway\.app$/i },
  { name: 'first-party', why: 'isolated AllFantasy Bracket staging gateway for authenticated Chimmy QA', test: /^bracket-qa-gateway-staging\.up\.railway\.app$/i },
  { name: 'first-party', why: 'our own origins', test: /(^|\.)clawship\.ai$/i },
  // Exact rehearsal origin used by the staging-only cron runner to invoke our authenticated
  // import route. Provider reads remain inside that route's existing bounded importers.
  { name: 'first-party', why: 'isolated Zombie rehearsal app — authenticated cron invocation', test: /^zombie-web-staging\.up\.railway\.app$/i },
  /*
   * ⚠ `cloudinary` WAS IN THIS ALTERNATION and matched api.cloudinary.com, which is an
   * upload API — lib/world-cup/worldCupChatImageUpload.ts POSTs to
   * /v1_1/<cloud>/image/upload. It is already listed under platform-infra below; the
   * only thing this rule did was win on ORDER and attach the wrong reason to it
   * ("consumed as a src, not a data read" — it is neither).
   *
   * The host was in the right bucket by luck and the wrong one by rule. Safe to remove:
   * api.cloudinary.com is the ONLY cloudinary host in the tree, so this alternation had
   * no other work to do.
   */
  { name: 'cdn-media', why: 'YouTube thumbnails loaded by the browser, not data-API reads', test: /^i\.ytimg\.com$/i },
  { name: 'share-link', why: 'Google Privacy Policy attribution link, never fetched', test: /^policies\.google\.com$/i },
  { name: 'share-link', why: 'Commissioner-supplied Google Sheets links are parsed for the workbook ID, never fetched', test: /^docs\.google\.com$/i },
  { name: 'platform-infra', why: 'Commissioner workspace reads an explicitly connected, allowlisted workbook with service-account access, not a general fantasy data feed', test: /^sheets\.googleapis\.com$/i },
  { name: 'source-citation', why: 'Premier League match report used as fixture provenance, never fetched', test: /^www\.premierleague\.com$/i },
  { name: 'cdn-media', why: 'image/asset host consumed as a src, not a data read', test: /(^|\.)(sleepercdn|espncdn|flagcdn|mlbstatic|nhle)\.com$/i },
  { name: 'cdn-media', why: 'image/asset host', test: /^(cdn\.nba\.com|cdn\.discordapp\.com|media\.api-sports\.io|img\.mlbstatic\.com|assets\.nhle\.com)$/i },
  /*
   * Weather ICONS only — /img/wn/<code>@2x.png. The weather DATA host is
   * api.openweathermap.org, which the guard already monitors. Bare openweathermap.org
   * sat in the data-API ledger on the strength of the name; every one of its call sites
   * builds an icon URL.
   */
  { name: 'cdn-media', why: 'OpenWeather icon assets, not the weather API', test: /^openweathermap\.org$/i },
  /*
   * app/layout.tsx renders `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?...">`
   * — a runtime font load, deliberately not next/font/google (see the comment at that <link> and
   * af-core.css: this repo's builds have failed for unrelated network/heap reasons before, and a
   * font fetch must not become a new way for the build to break). The browser fetches this CSS and
   * then the actual font files from fonts.gstatic.com directly; neither is a data read. The
   * gstatic host now appears as a literal only in lib/security/cspReportOnly.ts's font-src
   * allowlist, which is why it is matched here too.
   */
  { name: 'cdn-media', why: 'Google Fonts stylesheet and font files loaded by the browser, not a data read', test: /^fonts\.(googleapis|gstatic)\.com$/i },
  /*
   * Origins named only so lib/security/cspReportOnly.ts can ALLOW them: the Spotify player
   * SDK and embed, the YouTube highlight iframe, Stripe.js's API calls from the buy button,
   * and the Google Analytics beacon. The visitor's browser talks to them; our server code
   * reads nothing from them. Registered in NEVER_FETCHED below, so if code in lib/, app/,
   * server/ or scripts/ ever starts fetching one, this classification fails rather than
   * quietly exempting a data read.
   */
  { name: 'browser-only', why: 'loaded by the visitor\'s browser (SDK, embed, beacon) and listed in the CSP allowlist; never fetched by our code', test: /^(sdk\.scdn\.co|open\.spotify\.com|www\.youtube-nocookie\.com|platform\.twitter\.com|syndication\.twitter\.com|api\.stripe\.com|hooks\.stripe\.com|www\.google-analytics\.com)$/i },
  // Apple MusicKit JS: a <script src> the visitor's browser loads when they open the Apple
  // Music tab (lib/apple-music/musicKitClient.ts), allowed in script-src. Our code never
  // fetches it, and the developer-token route signs locally without calling Apple.
  { name: 'browser-only', why: 'Apple MusicKit JS script tag loaded by the visitor\'s browser and listed in the CSP allowlist; never fetched by our code', test: /^js-cdn\.music\.apple\.com$/i },
  // Ad and analytics vendors Google Tag Manager injects into the visitor's page; named in
  // the report-only CSP (lib/security/cspReportOnly.ts) from the measured csp-report log.
  // Same NEVER_FETCHED guarantee as above: our code must never call them.
  { name: 'browser-only', why: 'GTM-injected ad/analytics pixels (TikTok, Reddit, Google Ads, Cloudflare Insights) listed in the report-only CSP; never fetched by our code', test: /^(analytics\.tiktok\.com|analytics-ipv6\.tiktokw\.us|www\.redditstatic\.com|alb\.reddit\.com|pixel-config\.reddit\.com|analytics\.google\.com|www\.google\.com|ad\.doubleclick\.net|stats\.g\.doubleclick\.net|googleads\.g\.doubleclick\.net|static\.cloudflareinsights\.com|cloudflareinsights\.com)$/i },
  { name: 'share-link', why: 'a URL we hand the user, never fetched', test: /^(twitter\.com|x\.com|www\.reddit\.com|www\.facebook\.com|www\.linkedin\.com|wa\.me|api\.whatsapp\.com|discord\.gg|discord\.new|www\.youtube\.com|fancred\.app)$/i },
  { name: 'share-link', why: 'the social newsroom opens these composers / upload pages in the admin\'s browser, never fetched — app/admin/social-newsroom/NewsroomBoard.tsx', test: /^(www\.threads\.net|www\.instagram\.com|www\.tiktok\.com)$/i },
  /*
   * Bare sleeper.com is a DEEP LINK, not a feed — href targets like
   * /leagues/<id>/settings and "Open in Sleeper" buttons. It sat in the
   * data-API ledger below until someone read the call sites; recorded here so
   * it is not re-filed as debt. api.sleeper.com, the stats host, is a genuine
   * feed and is now monitored by the guard.
   */
  { name: 'share-link', why: 'Sleeper deep links handed to the user', test: /^sleeper\.com$/i },
  { name: 'share-link', why: "Apple's subscription-management page, a redirect handed to an App Store subscriber, never fetched", test: /^apps\.apple\.com$/i },
  { name: 'share-link', why: 'the AllFantasy Etsy storefront the shop tab links to, never fetched — lib/merch/drop1.ts ETSY_SHOP_URL', test: /^artbyciege\.etsy\.com$/i },
  { name: 'share-link', why: 'webmail inboxes the import verify step links to ("Open Gmail"), never fetched — lib/core-app/importVerifyGate.ts', test: /^(mail\.google\.com|mail\.yahoo\.com|outlook\.live\.com|www\.icloud\.com)$/i },
  /*
   * FOUR MORE OF THE SAME SHAPE, moved out of DATA_API_UNMONITORED on 2026-08-28 by
   * re-deriving that ledger. Every one is an href or a URL returned for the client to
   * link to — "Open in ESPN", "Open in Yahoo", `providerLeagueUrl`, a "Pay LeagueSafe"
   * button, a sign-in instruction in af-legacy copy. None is ever fetched.
   *
   * ⚠ THE HOSTNAME IS NOT THE EVIDENCE. api.myfantasyleague.com IS a real feed and stays
   * in the ledger; www.myfantasyleague.com is one <a href> in a paragraph of copy. The
   * ledger's own note also flagged fantasy.espn.com as an open ESPN gap beside
   * lm-api-reads.fantasy.espn.com — only the latter is a feed, and that note is now
   * corrected.
   */
  {
    name: 'share-link',
    why: 'platform deep links handed to the user, never fetched',
    test: /^(www\.myfantasyleague\.com|fantasy\.espn\.com|(?:football|baseball|basketball|hockey)\.fantasysports\.yahoo\.com|www\.leaguesafe\.com)$/i,
  },
  { name: 'oauth', why: 'authentication endpoint, not a data feed', test: /^(accounts\.spotify\.com|api\.login\.yahoo\.com|oauth2\.googleapis\.com|oauth\.reddit\.com|connect\.facebook\.net|js\.stripe\.com|appleid\.apple\.com)$/i },
  { name: 'ai-provider', why: 'metered Qwen and FLUX calls', test: /^router\.huggingface\.co$/i },
  { name: 'ai-provider', why: 'covered by the AI spend guard, a different boundary', test: /^(api\.openai\.com|api\.anthropic\.com|api\.x\.ai|api\.deepseek\.com|google\.serper\.dev|generativelanguage\.googleapis\.com|api\.groq\.com|openrouter\.ai)$/i },
  { name: 'platform-infra', why: 'Twilio messaging transport status reads; not a fantasy data feed', test: /^api\.twilio\.com$/i },
  /*
   * Google Cloud Storage, read by lib/google-play/playInstallStats.ts for the Play
   * Console's own installs export (admin dashboard download counts). It IS fetched,
   * from the admin page only, cached in-process for hours; it is our app-store
   * reporting, not a fantasy data feed, so the DB-first rule does not apply.
   */
  { name: 'platform-infra', why: 'Play Console installs export for admin download counts; not a fantasy data feed', test: /^storage\.googleapis\.com$/i },
  /*
   * App Store Connect's Sales Reports API, read only by lib/app-store/appStoreSalesFetch.ts
   * for the admin Apps page's download counts — the iOS twin of the Play export above. Each
   * past day is cached durably in sportsDataCache by lib/app-store/appStoreDownloads.ts.
   */
  { name: 'platform-infra', why: 'App Store sales reports for admin download counts (api.), and the console link beside them; not a fantasy data feed', test: /^(api\.)?appstoreconnect\.apple\.com$/i },
  { name: 'platform-infra', why: 'email, push delivery, analytics, media generation, translation, search and publishing', test: /^(api\.resend\.com|api\.push\.apple\.com|api\.sandbox\.push\.apple\.com|www\.googletagmanager\.com|api\.elevenlabs\.io|api\.heygen\.com|api-free\.deepl\.com|translation\.googleapis\.com|api\.spotify\.com|api\.deezer\.com|itunes\.apple\.com|api\.cloudinary\.com|www\.googleapis\.com)$/i },
  { name: 'platform-infra', why: 'Gooby conversion reporting sends opaque signup and paid checkout events to our referral dashboard', test: /^www\.gogooby\.com$/i },
  /*
   * PostHog's asset CDN. app/api/ph-assets proxies the browser SDK's lazy-loaded
   * extensions and remote config from it for /ingest/static and /ingest/array (an
   * external rewrite forwarded cf-connecting-ip and Cloudflare 403'd it; see that route).
   * Product analytics, not a read Postgres could serve.
   */
  { name: 'platform-infra', why: 'PostHog analytics SDK assets (extensions, remote config) proxied for the browser', test: /^us-assets\.i\.posthog\.com$/i },
  /*
   * PostHog's query API, read by lib/admin-dashboard/AppPlatformStatsService.ts for the
   * admin Apps page (people by iOS app / Android app / web). Our own product analytics,
   * admin-only — not a fantasy data feed, and not something Postgres holds.
   */
  /*
   * OUTBOUND PUBLISHING, moved out of the data-API ledger on 2026-08-28. We WRITE to
   * these; they are not reads that Postgres could have served, which is what the
   * DB-first rule is about. api.twitter.com is /2/tweets from the X publish providers,
   * and graph.facebook.com is the Facebook/Instagram publishers plus Meta CAPI pixel
   * events and the OAuth /me lookup. api.x.com now also serves recent-post reads
   * for the X highlights catalog, so it is monitored by the DB-first guard instead
   * of remaining in this publishing category.
   */
  { name: 'platform-infra', why: 'social publishing, analytics and OAuth — we write to these, not read feeds', test: /^(api\.twitter\.com|graph\.facebook\.com)$/i },
  /*
   * INFRASTRUCTURE CONTROL PLANE, not a data read. console.neon.tech is Neon's own management
   * API: scripts/neon-prune-preview-branches.mjs lists database branches and deletes the ones
   * whose pull request is closed. It asks "which branches exist", never "what is in them", so
   * there is no Postgres answer it could have read instead — the DB-first rule has nothing to
   * say about it, which is exactly why it belongs in a category rather than in
   * DATA_API_HOST_PATTERNS.
   *
   * ⚠ It is also the one host here that can DELETE a database, so if it ever appears in a file
   * outside scripts/, that is a finding regardless of what this ledger says.
   */
  { name: 'platform-infra', why: 'Neon control plane — database branch lifecycle, not a data feed', test: /^console\.neon\.tech$/i },
  /*
   * The same kind of host for Railway: backboard.railway.com is Railway's GraphQL control plane.
   * scripts/cron-build-reaper.mjs lists a service's deployments and cancels the ones a newer
   * commit has superseded. It asks "which builds are running", never reads application data, so
   * there is nothing in Postgres it could have read instead. Like Neon above it can stop
   * production work (a cancelled build), so it belongs in scripts/ and nowhere else.
   */
  { name: 'platform-infra', why: 'Railway control plane — deployment lifecycle, not a data feed', test: /^backboard\.railway\.com$/i },
  // klipy.com and giphy.com are the attribution links under the picker — Klipy's terms ask for one.
  { name: 'gif-picker', why: 'user-facing media search, not a sports data feed', test: /^(giphy\.com|api\.giphy\.com|tenor\.googleapis\.com|klipy\.com|api\.klipy\.(com|ai))$/i },
  // The GIF files themselves, drawn by the reader's browser as an <img src>. First named in tracked source by
  // the chat drawer's preview harness (its sample GIF messages); which hosts a real message may show is the
  // chat's own allow-list (lib/chat-core/clientMessageInput.ts `isAllowedGifUrl`), not this ledger.
  { name: 'cdn-media', why: 'GIF image files loaded by the browser as an img src, not a data read', test: /^media\d*\.giphy\.com$/i },
  { name: 'chat-integration', why: 'Discord OAuth, bot API and deep links — a chat platform, not a data feed', test: /^discord\.com$/i },
  { name: 'namespace', why: 'an XML/JSON-LD namespace, never fetched', test: /^(schema\.org|www\.w3\.org|www\.sitemaps\.org)$/i },
  { name: 'geo-ip', why: 'request-time geolocation, not sports data', test: /^(proxycheck\.io|ipapi\.co|ip-api\.com)$/i },
  { name: 'security-check', why: 'breached-password k-anonymity range lookup (only a 5-char SHA-1 prefix leaves the server); a per-request security check, not a data feed', test: /^api\.pwnedpasswords\.com$/i },
  { name: 'test-fixture', why: 'appears only in fixtures and examples', test: /(^|\.)(example\.(com|org)|example|invalid)$/i },
  /*
   * ⚠ raw.githubusercontent.com WAS IN THIS LIST and did not belong. It is not a
   * fixture host: lib/trade-intel/dynastyProcessSync.ts reads DynastyProcess player
   * values and id mappings from it through a sportsDataCache read-through, and
   * scripts/ingest-coaches-nflverse.ts pulls nflverse games.csv. It has moved to the
   * unmonitored data-API ledger below.
   *
   * Worth noting HOW it hid: the misclassification predates the scripts/ root — the
   * lib/ call site was always in scope. A wrong category is more durable than a
   * missing one, because the host reads as examined.
   */
  /*
   * ⚠ www.googleapis.com WAS IN THIS LIST TOO — the SECOND wrong entry in this one
   * rule, found by re-deriving the claims instead of checking for gaps.
   * lib/autocoach/status-sources/GoogleSearchAdapter.ts does a live fetch to
   * /customsearch/v1 with GOOGLE_SEARCH_API_KEY, and YouTubePublishProvider.ts uses it
   * as the YouTube API base. Neither is a fixture. Moved to platform-infra: it is a
   * search/publishing API, not a sports data feed, so the DB-first rule is not what
   * governs it.
   *
   * That two of this rule's entries were wrong is the argument for the enforcement
   * test below. Prose "why" fields do not fail when they stop being true.
   */
  { name: 'test-fixture', why: 'fixture host', test: /^(placeholder\.invalid|evil\.example|widgets\.enterprise-demo\.example\.com)$/i },
]

/**
 * SPORTS/FANTASY DATA HOSTS THAT THE GUARD DOES NOT WATCH — a ratchet, not an allowlist.
 *
 * Each is a real data feed reached from application code while being invisible to
 * check-db-first-api-boundary.mjs. Adding one to DATA_API_HOST_PATTERNS is the fix, and it
 * will report pre-existing violations when you do — that is the guard working, not a
 * regression you caused.
 *
 * RESOLVED, and left here as the worked example: api.sleeper.com is NOT api.sleeper.app.
 * The guard watched the .app host only, so every read of the .com stats host bypassed it —
 * the same near-collision CLAUDE.md records for api-sports.io versus api.sportsdata.io.
 * This census found it, and it is now in DATA_API_HOST_PATTERNS. Bare sleeper.com turned out
 * to be a deep link rather than a feed and was moved to CATEGORIES; that correction only
 * happened because someone read the call sites instead of trusting the hostname.
 *
 * ⚠ STILL OPEN, same shape: lm-api-reads.fantasy.espn.com is neither api.espn.com nor
 * site.api.espn.com, the two ESPN hosts that ARE monitored. This note used to name
 * fantasy.espn.com alongside it; that was wrong — see below.
 *
 * RE-DERIVED 2026-08-28, and EIGHT OF NINETEEN ENTRIES DID NOT BELONG. Two tests already
 * asserted that each entry was still referenced and still unmonitored; neither asserted
 * the thing the ledger actually claims, that the host is a DATA FEED. Reading the call
 * sites found the sleeper.com shape over and over:
 *
 *   fantasy.espn.com, football.fantasysports.yahoo.com, www.myfantasyleague.com,
 *   www.leaguesafe.com   -> share-link. hrefs and providerLeagueUrl values. Never fetched.
 *   openweathermap.org, www.mlbstatic.com
 *                        -> cdn-media. Weather ICONS and team logo SVGs.
 *   api.twitter.com, graph.facebook.com
 *                        -> platform-infra. We PUBLISH to these.
 *
 * ⚠ THE HOSTNAME IS NOT THE EVIDENCE, and two pairs here prove it:
 * api.myfantasyleague.com is a feed while www.myfantasyleague.com is one <a href>, and
 * api.openweathermap.org is a monitored feed while openweathermap.org serves icons.
 *
 * www.mlbstatic.com is the sharpest lesson: the cdn-media rule ALREADY matched it, and
 * this ledger only won because classify() checks the ledger first. Order, not evidence.
 * The test below now forbids that overlap outright.
 *
 * SEVEN MORE RESOLVED the same day, in the intended direction: raw.githubusercontent.com,
 * coaching-tree.app, lm-api-reads.fantasy.espn.com, api.clearsportsapi.com,
 * bleacherreport.com, www.theaudiodb.com and fantasyfootballcalculator.com are now in
 * DATA_API_HOST_PATTERNS. Each was measured before adding rather than assumed; the guard
 * went 89 -> 106 reported, which is the guard working. That leaves this list at FOUR.
 *
 * The list may shrink freely. It must not grow.
 */
const DATA_API_UNMONITORED = [
  /*
   * EMPTY, from nineteen entries on 2026-08-28. Every host that was ever here is now
   * either monitored by the guard or correctly classified as something other than a data
   * read. Keep the list and the bound: an empty ledger is the assertion that no NEW
   * unmonitored data feed has appeared, which is the only thing it was ever really for.
   * That is the same reason UNGUARDED_RATCHET in the AI spend test is kept at zero.
   *
   * ⚠ THE LAST ENTRY WAS RESOLVED BY A CORRECTION, WHICH IS WORTH KNOWING. www.fantrax.com
   * was recorded here as UNEXPRESSIBLE: its FXEA feed and its user-facing deep links share
   * one hostname. That measurement was taken before the guard learned to skip comments,
   * and two of the three deep-link hits were docblocks. The real conflict was a single
   * test literal, which is accepted and documented at the fantrax pattern in the guard.
   *
   * The lesson is not about Fantrax. A "cannot be done" note recorded against tooling is
   * only true of the tooling AS IT WAS — re-measure before trusting one, especially if the
   * tooling has changed since. A helper module was very nearly built on the strength of
   * that stale note; nothing in the codebase would have imported it.
   */
]

function walk(dir: string, out: string[] = []): string[] {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (!SKIP_DIR.has(e.name)) walk(p, out)
    } else if (/\.(ts|tsx|mjs|js)$/.test(e.name) && !/\.d\.ts$/.test(e.name)) {
      out.push(p)
    }
  }
  return out
}

type Host = { host: string; files: Set<string>; codeRefs: number; fetchedAt: Set<string> }

/**
 * A URL sitting inside (or just below) a call expression is being FETCHED, as opposed
 * to rendered into an `<img src>`, returned as an href, or used as an XML namespace.
 * Looked for across a small window because the URL is usually the argument on the line
 * after `await fetch(`.
 */
const FETCH_CONTEXT = /\bfetch\s*\(|axios\.|\bgot\s*\(|new Request\s*\(|\.post\s*\(|\.get\s*\(/

// Every assertion reads the same checkout. Scan once per suite so the five
// consumers share a consistent snapshot, including on slow Windows volumes.
let hostSnapshot: ReadonlyMap<string, Host> | undefined
function findHosts(): ReadonlyMap<string, Host> {
  if (hostSnapshot) return hostSnapshot
  const hosts = new Map<string, Host>()
  for (const root of ROOTS) {
    for (const abs of walk(path.join(repo, root))) {
      const rel = path.relative(repo, abs).split(path.sep).join('/')
      const lines = fs.readFileSync(abs, 'utf8').split('\n')
      lines.forEach((line, i) => {
        const t = line.trim()
        // A URL inside a comment is documentation, not a call.
        if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return
        for (const m of line.matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)) {
          const host = m[1].toLowerCase().replace(/[.,)'"`;]+$/, '')
          const existing =
            hosts.get(host) ?? { host, files: new Set<string>(), codeRefs: 0, fetchedAt: new Set<string>() }
          existing.files.add(rel)
          existing.codeRefs += 1
          if (FETCH_CONTEXT.test(lines.slice(Math.max(0, i - 3), i + 1).join('\n'))) {
            existing.fetchedAt.add(`${rel}:${i + 1}`)
          }
          hosts.set(host, existing)
        }
      })
    }
  }
  hostSnapshot = hosts
  return hosts
}

function classify(host: string, monitored: RegExp[]): string | null {
  if (monitored.some((r) => r.test(host))) return 'monitored'
  if (DATA_API_UNMONITORED.includes(host)) return 'data-api-unmonitored'
  const cat = CATEGORIES.find((c) => c.test.test(host))
  return cat ? cat.name : null
}

describe('DB-first boundary — outbound host census', () => {
  it('finds hosts at all (a scan that finds nothing always passes)', () => {
    // Guards the guard: a broken walk would make every assertion below vacuous.
    const hosts = findHosts()
    expect(hosts.size).toBeGreaterThan(50)
    expect(hosts.has('api.sleeper.app')).toBe(true)

    /*
     * TWO separate failures to catch, and one assertion does not cover both.
     *
     * 1. A root that is listed but yields nothing — tree renamed, walk broken.
     *    The per-root check below catches that. It is asserted on call-site
     *    PATHS rather than on a named host, so migrating any single host away
     *    does not falsely trip it.
     */
    const scanned = new Set<string>()
    for (const h of hosts.values()) for (const f of h.files) scanned.add(f.split('/')[0])
    for (const root of ROOTS) {
      expect(scanned, `no host found under ${root}/ — is that root still being scanned?`).toContain(
        root.split('/')[0],
      )
    }

    /*
     * 2. A root DELETED from ROOTS. The loop above shrinks along with the list,
     *    so it would stay green — the deletion has to be pinned against a literal.
     *    `server` is spelled out because it is the one that was missing, and the
     *    one whose absence has already cost coverage twice.
     */
    expect(
      ROOTS,
      'a source tree was dropped from the census — see the note on ROOTS before changing this',
    ).toEqual(['lib', 'app', 'server', 'scripts'])
  })

  it('reads the monitored list out of the guard, not a copy', () => {
    // If this drops to zero the guard was renamed or restructured, and every
    // "monitored" classification below would silently become "unclassified".
    expect(monitoredPatterns().length).toBeGreaterThan(5)
  })

  it('monitors the draft market API separately from its public attribution link', () => {
    expect(classify('api.statsguyfantasy.com', monitoredPatterns())).toBe('monitored')
    expect(classify('statsguyfantasy.com', monitoredPatterns())).toBe('share-link')
  })

  it('monitors X catalog reads separately from browser-only embed hosts', () => {
    const monitored = monitoredPatterns()
    expect(classify('api.x.com', monitored)).toBe('monitored')
    expect(classify('platform.twitter.com', monitored)).toBe('browser-only')
    expect(classify('syndication.twitter.com', monitored)).toBe('browser-only')
  })

  it('classifies only the reviewed Pirate staging origin as first-party', () => {
    const monitored = monitoredPatterns()
    expect(classify('pirate-web-staging.up.railway.app', monitored)).toBe('first-party')
    expect(classify('bracket-qa-gateway-staging.up.railway.app', monitored)).toBe('first-party')
    expect(classify('another-service.up.railway.app', monitored)).toBeNull()
  })

  it('every outbound host is classified', () => {
    const monitored = monitoredPatterns()
    const unclassified = [...findHosts().values()]
      .filter((h) => classify(h.host, monitored) === null)
      .map((h) => `${h.host}  (${[...h.files][0]}${h.files.size > 1 ? ` +${h.files.size - 1}` : ''})`)
      .sort()

    expect(
      unclassified,
      'A new outbound host appeared. Classify it: add a CATEGORIES rule if it is not a data ' +
        'read (CDN, share link, OAuth, namespace), or add it to DATA_API_UNMONITORED if it is a ' +
        'data feed. If it belongs behind the DB-first rule, add it to DATA_API_HOST_PATTERNS in ' +
        'scripts/check-db-first-api-boundary.mjs instead — that is the fix, this is the ledger.',
    ).toEqual([])
  })

  it('categories that claim a host is NEVER FETCHED are telling the truth', () => {
    /*
     * THE POINT OF THIS TEST. Three of these categories rest on a claim that code can
     * falsify — "never fetched", "only in fixtures" — and a prose `why:` field does not
     * fail when it stops being true. Two entries in the test-fixture rule alone turned
     * out to be wrong, each found only because a human happened to re-read the call
     * sites: raw.githubusercontent.com (DynastyProcess values, read from lib/ through a
     * sportsDataCache) and www.googleapis.com (a live Google Custom Search fetch).
     *
     * Both had been "examined". That is the failure mode a gap check cannot catch: a
     * host in the WRONG category reads as settled, so nobody looks again. This asserts
     * the claim instead of restating it.
     */
    const NEVER_FETCHED = new Set(['share-link', 'namespace', 'test-fixture', 'browser-only', 'request-origin'])
    const monitored = monitoredPatterns()
    const violations: string[] = []

    for (const h of findHosts().values()) {
      const cat = classify(h.host, monitored)
      if (!cat || !NEVER_FETCHED.has(cat)) continue
      if (h.fetchedAt.size) violations.push(`${h.host} [${cat}] fetched at ${[...h.fetchedAt].join(', ')}`)
    }

    expect(
      violations,
      'A host classified as never-fetched is being fetched. Its category is wrong — move it ' +
        'to the category that matches what the code does, or to DATA_API_UNMONITORED if it is ' +
        'a data feed. Do NOT relax this test: the claim is the whole reason the category exempts ' +
        'the host from the DB-first rule.',
    ).toEqual([])
  })

  it('the ai-provider claim is true — every file reaching one is spend-guarded', () => {
    /*
     * The last category still resting on prose, and it was FALSE for months.
     * ai-provider exempts a host from the DB-first rule by saying the AI spend guard
     * covers it instead — a claim about a DIFFERENT file's contents, which is exactly
     * the kind that rots unnoticed. lib/serper.ts sat classified as spend-guarded while
     * being unguarded on two request paths.
     *
     * It survived a hand-written audit too: that check looked for a URL literal within
     * three lines of a fetch, and serper's host is a const used as `${SERPER_BASE}`.
     * Whole-file matching, as below, is what the census itself does and what catches it.
     */
    const aiProvider = CATEGORIES.filter((c) => c.name === 'ai-provider')
    expect(aiProvider.length, 'the ai-provider category disappeared').toBeGreaterThan(0)

    const exceptions = spendGuardExceptions()
    expect(
      exceptions.length,
      'PERMANENT_EXCEPTIONS parsed suspiciously low — see the note on spendGuardExceptions; ' +
        'an apostrophe in a comment silently truncates this list',
    ).toBeGreaterThanOrEqual(3)

    const WIRED = /assertAiSpendAllowed\(|isAiSpendEnabled\(/
    const REACHES =
      /\bfetch\s*\(|\.chat\.completions\.create\s*\(|\.messages\.create\s*\(|\bnew\s+(OpenAI|Anthropic)\s*\(/

    const byFile = new Map<string, Set<string>>()
    for (const h of findHosts().values()) {
      if (!aiProvider.some((c) => c.test.test(h.host))) continue
      for (const f of h.files) {
        if (!byFile.has(f)) byFile.set(f, new Set())
        byFile.get(f)!.add(h.host)
      }
    }
    // Anti-vacuity: this codebase has many AI callers. A near-empty set means the
    // scan or the category broke, not that the exposure vanished.
    expect(byFile.size, 'almost no ai-provider files found — the scan is broken').toBeGreaterThan(10)

    const unguarded: string[] = []
    for (const [file, hosts] of byFile) {
      const src = fs.readFileSync(path.join(repo, file), 'utf8')
      // Naming a host is not reaching it — config and route maps list hosts too.
      if (!REACHES.test(src)) continue
      if (WIRED.test(src) || exceptions.includes(file)) continue
      unguarded.push(`${file} [${[...hosts].sort().join(', ')}]`)
    }

    expect(
      unguarded.sort(),
      'A file reaches an AI provider without the spend guard, so the ai-provider category ' +
        'is lying: it exempts these hosts from the DB-first rule on the grounds that a ' +
        'different boundary covers them. Wire it to lib/ai/aiSpendGuard, or add it to ' +
        'PERMANENT_EXCEPTIONS there with the reason.',
    ).toEqual([])
  })

  it('the unmonitored data-API list has not grown', () => {
    /*
     * Shrinks freely — moving a host into DATA_API_HOST_PATTERNS is the intended
     * direction and should lower this number in the same commit.
     *
     * 16 → 19 on 2026-08-28. THE ONLY LEGITIMATE REASON TO RAISE THIS IS WIDER
     * COVERAGE, and it applied here: adding the scripts/ root brought github.com and
     * coaching-tree.app into view, and raw.githubusercontent.com moved out of a
     * test-fixture category it never belonged in. No new unguarded code shipped —
     * the repo did not get worse, the census got bigger.
     *
     * If you are raising this number for any other reason, you are recording new
     * debt as though it were new visibility. Say so in the commit, or do not raise it.
     *
     * 19 -> 11 -> 4 -> 2 -> 1 -> 0 on the same day. First by RE-DERIVING (eight entries
     * were never data feeds), then by moving seven hosts into DATA_API_HOST_PATTERNS where
     * the guard can actually block them, then two more once the guard stopped reporting
     * URLs in comments, then MFL once its health probes took the marker their neighbours
     * already had, then Fantrax once the "unexpressible" note was re-measured and found
     * stale. The bound comes down with each: a ratchet left loose after a cleanup has
     * stopped ratcheting.
     *
     * At zero this asserts that no NEW unmonitored data feed has shipped. Adding an entry
     * is still the right move when one appears and cannot be monitored yet — raise this
     * bound deliberately and say which it is, debt or coverage.
     */
    expect(DATA_API_UNMONITORED.length).toBeLessThanOrEqual(0)
  })

  it('no unmonitored entry is ALSO matched by a category', () => {
    /*
     * An overlap means classify() is deciding by ORDER rather than by evidence, and
     * whichever list happens to come first silently supplies the reason. That is not
     * hypothetical: www.mlbstatic.com sat in the data-API ledger for its whole life
     * while the cdn-media rule already matched it, because the ledger is checked first.
     * It reads as a deliberate filing and is actually a coin toss.
     */
    const overlapping = DATA_API_UNMONITORED.filter((h) => CATEGORIES.some((c) => c.test.test(h))).map(
      (h) => `${h} -> also ${CATEGORIES.find((c) => c.test.test(h))!.name}`,
    )
    expect(
      overlapping,
      'A host is in DATA_API_UNMONITORED and also matches a CATEGORIES rule. Decide which ' +
        'it is by reading the call sites, and remove it from the other one.',
    ).toEqual([])
  })

  it('every unmonitored entry is still referenced, and still unmonitored', () => {
    // A stale entry hides real coverage: it either names a host nobody calls any
    // more, or one that has since been added to the guard.
    const hosts = findHosts()
    const monitored = monitoredPatterns()
    const gone = DATA_API_UNMONITORED.filter((h) => !hosts.has(h))
    const nowMonitored = DATA_API_UNMONITORED.filter((h) => monitored.some((r) => r.test(h)))
    expect(gone, 'listed as unmonitored but no longer referenced — remove it').toEqual([])
    expect(nowMonitored, 'now monitored by the guard — remove it from DATA_API_UNMONITORED').toEqual([])
  })
})
