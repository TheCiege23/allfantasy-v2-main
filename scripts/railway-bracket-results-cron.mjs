/* Railway cron service: use the Cloudflare URL in production and a CRON_SECRET reference. */
const base = String(process.env.BRACKET_SYNC_URL ?? "").replace(/\/$/, "")
const secret = String(process.env.CRON_SECRET ?? "").trim()
if (!base || !secret) throw new Error("BRACKET_SYNC_URL and CRON_SECRET are required")
const retryDelayMs = Number(process.env.BRACKET_SYNC_RETRY_DELAY_MS ?? 5_000)

const now = new Date()
const year = now.getUTCFullYear()
const jobs = [
  { sport: "ncaaf", season: now.getUTCMonth() === 0 ? year - 1 : year },
  { sport: "nba_cup", season: year },
  // NFL playoffs run Jan-Feb under the season that started the year before. The route
  // returns without calling ESPN outside that window.
  { sport: "nfl", season: now.getUTCMonth() <= 1 ? year - 1 : year },
]

/* A 502/503/504 or a dropped connection is usually the app's container being swapped
 * during a deploy. Try once more after a short pause before calling the run failed.
 * A 4xx (bad secret, bad request) or any other status is not retried. */
const retryable = (status) => status === 502 || status === 503 || status === 504
async function postJob(job) {
  for (let attempt = 1; ; attempt += 1) {
    let response
    try {
      response = await fetch(`${base}/api/cron/season-bracket-results`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-cron-secret": secret },
        body: JSON.stringify({ ...job, apply: true }),
        signal: AbortSignal.timeout(90_000),
      })
    } catch (error) {
      if (attempt >= 2) throw error
      console.warn(`Bracket result sync for ${job.sport} could not connect (${error instanceof Error ? error.message : String(error)}); retrying once`)
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs))
      continue
    }
    if (response.ok) return response.json()
    if (attempt >= 2 || !retryable(response.status)) throw new Error(`Bracket worker HTTP ${response.status}`)
    console.warn(`Bracket result sync for ${job.sport} got HTTP ${response.status}; retrying once`)
    await new Promise((resolve) => setTimeout(resolve, retryDelayMs))
  }
}

let failed = false
for (const job of jobs) {
  try {
    const result = await postJob(job)
    const outcomes = (result.rows ?? []).reduce((counts, row) => {
      counts[row.outcome] = (counts[row.outcome] ?? 0) + 1
      return counts
    }, {})
    // A run that found another sync holding the lock writes nothing on purpose; say so
    // rather than letting it read as "0 games published".
    console.log(JSON.stringify({ job, applied: result.applied, ...(result.skipped ? { skipped: result.skipped } : {}), outcomes, experience: result.experience ?? null,
      ...(job.sport === "nba_cup" ? { gamesPublished: result.gamesPublished ?? 0, poolsUpdated: result.poolsUpdated ?? 0, providerFailures: (result.failures ?? []).length } : {}),
    }))
    if ((result.rows ?? []).some((row) => /^(team-mismatch|start-time-mismatch|not-cfp-postseason|not-cfp-event|wrong-cup-season|not-nba-cup-event|invalid-final-score|not-in-seeded-field)$/.test(row.outcome))) {
      failed = true
    }
  } catch (error) {
    failed = true
    console.error(`Bracket result sync failed for ${job.sport}:`, error instanceof Error ? error.message : String(error))
  }
}
if (failed) process.exitCode = 1
