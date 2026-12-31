import { defineConfig } from 'vitest/config'
import base from './vitest.config'

// A VM has its own constructors and jsdom descriptors. Use OS processes for
// suites which rely on host objects (Date, streams, location, native modules)
// or change shared runtime state. These files still run once, on the same gate.
const processIsolated = [
  '__tests__/activation/connect-league.test.tsx',
  '__tests__/avatar-upload-gate.test.ts',
  '__tests__/c2c/native-annual-combined-draft.test.ts',
  '__tests__/canonical-username-contract.test.ts',
  '__tests__/chat-chimmy-route-contract.test.ts',
  '__tests__/chat-upload-thread-access.test.ts',
  '__tests__/chimmy-alias-route-contract.test.ts',
  '__tests__/chimmy-insight-authorization.test.ts',
  '__tests__/chimmy-league-indistinguishability.test.ts',
  '__tests__/chimmy-unproven-league-id-readers.test.ts',
  '__tests__/chimmy/tool-loop-history.test.ts',
  '__tests__/ci/install-playwright-linked-libraries.test.ts',
  '__tests__/commissioner-os/eslintBoundary.test.ts',
  '__tests__/comms/message-manager.test.tsx',
  '__tests__/community/clubhouse-idea-files.test.ts',
  '__tests__/core-app/deploy-guard.test.ts',
  '__tests__/core-app/dynasty-small-fixes.test.tsx',
  '__tests__/core-app/reload-after-deploy.test.tsx',
  '__tests__/core-app/reopen-after-deploy.test.tsx',
  '__tests__/cron-dispatch-timeout-classification.test.ts',
  '__tests__/dashboard/draft-overlay-link-bridge.test.ts',
  '__tests__/decision-os/intelligence-api-league-expansion.test.ts',
  '__tests__/decision-os/trade-shared-world.test.ts',
  '__tests__/devy/devyVisualUpgrade.test.tsx',
  '__tests__/draft/draft-rejects-rostered-players.test.ts',
  '__tests__/dynasty/dynasty-contraction.test.ts',
  '__tests__/dynasty/dynasty-expansion.test.ts',
  '__tests__/egress/db-read-egress.test.ts',
  '__tests__/git/push-queue.test.ts',
  '__tests__/idp/idp-cap-visual-audit.test.tsx',
  '__tests__/ios-app-coming-soon-hidden.test.tsx',
  '__tests__/league/native-switch-button.test.tsx',
  '__tests__/league/native-switch-who-can.test.tsx',
  '__tests__/live-review-wording.test.tsx',
  '__tests__/my-team-mobile-tablet-pass.test.tsx',
  '__tests__/observability/sentry-sdk-integration.test.ts',
  '__tests__/partner-codes/logo.test.ts',
  '__tests__/partner-codes/share-card.test.ts',
  '__tests__/platform/ios-app-launch.test.tsx',
  '__tests__/player-finder-refresh-lineups.test.tsx',
  '__tests__/player-finder-shares-board.test.tsx',
  '__tests__/profile-image-upload-storage-service.test.ts',
  '__tests__/r2-public-storage.test.ts',
  '__tests__/redraft-daily-full-season-simulation.test.ts',
  '__tests__/redraft/rookie-draft-taxi-placement.test.ts',
  '__tests__/shell/new-version-reload.test.tsx',
  '__tests__/survivor-governance-ui.test.tsx',
  '__tests__/survivor-live-stream-disconnect.test.ts',
  '__tests__/survivor-rulebook-vote-source.test.ts',
  '__tests__/tournament-season-native-setup.test.ts',
  '__tests__/trades/trade-builder-survives-deploy.test.tsx',
  '__tests__/verify-email-account-mismatch-screen.test.tsx',
  '__tests__/vpn-auto-recheck.test.tsx',
  '__tests__/world-cup-components.test.tsx',
  'tests/database-url.resolve.test.ts',
]

// Keep discovery, transforms and the database guard identical to the CI config.
const test = base.test!
// Vitest project exclusions override CLI exclusions. Apply the same boundary
// inside each project that the unit workflow uses at the command line.
const exclude = [...(test.exclude ?? []), '**/*.integration.test.ts']
export default defineConfig({
  ...base,
  test: {
    ...test,
    // Vitest reads the recycle threshold from the root coordinator, even
    // when pool selection lives on the individual projects.
    vmMemoryLimit: '768MB',
    projects: [
      {
        ...base,
        test: {
          ...test, name: 'local-vm', pool: 'vmForks', isolate: true,
          exclude: [...exclude, ...processIsolated],
        },
      },
      {
        ...base,
        test: {
          ...test, name: 'local-process', pool: 'forks', isolate: true,
          include: processIsolated, exclude,
        },
      },
    ],
  },
})
