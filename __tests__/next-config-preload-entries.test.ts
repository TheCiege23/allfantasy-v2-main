import path from "node:path"
import { createRequire } from "node:module"
import { describe, expect, it } from "vitest"

/*
 * Next 15 defaults experimental.preloadEntriesOnStart to true, which loads every route's server
 * code and client-reference manifest when `next start` boots. With 2,400+ routes that held
 * ~3.5 GB of an 8 GB web container at idle (measured 2026-12-04), and the headroom left was
 * small enough for one heavy request to SIGKILL the server and 502 the whole site.
 */
describe("next.config.js", () => {
  it("keeps preloadEntriesOnStart off", () => {
    const require = createRequire(import.meta.url)
    const configPath = path.join(process.cwd(), "next.config.js")
    const loaded = require(configPath)
    const config = typeof loaded === "function" ? loaded("phase-production-server", { defaultConfig: {} }) : loaded
    // Strict false, not just falsy: leaving the key out means Next's default, which is true.
    expect(config.experimental?.preloadEntriesOnStart).toBe(false)
  })
})
