import { afterEach, describe, expect, it } from "vitest"
import { spawn } from "node:child_process"
import { createServer, type Server } from "node:http"
import path from "node:path"

/**
 * Runs the real Railway cron script against a local fake of the route. Railway reports a
 * non-zero exit as a crashed deployment and emails the owner, so the exit code is the contract.
 */
type Reply = { status: number; body: string; type?: string }
const script = path.resolve(process.cwd(), "scripts/railway-bracket-results-cron.mjs")
const json = (value: unknown, status = 200): Reply => ({ status, body: JSON.stringify(value) })
const healthy = { ok: true, applied: false, rows: [] }
const gateway502: Reply = { status: 502, body: "<html><body>502 Bad Gateway</body></html>", type: "text/html" }
let server: Server | null = null
afterEach(() => new Promise<void>((resolve) => {
  if (!server) return resolve()
  server.close(() => resolve())
  server = null
}))

async function run(reply: (sport: string, attempt: number) => Reply) {
  const calls: Record<string, number> = {}
  const listening = createServer((req, res) => {
    let raw = ""
    req.on("data", (chunk) => { raw += chunk })
    req.on("end", () => {
      const sport = String(JSON.parse(raw).sport)
      calls[sport] = (calls[sport] ?? 0) + 1
      const out = reply(sport, calls[sport])
      res.writeHead(out.status, { "content-type": out.type ?? "application/json" })
      res.end(out.body)
    })
  })
  server = listening
  await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", () => resolve()))
  const port = (listening.address() as { port: number }).port
  const child = spawn(process.execPath, [script], {
    env: { ...process.env, BRACKET_SYNC_URL: `http://127.0.0.1:${port}`, CRON_SECRET: "test-secret", BRACKET_SYNC_RETRY_DELAY_MS: "0" },
  })
  let output = ""
  child.stdout.on("data", (chunk) => { output += chunk })
  child.stderr.on("data", (chunk) => { output += chunk })
  const code = await new Promise<number | null>((resolve) => child.on("close", resolve))
  return { code, output, calls }
}

const cfp = (status: string) => json({ ok: false, applied: false, rows: [], officialField: { ok: false, status }, experience: null })

describe("railway bracket results cron script", () => {
  it("exits 0 when every sync succeeds", async () => {
    const result = await run(() => json(healthy))
    expect(result.code).toBe(0)
    expect(result.calls).toEqual({ ncaaf: 1, nba_cup: 1, nfl: 1 })
  })

  it("does not fail the run when the college football provider did not answer", async () => {
    const result = await run((sport) => sport === "ncaaf" ? cfp("provider-unavailable") : json(healthy))
    expect(result.code).toBe(0)
    expect(result.output).toContain("skipped this run")
    expect(result.output).toContain("provider-unavailable")
    // Not retried within the run: the route already waited for the provider.
    expect(result.calls.ncaaf).toBe(1)
  })

  it.each(["field-conflict", "schedule-conflict", "provider-error", "invalid-provider-field", "results-failed"])(
    "fails the run and logs the reason for %s", async (status) => {
      const result = await run((sport) => sport === "ncaaf" ? cfp(status) : json(healthy))
      expect(result.code).toBe(1)
      expect(result.output).toContain("Bracket result sync failed for ncaaf")
      expect(result.output).toContain(status)
      // The other tournaments still ran.
      expect(result.calls).toMatchObject({ nba_cup: 1, nfl: 1 })
    })

  it("fails the run when the provider did not answer and the alert sweep also failed", async () => {
    const result = await run((sport) => sport === "ncaaf"
      ? json({ ok: false, rows: [], officialField: { ok: false, status: "provider-unavailable" }, experience: { processed: 0, alerts: 0, failures: 1 } })
      : json(healthy))
    expect(result.code).toBe(1)
  })

  it("fails the run for an NBA Cup sync that reports ok:false", async () => {
    const result = await run((sport) => sport === "nba_cup"
      ? json({ ok: false, applied: true, failures: [{ date: "20261215", error: "Scoreboard unavailable" }], experience: null })
      : json(healthy))
    expect(result.code).toBe(1)
    expect(result.output).toContain("Scoreboard unavailable")
  })

  it("does not treat the same status on another tournament as the soft case", async () => {
    const result = await run((sport) => sport === "nba_cup" ? cfp("provider-unavailable") : json(healthy))
    expect(result.code).toBe(1)
  })

  it("still retries a gateway 502 once and recovers", async () => {
    const result = await run((sport, attempt) => sport === "ncaaf" && attempt === 1 ? gateway502 : json(healthy))
    expect(result.code).toBe(0)
    expect(result.calls.ncaaf).toBe(2)
  })

  it("still fails after two gateway 502s", async () => {
    const result = await run((sport) => sport === "ncaaf" ? gateway502 : json(healthy))
    expect(result.code).toBe(1)
    expect(result.calls.ncaaf).toBe(2)
    expect(result.output).toContain("502 Bad Gateway")
  })

  it("still fails on a row outcome that needs review", async () => {
    const result = await run((sport) => sport === "ncaaf" ? json({ ok: true, applied: true, rows: [{ outcome: "team-mismatch" }] }) : json(healthy))
    expect(result.code).toBe(1)
  })
})
