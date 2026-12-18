// Keep the Windows WebKit runtime and its Playwright protocol driver paired.
// Install @playwright/test@1.56.1 and its WebKit in a separate local test folder.
// No downloads, auth fixtures or browser state are written into the checkout.
const fs = require("node:fs")
const path = require("node:path")
const { spawnSync } = require("node:child_process")

const root = path.resolve(__dirname, "..")
const prefix = process.argv[2]
if (!prefix || process.env.AF_QA_PREBUILT !== "1" || !process.env.AF_QA_PLAYER) {
  throw new Error("Supply a local Playwright prefix, AF_QA_PREBUILT=1 and a seeded AF_QA_PLAYER")
}
const runtime = path.resolve(prefix, "node_modules/@playwright/test")
if (JSON.parse(fs.readFileSync(path.join(runtime, "package.json"), "utf8")).version !== "1.56.1") {
  throw new Error("This Windows compatibility check requires Playwright 1.56.1 with its own WebKit")
}

// Test files resolve @playwright/test relative to their own directory. Running
// the normal CLI with only executablePath overridden breaks Page.overrideSetting.
const run = fs.mkdtempSync(path.join(path.resolve(prefix), "homepage-"))
fs.mkdirSync(path.join(run, "e2e"))
const config = "playwright.homepage.config.ts"
for (const file of [config, "e2e/homepage-signed-in.spec.ts"]) {
  fs.copyFileSync(path.join(root, file), path.join(run, file))
}
const result = spawnSync(process.execPath, [
  path.join(runtime, "cli.js"), "test", "--config", path.join(run, config),
  "--project=webkit", "--reporter=line", "--output", path.join(run, "results"),
], { cwd: root, stdio: "inherit" })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
