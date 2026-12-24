/** @type {import('next').NextConfig} */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { withSentryConfig } = require('@sentry/nextjs')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const withBundleAnalyzer = require('@next/bundle-analyzer')({
  enabled: process.env.ANALYZE === 'true',
  openAnalyzer: false, // write HTML files without auto-opening a browser
})

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { HEAD_TAG_BOTS } = require('./lib/seo/headTagBots');

const isProd = process.env.NODE_ENV === 'production';
const isRailwayRuntime = !!(
  process.env.RAILWAY_PROJECT_ID ||
  process.env.RAILWAY_ENVIRONMENT ||
  process.env.RAILWAY_SERVICE_ID ||
  process.env.RAILWAY_DEPLOYMENT_ID ||
  process.env.RAILWAY_GIT_COMMIT_SHA
);

// The dev sign-in bypass is refused unless DATABASE_URL is known to be safe: `.env.local` points at
// production, and a bypass session there writes to it. Required only off production, so a build or
// `next start` never loads it. See scripts/dev-auth-bypass-guard.cjs.
if (!isProd) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  require('./scripts/dev-auth-bypass-guard.cjs').applyDevAuthBypassGuard(process.env);
}

// Optional ESPN guide images are supplied at build time. Never probe missing files in browsers.
const fs = require('node:fs')
const guideDir = require('node:path').join(__dirname, 'public/import-guides/espn')
const guideImages = fs.existsSync(guideDir)
  ? fs.readdirSync(guideDir, { withFileTypes: true })
      .filter(file => file.isFile() && /^\d+-[a-z0-9-]+\.png$/.test(file.name))
      .map(file => '/import-guides/espn/' + file.name)
  : []

