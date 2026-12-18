import { defineConfig } from "@playwright/test"

// Dedicated, serial smoke run. Do not reuse a running server whose database
// cannot be verified, or precompile the full suite's unrelated routes.
const port = 3187
const baseURL = `http://127.0.0.1:${port}`
const database = process.env.DATABASE_URL
const prebuilt = process.env.AF_QA_PREBUILT === "1"
if (!database || new URL(database).hostname !== "127.0.0.1" ||
    process.env.DIRECT_URL !== database || process.env.ALLOW_PROD_E2E ||
    (!prebuilt && process.env.AF_E2E_TURBO !== "1")) {
  throw new Error("Requires isolated Turbo or prebuilt mode and matching disposable loopback PostgreSQL URLs")
}
if (prebuilt && (!process.env.AF_QA_LOGIN || !process.env.AF_QA_PASSWORD || !process.env.AF_QA_LEAGUE)) {
  throw new Error("Prebuilt mode requires an existing local QA account and league")
}

export default defineConfig({
  testDir: "./e2e",
  testMatch: ["landing-page-click-audit.spec.ts", "homepage-signed-in.spec.ts", "referral-growth-suite.spec.ts"],
  // Signed-in layout tests use the seeded account. Run referral attribution
  // on Chromium against compiled routes so cold compilation cannot race signup.
  grep: prebuilt ? /signed-in journey layouts|@growth @db referral system/ : /isolated signup|demo scoring|signed-in journey layouts/,
  workers: 1,
  projects: prebuilt ? [
    { name: "chromium", use: { browserName: "chromium", serviceWorkers: "allow" } },
    { name: "firefox", testIgnore: "referral-growth-suite.spec.ts", use: { browserName: "firefox" } },
    {
      name: "webkit",
      testIgnore: "referral-growth-suite.spec.ts",
      use: { browserName: "webkit", serviceWorkers: "allow" },
    },
  ] : undefined,
  timeout: 900_000,
  expect: { timeout: 60_000 },
  use: { baseURL, navigationTimeout: 600_000, actionTimeout: 90_000 },
  webServer: {
    cwd: process.cwd(),
    command: prebuilt
      ? `node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port ${port}`
      : `node scripts/playwright-dev-server.cjs --port ${port}`,
    url: `${baseURL}/api/auth/csrf`,
    reuseExistingServer: false,
    timeout: 600_000,
    env: {
      AF_NEXT_DIST_DIR: prebuilt ? ".next-release-check" : ".next-qa-turbo",
      NEXTAUTH_URL: baseURL,
      NEXT_PUBLIC_APP_URL: baseURL,
      RAYON_NUM_THREADS: process.env.RAYON_NUM_THREADS || "3",
      NODE_OPTIONS: process.env.NODE_OPTIONS || "--max-old-space-size=8192",
    },
  },
})
