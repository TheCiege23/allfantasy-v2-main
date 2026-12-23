import { defineConfig, devices } from '@playwright/test'

// The status pill in every row that shows it, at phone, foldable, tablet and desktop widths. Run it by hand
// after changing the pill or a row that holds it. About six minutes, no server and no account:
//   node node_modules/@playwright/test/cli.js test -c playwright.league-progress-everywhere.config.ts
// No CI job runs it, and it is not the release check (playwright.league-progress.config.ts). The pill is set
// in Windows and macOS system fonts, so a Linux runner measures different widths than the recorded ones.
export default defineConfig({
  testDir: './e2e/fit',
  testMatch: /league-progress-everywhere\.fit\.ts$/,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: 'list',
  projects: [
    { name: 'Desktop Chrome', use: devices['Desktop Chrome'] },
    { name: 'Mobile Chrome', use: devices['Pixel 5'] },
  ],
})