const nextConfig = {
  env: { NEXT_PUBLIC_ESPN_GUIDE_IMAGES: guideImages.join(',') },
  // Keep opt-in Turbopack tests scoped to this checkout, even below another npm project.
  ...(process.env.AF_E2E_TURBO === '1' && !isProd ? { turbopack: { root: __dirname } } : {}),
  reactStrictMode: true,
  // The development launcher covers phone navigation during real-hit-testing E2E runs.
  // Keep runtime/build error overlays enabled; only omit the development toolbar.
  // No gzip either: the e2e browser is on localhost, and gzipping ~36MB of dev JavaScript on every
  // draft-room load was 13% of the server's CPU in a profile taken mid-run (2026-10-29), on the
  // same single process that answers every test's readiness probe.
  ...(process.env.AF_PLAYWRIGHT_SERVER === '1' ? { devIndicators: false, compress: false } : {}),
  // No `X-Powered-By: Next.js` banner: it tells a scanner which advisories to try.
  poweredByHeader: false,
  // Search crawlers get the title, description and canonical in <head> (lib/seo/headTagBots).
  htmlLimitedBots: HEAD_TAG_BOTS,
  distDir: process.env.AF_NEXT_DIST_DIR || (isProd ? '.next' : '.next-dev-local'),

  // ONE BUILD ID ACROSS DEPLOYS, so an open tab keeps updating instead of reloading.
  //
  // Next compares the build id in every RSC response with the one the tab booted with and, on a
  // mismatch, turns the navigation or `router.refresh()` into a full page load. With a random id
  // per build and dozens of deploys a day, that was a full reload for every open tab after every
  // deploy — or, once lib/core-app/deployGuard stopped the reload, a tab whose data froze until
  // the user left it. A constant id removes the mismatch: refreshes and in-app navigation stay
  // soft across a deploy, and whatever is playing or half-typed survives it.
  //
  // What that trades away: a tab can now run OLD JavaScript against a NEW server for a while.
  // New screens load their new chunks from the RSC payload, so that mostly just works; where it
  // does not, CoreScreenErrorBoundary reloads once, and NewVersionReload still moves a tab onto
  // the new build as soon as it is in the background.
  //
  // deployGuard does not take this on trust — /api/af-debug/sha reports the built BUILD_ID and
  // the guard only refreshes across a deploy when it really is unchanged.
  //
  // To go back to a random id per build without a code change, set AF_RANDOM_BUILD_ID=1
  // (returning null tells Next to generate one). Bump the suffix to force every open tab onto a
  // new build after a change old tabs must not run against.
  generateBuildId: async () => (process.env.AF_RANDOM_BUILD_ID === '1' ? null : 'af-stable-1'),

  // Skip in-build type-check and lint passes — they OOM in Vercel's build container
  // on this codebase size. TypeScript errors are caught in local pre-deploy checks.
  typescript: {
    ignoreBuildErrors: true,
  },
  eslint: {
    ignoreDuringBuilds: true,
  },

  webpack: (config, { isServer, dev }) => {
    if (!dev && process.env.AF_LOCAL_LOW_MEMORY === '1') config.parallelism = 8;
    // Absolute module paths must resolve as absolute paths.
    //
    // webpack 5 defaults `resolve.roots` to [context] and enhanced-resolve's
    // RootsPlugin runs BEFORE the plain absolute-path join, so any request that
    // starts with "/" is first tried as <context>/<request-minus-leading-slash>.
    // Next's app loader emits every layout/page/error/not-found file as an
    // absolute path. On Railway the repo is mounted at /app, so the root layout
    // is requested as "/app/app/layout.tsx", which the RootsPlugin rewrites to
    // "/app/app/app/layout.tsx" -- and that file exists: it is the nested
    // app/app/layout.tsx route layout. The build then compiled THAT as the root
    // layout: no <html>/<body> in the document, app/globals.css never entered
    // the module graph, and every route rendered unstyled and failed to hydrate.
    // Vercel (/vercel/path0) and Windows (C:/...) never hit it because their
    // roots do not collide with a directory inside the repo. Measured 2026-09-02
    // with the resolver in isolation and against the served Railway HTML.
    //
    // An empty roots list is what Next already uses for its own node resolver;
    // nothing in this repo imports server-relative "/..." specifiers, and Next's
    // css-loader does not resolve root-relative url()s, so this is inert
    // everywhere except where it was silently wrong.
    config.resolve = { ...config.resolve, roots: [] };

    // The e2e dev server runs with NO webpack cache. Nothing reads one back: each run starts from a
    // clean dist dir.
    //
    // Not the filesystem cache: it reached 1.4GB for the server compiler in one Draft Room
    // Regression run, and writing it out took next-server from 7.9GB to 13.5GB in 50s with nothing
    // compiling, so the kernel killed it mid-run (measured 2026-10-29).
    //
    // 🛑 NOT `{ type: 'memory' }` EITHER, which is what replaced it. Next's own dev default is the
    // filesystem cache with maxMemoryGenerations: 0, so it keeps nothing in the heap. A memory cache
    // never evicts, and it lives in the same V8 heap `next dev` measures before it restarts itself
    // at 80% of heap_size_limit ("Server is approaching the used memory threshold, restarting...").
    // Measured 2026-12-12 with a heap probe in next's server process, same suite, 8GB heap:
    //
    //   cache                           restarts   peak heap after a full GC   click-audit run
    //   { type: 'memory' }                 2          5,687 MB                   7.2m
    //   { type: 'memory', maxGenerations: 1 }   2     5,840 MB                   9.3m
    //   false                              0          4,144 MB                   4.0m
    //
    // The live heap under the memory cache climbed 1.3 -> 2.8 -> 4.0 -> 4.9GB before the first test
    // ran. Every restart drops the routes global setup warmed and refuses connections for seconds,
    // which is what the lane's "random" failures were. Warm-up was no slower without the cache
    // (105s against 114s).
    if (dev && process.env.AF_PLAYWRIGHT_SERVER === '1') {
      config.cache = false;
    }

    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        'fs/promises': false,
        path: false,
      };
    }

    if (process.platform === 'win32') {
      // Windows + webpack filesystem cache can intermittently corrupt .next vendor chunks.
      // On exFAT volumes, Node can also report EISDIR for readlink() on normal files
      // during webpack dependency snapshotting, which blocks production builds.
      config.cache = false;
    }

    // On Railway (Linux production), disable the webpack filesystem cache entirely.
    // Railway's Nixpacks builder mounts a persistent Docker cache volume at
    // .next/cache between builds (id keyed to service ID, not commit SHA).
    // When layout.tsx / globals.css don't change between commits, webpack
    // reuses stale cache entries that omit CSS from app-build-manifest.json,
    // causing the deployed site to have no <link rel="stylesheet"> tags.
    // We also detect Railway via RAILWAY_ENVIRONMENT (more reliably injected
    // at build time than RAILWAY_PROJECT_ID) and fall back to process.platform
    // so Linux CI/CD environments are always protected even without Railway vars.
    const isRailwayBuild = !!(
      process.env.RAILWAY_PROJECT_ID ||
      process.env.RAILWAY_ENVIRONMENT ||
      process.env.RAILWAY_SERVICE_ID ||
      process.env.RAILWAY_DEPLOYMENT_ID ||
      process.env.RAILWAY_GIT_COMMIT_SHA
    );
    //
    // ⚠ RE-ENABLED ON RAILWAY ONLY, AND ONLY THROUGH scripts/next-build.cjs (2026-10-01).
    // That wrapper is the sole setter of AF_WEBPACK_CACHE_DIR. It hands each build a
    // PRIVATE copy of the cache, runs scripts/lib/layout-css-gate.cjs on the output,
    // publishes the cache back only from a build that passed, and on any failure
    // rebuilds with the cache off — this branch, exactly as before. So a stale cache
    // that drops the layout's CSS is caught before it ships and never re-published.
    //   - cacheDirectory: Next puts it under <distDir>/cache, but Railpack mounts
    //     /app/.next/cache whatever distDir is, and production's distDir is
    //     .next-coldtest-0826 — the cache never reached the mount.
    //   - snapshot hashes: judge "unchanged" by content, never by mtime, which an
    //     unpacked build archive does not preserve meaningfully.
    // Everywhere else (CI on Linux, a Railway build not run through the wrapper)
    // AF_WEBPACK_CACHE_DIR is unset and the cache stays off.
    const webpackCacheDir = process.env.AF_WEBPACK_CACHE_DIR;
    if (
      !dev &&
      isRailwayBuild &&
      webpackCacheDir &&
      config.cache &&
      typeof config.cache === 'object' &&
      config.cache.type === 'filesystem'
    ) {
      config.cache.cacheDirectory = webpackCacheDir;
      config.snapshot = {
        ...config.snapshot,
        module: { hash: true },
        resolve: { hash: true },
        buildDependencies: { hash: true },
        resolveBuildDependencies: { hash: true },
      };
    } else if (!dev && (isRailwayBuild || process.platform === 'linux')) {
      config.cache = false;
    }

    // Temporary, opt-in via AF_CSS_DEBUG=1. The root layout's stylesheet does not
    // reach the page and no emitted asset anywhere in the build contains Tailwind's
    // output, so this asks webpack directly whether it has the module at all.
    if (process.env.AF_CSS_DEBUG === '1') {
      config.plugins = config.plugins || [];
      config.plugins.push({
        apply(compiler) {
          compiler.hooks.done.tap('AfCssDebug', (stats) => {
            try {
              const compilation = stats.compilation;
              const matches = [];
              for (const mod of compilation.modules) {
                const resource =
                  mod.resource || (typeof mod.identifier === 'function' ? mod.identifier() : '');
                const text = String(resource || '');
                if (text.includes('globals.css')) matches.push(text.slice(-140));
              }
              // Compilation-level failures nothing has inspected yet. A css-loader or
              // postcss error on a 776KB file would explain a module that never
              // appears in the graph.
              const errs = (compilation.errors || []).map((e) => String(e && (e.message || e)).slice(0, 300));
              const warns = (compilation.warnings || []).map((w) => String(w && (w.message || w)).slice(0, 200));
              console.log(
                '[af-css-debug] name=%s isServer=%s errors=%d warnings=%d',
                compilation.name || '(unnamed)',
                isServer,
                errs.length,
                warns.length,
              );
              for (const e of errs.slice(0, 4)) console.log('[af-css-debug]   ERROR: %s', e);
              for (const w of warns.slice(0, 4)) console.log('[af-css-debug]   WARN: %s', w);

              // Broad sweep: anything mentioning globals, and how the root layout is
              // actually identified (next-app-loader / private-next-app-dir forms).
              const anyGlobals = [];
              const rootLayoutish = [];
              for (const mod of compilation.modules) {
                const raw =
                  mod.resource || (typeof mod.identifier === 'function' ? mod.identifier() : '');
                const text = String(raw || '');
                if (text.includes('globals')) anyGlobals.push(text.slice(-160));
                if (text.includes('private-next-app-dir') || text.includes('next-app-loader')) {
                  rootLayoutish.push(text.slice(-160));
                }
              }
              console.log(
                '[af-css-debug] isServer=%s anyModuleMentioningGlobals=%d %s',
                isServer,
                anyGlobals.length,
                JSON.stringify(anyGlobals.slice(0, 6)),
              );
              console.log(
                '[af-css-debug] isServer=%s appLoaderModules=%d %s',
                isServer,
                rootLayoutish.length,
                JSON.stringify(rootLayoutish.slice(0, 3)),
              );

              // Every module whose file is named layout.tsx, so the root layout can be
              // told apart from the nested /app one by full path.
              const layoutFiles = [];
              let rootEntry = null;
              for (const mod of compilation.modules) {
                const res = String(mod.resource || '');
                if (res.endsWith('layout.tsx')) layoutFiles.push(res);
                const id = typeof mod.identifier === 'function' ? String(mod.identifier()) : '';
                if (!rootEntry && id.includes('name=app%2Flayout&') && id.includes('page=%2Flayout')) {
                  rootEntry = mod;
                }
              }
              console.log(
                '[af-css-debug] isServer=%s layoutTsxModules=%d %s',
                isServer,
                layoutFiles.length,
                JSON.stringify(layoutFiles.slice(0, 8)),
              );

              if (rootEntry) {
                const id = String(rootEntry.identifier());
                console.log('[af-css-debug] ROOT ENTRY id(first 300)=%s', id.slice(0, 300));
                let src = '';
                try {
                  const os = rootEntry.originalSource && rootEntry.originalSource();
                  src = os ? String(os.source()).slice(0, 700) : '(no originalSource)';
                } catch (e) {
                  src = '(source threw: ' + (e && e.message) + ')';
                }
                console.log('[af-css-debug] ROOT ENTRY source(first 700)=%s', JSON.stringify(src));
              } else {
                console.log('[af-css-debug] ROOT ENTRY not found in this compilation');
              }

              const cssModules = [];
              const layoutModules = [];
              for (const mod of compilation.modules) {
                const resource =
                  mod.resource || (typeof mod.identifier === 'function' ? mod.identifier() : '');
                const text = String(resource || '');
                if (/\.css(\?|$)/.test(text)) cssModules.push(text.split('/').slice(-2).join('/'));
                if (text.includes('app/layout.')) layoutModules.push(text.slice(-100));
              }
              console.log(
                '[af-css-debug] isServer=%s cssModulesInGraph=%d %s',
                isServer,
                cssModules.length,
                JSON.stringify(cssModules.slice(0, 40)),
              );
              console.log(
                '[af-css-debug] isServer=%s ROOT LAYOUT modules=%d %s',
                isServer,
                layoutModules.length,
                JSON.stringify(layoutModules.slice(0, 6)),
              );
              const cssAssets = Object.keys(compilation.assets).filter((a) => a.endsWith('.css'));
              console.log(
                '[af-css-debug] isServer=%s modulesMatchingGlobalsCss=%d %s',
                isServer,
                matches.length,
                JSON.stringify(matches.slice(0, 6)),
              );
              console.log(
                '[af-css-debug] isServer=%s cssAssets=%d %s',
                isServer,
                cssAssets.length,
                JSON.stringify(cssAssets.slice(0, 12)),
              );
            } catch (err) {
              console.log('[af-css-debug] failed (non-fatal):', err && err.message);
            }
          });
        },
      });
    }

    config.ignoreWarnings = [
      ...(config.ignoreWarnings || []),
      {
        module: /bullmq[\\/]dist[\\/]esm[\\/]classes[\\/]child-processor\.js$/,
        message: /Critical dependency: the request of a dependency is an expression/,
      },
    ];

    return config;
  },

  // API routes read files under ./data at runtime; keep them in the traced output.
  outputFileTracingIncludes: {
    "/api/**": ["./data/**", "./public/fonts/landing/*.woff"],
    "/blog/**": ["./public/fonts/landing/*.woff"],
    "/l/**": ["./public/fonts/landing/*.woff"],
    // The tribe emblem composer reads mascot sources and the banner font at runtime.
    "/api/survivor/tribe-emblem/**": [
      "./lib/survivor/tribe-art/mascots/*.svg",
      "./node_modules/@fontsource/archivo/files/archivo-latin-800-normal.woff",
    ],
  },

  experimental: {
    ...(isProd && process.env.AF_LOCAL_LOW_MEMORY === '1'
      ? { cpus: 1, webpackMemoryOptimizations: true }
      : {}),
    ...(!isProd && process.env.AF_E2E_TURBO === '1'
      ? { turbopackMemoryLimit: 2 * 1024 ** 3, serverSourceMaps: false }
      : {}),
    // Next 14.2 compiles the client and server passes in parallel build workers.
    // On Railway (Linux) that build loses the root layout: app-build-manifest.json
    // lists zero CSS for /layout, app/globals.css never enters the module graph,
    // and the served document has no <!DOCTYPE html>, <html>, <head> or <body> —
    // the layout is absent from the RSC tree entirely, so every page renders
    // unstyled and then fails to hydrate.
    //
    // The same commit built locally is correct: /layout carries its two
    // stylesheets, the 775KB Tailwind chunk is emitted, and the document has its
    // shell. The difference is the build, not the code. This repo already carries
    // scripts/patch-manifest-race.cjs for a concurrent manifest write race in the
    // pages manifest; this is the same failure one manifest over.
    //
    // Serialising the compilations costs build time and nothing else.
    webpackBuildWorker: false,
    // 🛑 OFF ON PURPOSE: it held ~3.5 GB of the web server's 8 GB at idle. Next 15 defaults this to
    // true, which makes `next start` load EVERY route's server code and client-reference manifest
    // at boot — 2,416 entries here, ~910 MB of server JS plus 541 MB of manifests on disk. Measured
    // 2026-12-04 on a local build by calling Next's own loadComponents for every app path, no
    // traffic: heap 7 MB → 3,488 MB. Production's `[mem]` line read ~3,570 MB five minutes after
    // every restart, quiet hours included, which left ~4 GB of headroom and one heavy request
    // (the /admin identity audit) was enough to SIGKILL the container. Off, a route's code loads
    // on its first request instead, so only routes people actually use cost memory; the price is
    // a slower first hit per route after a deploy.
    preloadEntriesOnStart: false,
    // (Next 15) `instrumentationHook` is gone — instrumentation is always on, and the
    // dev-only gate moved into instrumentation.ts. `outputFileTracingIncludes` moved to
    // the top level of this config.
    // Rewrites barrel imports (`import { Icon } from 'lucide-react'`) into direct
    // path imports so a route ships only the icons/helpers it actually uses
    // instead of the whole package. Only list packages this repo imports from —
    // verified via `grep -rl "from '<pkg>'" app components lib` before adding.
    optimizePackageImports: [
      'lucide-react',
      'date-fns',
      'recharts',
      'framer-motion',
    ],
    // ⚠ A TAB YOU OPENED IN THE LAST 30s COMES BACK INSTANTLY (2026-11-14). Next 15 defaults
    // `dynamic` to 0, so every click back to a /core tab you just left re-ran its whole server
    // render (seconds of reads) — the "lag between tabs" a Sleeper user does not feel, because
    // Sleeper shows what it already has. With 30 the client keeps the last render of each tab for
    // 30s and shows it at once on a revisit.
    //
    // What keeps it from showing stale data: any `router.refresh()` empties this cache, and every
    // /core save path, plus the shell's own 20s game-day / 2-min idle refresh, already calls it. So
    // the worst case is a tab revisited within 30s of a change made OUTSIDE the app, and it is
    // exactly as old as it was when you left it. Kept short on purpose; raise it only with that
    // trade in view.
    staleTimes: {
      dynamic: 30,
    },
  },

  images: {
    // Optimized images are cached for 30 days (work order 2026-12-12 §3.7). The default is 60 s, so
    // every crest and logo was re-encoded by sharp on the web container about once a minute.
    // Sleeper and ESPN headshots already skip the optimizer (`unoptimized` or a plain <img>).
    minimumCacheTTL: 2592000,
    remotePatterns: [
      { protocol: "https", hostname: "sleepercdn.com" },
      { protocol: "https", hostname: "cdn.sleeper.app" },
      { protocol: "https", hostname: "a.espncdn.com" },
      { protocol: "https", hostname: "static.www.nfl.com" },
      { protocol: "https", hostname: "cdn.nba.com" },
      { protocol: "https", hostname: "img.mlbstatic.com" },
      { protocol: "https", hostname: "ak-static.cms.nba.com" },
      // World Cup chat + media
      //
      // ⚠ Hosts where ANYONE can upload a file are pinned to the paths we
      // actually serve. `/_next/image` decodes whatever these patterns admit
      // with sharp, and "any Cloudinary account" or "any Discord attachment"
      // let an attacker hand the optimizer a hostile image (GHSA-2xp9-vwfh-vxw4:
      // RCE via AVIF in the image optimizer). Our Cloudinary assets live under
      // our own cloud name; Discord and Google are only ever profile avatars.
      ...(process.env.CLOUDINARY_CLOUD_NAME
        ? [{ protocol: "https", hostname: "res.cloudinary.com", pathname: `/${process.env.CLOUDINARY_CLOUD_NAME}/**` }]
        : [{ protocol: "https", hostname: "res.cloudinary.com" }]),
      // Cloudflare R2, the picture store (2026-12-02): only THIS bucket's public host, read from R2_PUBLIC_BASE_URL.
      // Never a *.r2.dev wildcard: anyone can make an r2.dev bucket, so that would be an open host.
      ...(() => {
        try {
          const raw = process.env.R2_PUBLIC_BASE_URL?.trim()
          const u = raw ? new URL(raw) : null
          return u && u.protocol === "https:" ? [{ protocol: "https", hostname: u.hostname }] : []
        } catch {
          return []
        }
      })(),
      { protocol: "https", hostname: "media.giphy.com" },
      { protocol: "https", hostname: "i.giphy.com" },
      { protocol: "https", hostname: "media.tenor.com" },
      { protocol: "https", hostname: "c.tenor.com" },
      { protocol: "https", hostname: "media.api-sports.io" },
      { protocol: "https", hostname: "flagcdn.com" },
      { protocol: "https", hostname: "lh3.googleusercontent.com", pathname: "/a/**" },
      { protocol: "https", hostname: "lh3.googleusercontent.com", pathname: "/a-/**" },
      { protocol: "https", hostname: "cdn.discordapp.com", pathname: "/avatars/**" },
      { protocol: "https", hostname: "cdn.discordapp.com", pathname: "/embed/avatars/**" },
    ],
  },

  // Default dev port is 3000 (next dev). 5000 kept for optional compatibility.
  allowedDevOrigins: [
    "http://127.0.0.1:3000",
    "http://localhost:3000",
    "http://127.0.0.1:3001",
    "http://localhost:3001",
    "http://127.0.0.1:3010",
    "http://localhost:3010",
    "http://127.0.0.1:5000",
    "http://localhost:5000",
  ],

  async rewrites() {
    return [
      // Which links open the iOS app. A route rather than a static file: it has no extension (a
      // static file would not be served as JSON) and names the Apple Team ID from the server's own
      // env at request time. See lib/platform/appSiteAssociation.ts.
      {
        source: '/.well-known/apple-app-site-association',
        destination: '/api/ios/app-site-association',
      },
      // PostHog ingestion proxy — avoids ad-blocker interference
      // Assets go through our own route, NOT straight to us-assets.i.posthog.com:
      // that host is behind Cloudflare, which 403s ("DNS points to prohibited IP")
      // the visitor's cf-* headers an external rewrite forwards. See the route.
      {
        source: '/ingest/static/:path*',
        destination: '/api/ph-assets/static/:path*',
      },
      {
        source: '/ingest/array/:path*',
        destination: '/api/ph-assets/array/:path*',
      },
      {
        source: '/ingest/:path*',
        destination: 'https://us.i.posthog.com/:path*',
      },
    ]
  },

  // This is required to support PostHog trailing slash API requests
  skipTrailingSlashRedirect: true,

  async redirects() {
    return [
      // Moves folded into Trades (2026-11-14). The query string — ?league= — is passed through.
      { source: '/core/moves', destination: '/core/trades', permanent: false },
      // The old inbox's Chimmy tab (2026-12-24). Alerts already on a phone and saved links still carry
      // it; the question and league in the query string are passed through.
      {
        source: '/messages',
        has: [{ type: 'query', key: 'tab', value: 'ai' }],
        destination: '/chimmy/chat',
        permanent: false,
      },
      // /startup-dynasty retired 2026-12-12: unlinked, and the last native caller of the deprecated
      // POST /api/league/create. /create-league creates dynasty leagues and has import.
      { source: '/startup-dynasty', destination: '/create-league', permanent: false },
      // /demo census (2026-12-04, docs/simplify/PLAN.md): the demo shows a league and nothing else.
      // Its tool pages went to their public versions; the league-type grid went to the public hub;
      // the redraft example went to the redraft league's own screens, so the rail lists one redraft.
      // EXACT paths. Temporary, so a later decision can bring a page back without a cached 308.
      { source: '/demo/chimmy', destination: '/chimmy', permanent: false },
      { source: '/demo/players', destination: '/players', permanent: false },
      { source: '/demo/trade-evaluator', destination: '/trade-evaluator', permanent: false },
      { source: '/demo/formats', destination: '/league-types', permanent: false },
      { source: '/demo/formats/redraft', destination: '/demo/redraft', permanent: false },
      { source: '/demo/formats/redraft/standings', destination: '/demo/redraft/league', permanent: false },
      // Alias pages removed from build to stay under Vercel's 2048-route cap.
      { source: '/march-madness', destination: '/brackets', permanent: false },
      { source: '/march-madness/join', destination: '/brackets/join', permanent: false },
      { source: '/wallet/deposit', destination: '/donate', permanent: false },
      // /pools/* → /brackets/* alias so UI copy can use "pool" everywhere while the canonical
      // route slug stays /brackets (renaming the route tree would touch ~225 files and break
      // live invite + reminder URLs already in users' inboxes).
      { source: '/pools', destination: '/brackets', permanent: false },
      { source: '/pools/:path*', destination: '/brackets/:path*', permanent: false },
      // /dashboard/brackets/world-cup/* → /brackets/world-cup/* (5 pages collapsed to 2 redirects)
      { source: '/dashboard/brackets/world-cup', destination: '/brackets/world-cup', permanent: true },
      { source: '/dashboard/brackets/world-cup/:path*', destination: '/brackets/world-cup/:path*', permanent: true },
      // /app/tournament/* → /tournament/* (5 pages collapsed to 2 redirects)
      { source: '/app/tournament', destination: '/tournament', permanent: true },
      { source: '/app/tournament/:path*', destination: '/tournament/:path*', permanent: true },
      // Duplicate sport landers (2026-11-14). /fantasy-football and /sports/fantasy-football
      // served the same title, each claiming to be canonical, so they split one sport's
      // ranking between two URLs. /sports/* wins: it is the one in the sitemap, it carries
      // ~3x the copy, and it is the only tree with the NCAA pages. EXACT paths only —
      // /fantasy-football/leagues and the other discovery pages are separate and stay.
      { source: '/fantasy-football', destination: '/sports/fantasy-football', permanent: true },
      { source: '/fantasy-basketball', destination: '/sports/fantasy-basketball', permanent: true },
      { source: '/fantasy-baseball', destination: '/sports/fantasy-baseball', permanent: true },
      { source: '/fantasy-hockey', destination: '/sports/fantasy-hockey', permanent: true },
      { source: '/fantasy-soccer', destination: '/sports/fantasy-soccer', permanent: true },
      // Bare format paths 404'd: each tree only has /<format>/[leagueId] (and similar) under it.
      // Send them to the public format lander. EXACT paths only, so every league route under
      // them is untouched. TEMPORARY on purpose: if a signed-in hub ever lands at one of these
      // paths, a 308 cached in browsers would keep sending people here.
      { source: '/bestball', destination: '/league-types/best-ball', permanent: false },
      { source: '/survivor', destination: '/league-types/survivor', permanent: false },
      { source: '/survivor-guillotine', destination: '/league-types/survivor-guillotine', permanent: false },
      { source: '/zombie', destination: '/league-types/zombie', permanent: false },
      { source: '/big-brother', destination: '/league-types/big-brother', permanent: false },
      { source: '/devy', destination: '/league-types/devy', permanent: false },
      { source: '/c2c', destination: '/league-types/c2c', permanent: false },
      { source: '/idp', destination: '/league-types/idp', permanent: false },
      // The Pirate "coming soon" preview, retired once Pirate shipped (#2852). PERMANENT: the old
      // page is gone for good and its replacement is the indexable lander.
      { source: '/formats/pirate', destination: '/league-types/pirate', permanent: true },
    ]
  },

  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
        ],
      },
      {
        source: "/vpn-blocked",
        headers: [
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
        ],
      },
      // Media in /public (work order §3.8). Next serves these with max-age=0, so every view of a
      // crest, intro video or badge revalidated against the container. Their names carry no content
      // hash, so this is one day plus a week of stale-while-revalidate rather than `immutable`: a
      // replaced file reaches everyone within a day. It precedes the `/_next/static` rule, which
      // matches some of the same extensions and must keep winning (the later rule wins).
      {
        source: "/:all*(mp4|webm|webp|avif|png|PNG|jpg|jpeg|svg|mp3|woff2|ico)",
        headers: [
          {
            key: "Cache-Control",
            value: isProd
              ? "public, max-age=86400, stale-while-revalidate=604800"
              : "no-cache, no-store, must-revalidate",
          },
        ],
      },
      // Do not add `/api/:path*` here: Next/Vercel expands it to one header rule per API route
      // (~1600+) and exceeds the 2048 rewrite/redirect/header route cap. API routes get the same
      // headers from `middleware.ts` (`applyApiSecurityHeaders`).
      {
        source: "/_next/static/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: isProd
              ? "public, max-age=31536000, immutable"
              : "no-cache, no-store, must-revalidate",
          },
        ],
      },
    ];
  },
};

