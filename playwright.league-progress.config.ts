import { defineConfig, devices } from '@playwright/test'

// The spec renders the real React pill and styles without starting Next or
// connecting to an account. Keep this small enough to run on every release.
export default defineConfig({
  testDir: './e2e/mobile',
  testMatch: 'league-progress-layout.spec.ts',
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: 'list',
  projects: [
    { name: 'Desktop Chrome', use: devices['Desktop Chrome'] },
    { name: 'Mobile Chrome', use: devices['Pixel 5'] },
    { name: 'Mobile Safari', use: devices['iPhone 12'] },
  ],
})
