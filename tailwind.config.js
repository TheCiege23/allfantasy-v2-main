// CommonJS format — avoids jiti/sucrase TypeScript loading on Railway (Node 22 Linux).
// Tailwind's loadConfig() first tries require(), which works for .js but fails for .ts,
// then falls back to jiti; on Railway that jiti path produced empty CSS output.
// Keeping content/theme/plugins 100% identical to the deleted tailwind.config.ts.

let forms
try {
  forms = require('@tailwindcss/forms')
} catch(e) {
  forms = function() { return {} } // safe no-op fallback if forms fails to load
}

/** @type {import('tailwindcss').Config} */
const config = {
  content: [
    './app/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    '!./app/e2e/subscription-entitlement/page.tsx',
    '!./app/e2e/subscription-entitlement/SubscriptionEntitlementHarnessClient.tsx',
    '!./app/e2e/mock-draft-room/E2EMockDraftRoomHarnessClient.tsx',
    '!./app/e2e/mock-draft-room/MockDraftRoomHarnessClient.tsx',
    '!./app/e2e/mock-draft-room/page.tsx',
    '!./app/e2e/engagement-notification-routing/EngagementNotificationRoutingHarnessClient.tsx',
    '!./app/e2e/engagement-notification-routing/page.tsx',
    '!./app/e2e/draft-settings/DraftSettingsHarnessClient.tsx',
    '!./app/e2e/draft-settings/page.tsx',
    '!./app/e2e/draft-room/DraftRoomHarnessClient.tsx',
    '!./app/e2e/draft-room/E2eDraftRoomHarnessClient.tsx',
    '!./app/e2e/draft-room/page.tsx',
    '!./app/e2e/draft-queue/DraftQueueHarnessClient.tsx',
    '!./app/e2e/draft-queue/E2EDraftQueueHarnessClient.tsx',
    '!./app/e2e/draft-queue/page.tsx',
    '!./app/api/admin/world-cup/seed-mock/route.ts',
    '!./app/api/admin/world-cup/scores/sync-live/route.ts',
    '!./app/api/admin/world-cup/import/route.ts',
    '!./app/api/admin/reputation/recompute/route.ts',
    '!./app/api/admin/monetization/checkout-link-mapping/route.ts',
    '!./app/api/admin/chimmy/health/route.ts',
    '!./app/api/cron/world-cup-bracket-reminders/route.ts',
    '!./app/api/cron/recompute-allfantasy-adp/route.ts',
    '!./app/api/cron/draft-pool-prewarm/route.ts',
    '!./app/api/dev/world-cup/simulate-final/route.ts',
    '!./app/api/dev/world-cup/qa-seed/route.ts',
    '!./app/survivor/[leagueId]/layout.tsx',
    '!./app/survivor/[leagueId]/page.tsx',
    '!./app/survivor/[leagueId]/SurvivorAppShell.tsx',
    '!./app/survivor/[leagueId]/tribe/page.tsx',
    '!./app/survivor/[leagueId]/tribal/page.tsx',
    '!./app/survivor/[leagueId]/merge/page.tsx',
    '!./app/survivor/[leagueId]/jury/page.tsx',
    '!./app/survivor/[leagueId]/finale/page.tsx',
    '!./app/survivor/[leagueId]/exile/page.tsx',
    '!./app/survivor/[leagueId]/exile/tokens/page.tsx',
    '!./app/survivor/[leagueId]/episodes/page.tsx',
    '!./app/survivor/[leagueId]/commissioner/page.tsx',
    '!./app/survivor/[leagueId]/chimmy/page.tsx',
    '!./app/survivor/[leagueId]/chat/page.tsx',
    '!./app/survivor/[leagueId]/challenges/page.tsx',
    '!./app/api/zombie/whisperer/route.ts',
    '!./app/api/zombie/weekly-update/route.ts',
    '!./app/api/zombie/universe-stats/route.ts',
    '!./app/api/zombie/universe-invite/[code]/route.ts',
    '!./app/api/zombie/universe-hub/route.ts',
    '!./app/api/zombie/universe/route.ts',
    '!./app/api/zombie/universe/[universeId]/invite/route.ts',
    '!./app/api/zombie/universe/[universeId]/draft-schedule/route.ts',
    '!./app/api/zombie/universe/[universeId]/chat/route.ts',
    '!./app/api/zombie/status-board/route.ts',
    '!./app/api/zombie/status/route.ts',
    '!./app/api/zombie/settings/route.ts',
    '!./app/api/zombie/rules-doc/route.ts',
    '!./app/api/zombie/resolution/route.ts',
    '!./app/api/zombie/payment-tracker/route.ts',
    '!./app/api/zombie/matchups/route.ts',
    '!./app/api/zombie/league/route.ts',
    '!./app/api/zombie/items/route.ts',
    '!./app/api/zombie/inventory/route.ts',
    '!./app/api/zombie/event-feed/route.ts',
    '!./app/api/zombie/commissioner-ui-prefs/route.ts',
    '!./app/api/zombie/commissioner/route.ts',
    '!./app/api/zombie/chimmy/route.ts',
    '!./app/api/zombie/chimmy/dm/route.ts',
    '!./app/api/zombie/bashing/route.ts',
    '!./app/api/zombie/automation/route.ts',
    '!./app/api/zombie/audit/route.ts',
    '!./app/api/zombie/animations/route.ts',
    '!./app/api/survivor/tribes/route.ts',
    '!./app/api/survivor/tribal/route.ts',
    '!./app/api/survivor/token-pool/route.ts',
    '!./app/api/survivor/token-pool/resolve/route.ts',
    '!./app/api/survivor/snapshot/route.ts',
    '!./app/api/survivor/season/route.ts',
    '!./app/api/survivor/notifications/route.ts',
    '!./app/api/survivor/jury/route.ts',
    '!./app/api/survivor/idol/route.ts',
    '!./app/api/survivor/gamestate/route.ts',
    '!./app/api/survivor/exile/route.ts',
    '!./app/api/survivor/commissioner/route.ts',
    '!./app/api/survivor/chimmy/route.ts',
    '!./app/api/survivor/chat/route.ts',
    '!./app/api/survivor/chat/channels/route.ts',
    '!./app/api/survivor/challenge/route.ts',
    '!./app/api/survivor/automation/route.ts',
    '!./app/api/survivor/automation/week-start/route.ts',
    '!./app/api/survivor/automation/score-sync/route.ts',
    '!./app/dev/d6-preview/D6PreviewClient.tsx',
    '!./app/dev/d6-preview/page.tsx',
    '!./app/api/internal/schedule-stats/ingest/route.ts',
    '!./app/api/internal/analyze-trades/route.ts',
    '!./app/app/simulation-lab/page.tsx',
    '!./app/api/brackets/world-cup/[challengeId]/admin/sync-live/route.ts',
    '!./app/api/brackets/world-cup/[challengeId]/admin/sync-fixtures/route.ts',
    '!./app/api/brackets/world-cup/[challengeId]/admin/simulate-tournament/route.ts',
    '!./app/api/brackets/world-cup/[challengeId]/admin/simulate-round/route.ts',
    '!./app/api/brackets/world-cup/[challengeId]/admin/simulate-match/route.ts',
    '!./app/api/brackets/world-cup/[challengeId]/admin/reset-simulation/route.ts',
    '!./app/api/brackets/world-cup/[challengeId]/admin/load-test-fixtures/route.ts',
    '!./app/api/brackets/world-cup/[challengeId]/admin/integrity/route.ts',
    '!./app/api/auth/admin-debug/route.ts',
    '!./app/api/bracket/workers/health/route.ts',
    '!./app/api/ai/analytics/rollup/route.ts',
    '!./app/api/marketplace/seed/route.ts',
    '!./app/api/ai/providers/route.ts',
    '!./app/api/ai/providers/status/route.ts',
    '!./app/api/ai/providers/health/route.ts',
    '!./app/api/ai/tools/route.ts',
  ],
  // dark: variants must follow the app's own toggle (data-mode on <html>), not
  // the OS prefers-color-scheme default — without this, the files using dark:
  // ignored the in-app theme switch entirely.
  darkMode: ['selector', '[data-mode="dark"]'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Archivo', 'system-ui', 'sans-serif'],
        display: ['Anton', 'Impact', 'Archivo', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
        script: ['"Sedgwick Ave Display"', '"Permanent Marker"', 'cursive'],
        marker: ['"Permanent Marker"', 'Archivo', 'sans-serif'],
      },
      /*
       * 🛑 OPACITY STEPS THE APP USES THAT TAILWIND 3.4 DOES NOT SHIP. Its default scale is 0, 5, 10,
       * 15 … 100, and an opacity modifier outside the scale generates NOTHING: `border-white/8` (443 uses)
       * fell back to Preflight's default light-grey border, `bg-black/72` to no background at all, and
       * `text-white/88` to the inherited colour — no warning, no build error. Every off-scale step the
       * code uses (a census of app/, components/ and lib/ on 2026-11-06) is listed here so each class
       * renders as written. Add a step here before using a new one.
       */
      opacity: Object.fromEntries(
        [2, 3, 4, 6, 7, 8, 9, 12, 14, 16, 18, 22, 24, 26, 28, 32, 34, 38, 42, 48, 52, 58, 62, 68, 72, 76, 78, 82, 84, 86, 88, 92, 93, 96, 98]
          .map((n) => [String(n), String(n / 100)]),
      ),
      colors: {
        // zombie colours with opacity support (see the cap note below): `bg-zombie-crimson/15`.
        zombie: {
          crimson: 'rgb(var(--zombie-crimson-rgb) / <alpha-value>)',
          green: 'rgb(var(--zombie-green-rgb) / <alpha-value>)',
          toxic: 'rgb(var(--zombie-toxic-rgb) / <alpha-value>)',
          red: 'rgb(var(--zombie-red-rgb) / <alpha-value>)',
          purple: 'rgb(var(--zombie-purple-rgb) / <alpha-value>)',
          gold: 'rgb(var(--zombie-gold-rgb) / <alpha-value>)',
          panel: 'rgb(var(--zombie-panel-rgb) / <alpha-value>)',
          gray: 'rgb(var(--zombie-gray-rgb) / <alpha-value>)',
        },
        // tournament colours with opacity support (see the cap note below): `bg-tournament-gold/15`.
        tournament: {
          gold: 'rgb(var(--tournament-gold-rgb) / <alpha-value>)',
          panel: 'rgb(var(--tournament-panel-rgb) / <alpha-value>)',
          bubble: 'rgb(var(--tournament-bubble-rgb) / <alpha-value>)',
          bg: 'rgb(var(--tournament-bg-rgb) / <alpha-value>)',
          active: 'rgb(var(--tournament-active-rgb) / <alpha-value>)',
          accent: 'rgb(var(--tournament-accent-rgb) / <alpha-value>)',
        },
        // IDP stat colours, same reason as `cap`: `bg-idp-defense/25`.
        idp: {
          defense: 'rgb(var(--idp-defense-rgb) / <alpha-value>)',
          offense: 'rgb(var(--idp-offense-rgb) / <alpha-value>)',
          combined: 'rgb(var(--idp-combined-rgb) / <alpha-value>)',
          tackle: 'rgb(var(--idp-tackle-rgb) / <alpha-value>)',
          sack: 'rgb(var(--idp-sack-rgb) / <alpha-value>)',
          int: 'rgb(var(--idp-int-rgb) / <alpha-value>)',
          td: 'rgb(var(--idp-td-rgb) / <alpha-value>)',
        },
        // IDP salary cap. Channel tokens (app/globals.css) so opacity modifiers work: `bg-cap-green/25`.
        cap: {
          green: 'rgb(var(--cap-green-rgb) / <alpha-value>)',
          amber: 'rgb(var(--cap-amber-rgb) / <alpha-value>)',
          red: 'rgb(var(--cap-red-rgb) / <alpha-value>)',
          dead: 'rgb(var(--cap-dead-rgb) / <alpha-value>)',
          contract: 'rgb(var(--cap-contract-rgb) / <alpha-value>)',
        },
        app: 'var(--surface-app)',
        surface: {
          DEFAULT: 'var(--surface-card)',
          app: 'var(--surface-app)',
          card: 'var(--surface-card)',
          muted: 'var(--surface-card-soft)',
          soft: 'var(--surface-card-soft)',
          inset: 'var(--surface-inset)',
          hover: 'var(--surface-hover)',
          overlay: 'var(--surface-overlay)',
        },
        primary: 'var(--text-primary)',
        secondary: 'var(--text-secondary)',
        muted: 'var(--text-tertiary)',
        subtle: 'var(--border-subtle)',
        focus: 'var(--color-primary)',
        content: {
          primary: 'var(--text-primary)',
          secondary: 'var(--text-secondary)',
          tertiary: 'var(--text-tertiary)',
          inverse: 'var(--text-inverse)',
        },
        brand: {
          primary: 'var(--color-primary)',
          strong: 'var(--color-primary-strong)',
          soft: 'var(--color-primary-soft)',
          secondary: 'var(--color-secondary)',
          accent: 'var(--color-accent)',
          decision: 'var(--color-decision)',
          commissioner: 'var(--color-commissioner)',
        },
        status: {
          success: 'var(--color-success)',
          warning: 'var(--color-warning)',
          danger: 'var(--color-danger)',
          info: 'var(--color-info)',
        },
        line: {
          subtle: 'var(--border-subtle)',
          strong: 'var(--border-strong)',
        },
        neon: {
          cyan: '#00f5ff',
          purple: '#bf00ff',
          pink: '#ff00aa',
          blue: '#0066ff',
        },
        dark: {
          900: '#0a0a0f',
          800: '#12121a',
          700: '#1a1a25',
          600: '#252535',
        },
      },
      animation: {
        'glow-pulse': 'glow-pulse 4s ease-in-out infinite',
        'float': 'float 6s ease-in-out infinite',
        'gradient-shift': 'gradient-shift 8s ease infinite',
        'gradient-x': 'gradient-shift 3s ease infinite',
      },
      keyframes: {
        'glow-pulse': {
          '0%, 100%': { opacity: '0.4' },
          '50%': { opacity: '0.8' },
        },
        'float': {
          '0%, 100%': { transform: 'translateY(0px)' },
          '50%': { transform: 'translateY(-10px)' },
        },
        'gradient-shift': {
          '0%, 100%': { backgroundPosition: '0% 50%' },
          '50%': { backgroundPosition: '100% 50%' },
        },
      },
      backgroundImage: {
        'gradient-radial': 'radial-gradient(var(--tw-gradient-stops))',
      },
      boxShadow: {
        soft: 'var(--shadow-card)',
        popover: 'var(--shadow-popover)',
      },
      ringColor: {
        focus: 'var(--color-primary)',
      },
      // `*-screen` is 100vh, and on iOS Safari 100vh is the height with the
      // toolbar HIDDEN — taller than what is visible on load. So a min-h-screen
      // page scrolls when its content fits, a centred card sits low, and an
      // h-screen shell parks its bottom row under the toolbar. dvh tracks the
      // visible height; on desktop it equals vh. Arrays emit both declarations
      // in order, so a browser without dvh keeps the 100vh line (the same
      // fallback af-core-shell.css writes by hand).
      minHeight: {
        screen: ['100vh', '100dvh'],
      },
      height: {
        screen: ['100vh', '100dvh'],
      },
      maxHeight: {
        screen: ['100vh', '100dvh'],
      },
    },
  },
  plugins: [
    forms,
    function ({ addUtilities }) {
      addUtilities({
        '.pb-safe': { paddingBottom: 'env(safe-area-inset-bottom)' },
        '.pt-safe': { paddingTop: 'env(safe-area-inset-top)' },
        '.pl-safe': { paddingLeft: 'env(safe-area-inset-left)' },
        '.pr-safe': { paddingRight: 'env(safe-area-inset-right)' },
      })
    },
  ],
}

module.exports = config