// ── Sentry ────────────────────────────────────────────────────────────────────
// Only wrap when a DSN is configured so local dev builds work without Sentry
// credentials. The Sentry webpack plugin uploads source maps and injects the
// SDK config files (sentry.*.config.ts) into the appropriate bundles.
//
// Required env vars for source-map upload (Vercel → Settings → Environment):
//   SENTRY_AUTH_TOKEN   — project auth token from sentry.io
//   SENTRY_ORG          — Sentry organization slug
//   SENTRY_PROJECT      — Sentry project slug
//   NEXT_PUBLIC_SENTRY_DSN or SENTRY_DSN  — DSN from project settings
const hasSentryDsn =
  !!(process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN)

const configWithSentry = hasSentryDsn
  ? withSentryConfig(nextConfig, {
      org: process.env.SENTRY_ORG ?? '',
      project: process.env.SENTRY_PROJECT ?? '',
      // Suppress verbose Sentry CLI output in non-CI environments.
      silent: !process.env.CI,
      // Upload client-side source maps for better stack traces.
      widenClientFileUpload: true,
      // Strip source maps from the deployed bundle (they're in Sentry).
      hideSourceMaps: true,
      // No auth token, no upload — so do not make the build generate maps at all. Unless
      // `sourcemaps.disable` is set, the SDK forces `devtool: 'source-map'` on the server
      // build, and every Railway build logged "No auth token provided. Will not upload
      // source maps." (2026-10-01): minutes of map generation, then nothing used them.
      // Error capture is unaffected; it hangs off the DSN, not this. Setting
      // SENTRY_AUTH_TOKEN turns generation and upload back on together.
      sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
      // Suppress the Sentry logger in the bundle (saves ~7 kB).
      disableLogger: true,
      // We manage Vercel Cron Monitors separately.
      automaticVercelMonitors: false,
    })
  : nextConfig;

// ── Bundle analysis ───────────────────────────────────────────────────────────
// Gated on ANALYZE=true so normal builds are unaffected.
// Usage:  ANALYZE=true npm run build
// Output: .next/analyze/client.html  and  .next/analyze/nodejs.html
module.exports = withBundleAnalyzer(configWithSentry);
