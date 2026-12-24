import { defineConfig } from '@playwright/test'

// A league's skin on /core?league=<id>: contrast and fit for every skin, dark and light, on phones, foldables, tablets
// and desktops. By hand, after changing a skin or af-core-league-skin.css. No account and no database, but it needs the
// app running and the skins' web fonts (network):
//   DATABASE_URL=postgresql://x:x@127.0.0.1:1/x npx next dev -p 3412
//   node node_modules/@playwright/test/cli.js test -c playwright.core-league-skin.config.ts
// No CI job runs it, and it is not the release check (playwright.league-progress.config.ts).
export default defineConfig({
  testDir: './e2e/fit',
  testMatch: /core-league-skin\.fit\.ts$/,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  timeout: 1_200_000,
  reporter: 'list',
  outputDir: './test-results/core-league-skin',
  use: { baseURL: process.env.SKIN_FIT_BASE_URL ?? 'http://localhost:3412', browserName: 'chromium' },
})
