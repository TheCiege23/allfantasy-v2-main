/**
 * Slow-tier cron dispatcher.
 *
 * Fires the hourly-or-slower jobs declared in `vercel.json` by calling the deployed app, so that
 * scheduling survives a host outage. See `scripts/cron-tier.mjs` for why the tiers are split.
 *
 *   node scripts/cron-dispatch.mjs --schedule "0 * * * *"
 *   node scripts/cron-dispatch.mjs --path /api/cron/import-injuries
 *   node scripts/cron-dispatch.mjs --all --dry-run
 *
 * cron-scheduler.mjs adds `--slot <ISO minute>`, the firing this is, so a daily or six-hourly job is
 * recorded as sent, and `--catchup` when it is asking about a firing from before it started. See cron-ledger.mjs.
 *
 * ENV
 *   APP_URL       base URL of the deployed app, e.g. https://example.up.railway.app
 *   CRON_SECRET   sent as `Authorization: Bearer <secret>`
 *
 * `CRON_SECRET` is the right one and the only one. `app/api/cron/_auth.ts` resolves
 * CRON_SECRET before LEAGUE_CRON_SECRET deliberately -- the reverse order shadowed it and 401'd
 * every cron that did not pass an explicit override (#289/#304). Do not "helpfully" add a
 * LEAGUE_CRON_SECRET fallback here.
 *
 * NO-OP WHEN UNCONFIGURED, rather than failing. A fork or a fresh clone has neither variable set,
 * and wc-cron.yml already learned what the alternative looks like: every scheduled run failing
 * with `curl: (3) URL rejected: No host part in the URL` and mailing the owner about it forever.
 */

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { catchupKind, claimJob, RECORD_UNREADABLE } from './cron-ledger.mjs'
import { readVercelCrons, classifyCrons, slowTierJobsForSchedule } from './cron-tier.mjs'

/**
 * Longer than any route's own `maxDuration`, on purpose.
 *
 * This was 300_000 — the EXACT value these routes declare — so the dispatcher gave up at the same
 * instant the platform would, and the run reported a timeout while the handler carried on and
 * finished. Observed on three jobs in one morning: `import-players`, `import-season-stats` and
 * `import-schedules?source=tsdb-only` all "failed" at exactly 300s, and two of them WROTE THEIR
 * ROWS ANYWAY — the freshness monitor showed them healthy at 1.8h and 7.4h while the workflow was
 * red.
 *
 * A red run over work that succeeded is the worst kind of alarm: it is indistinguishable from a
 * real failure and it arrives on a schedule, which is how a team learns to close the tab.
 *
 * 600s gives the handler room to finish and be OBSERVED. It does not paper over a hang: the job
 * still fails, just with the route's own answer instead of a race the dispatcher started, and the
 * workflow's own `timeout-minutes: 30` remains the real backstop.
 *
 * ⚠ Keep this ABOVE the largest `maxDuration` in app/api/cron/*. If a route ever declares more
 * than 600, raise this too or the race comes back.
 *
 * 🛑 AND THIS NUMBER IS NOT THE CEILING THAT ACTUALLY APPLIES. Node's global `fetch` (undici)
 * enforces its own `headersTimeout`, which no option on this call can raise and which fires long
 * before the AbortController above. Measured on Node v22.22.2 against a server that accepts the
 * connection and never sends headers, with the AbortController set to this same 600_000:
 *
 *     elapsedMs 300894   name TypeError   message "fetch failed"
 *     cause.code UND_ERR_HEADERS_TIMEOUT  isAbortError false
 *
 * So the real ceiling is ~301s, and 23 cron routes declare `maxDuration = 300` -- which is exactly
 * the dead heat the paragraph above says was removed. It was not removed; it moved from the
 * platform's edge to our own HTTP client, where nothing named it. Raising this constant cannot fix
 * that: the fix would be to stop using `fetch` here, and the workflow deliberately runs with no
 * `npm ci`, so an undici `Agent` is not available to widen it.
 *
 * What IS fixed below is the consequence, which was the expensive half -- see `isTimeoutError`.
 */
const DEFAULT_TIMEOUT_MS = 600_000

/**
 * Is this error the request running out of time, rather than the connection failing?
 *
 * 🛑 `err.name === 'AbortError'` ALONE IS NOT THAT TEST, AND GETTING IT WRONG DOUBLE-RUNS AN
 * INGEST. An undici headers/body timeout arrives as `TypeError: fetch failed` carrying
 * `cause.code`, so the AbortError test says "not a timeout" and `callJob` takes its RETRY branch --
 * the one thing its own docblock says must never happen for a timeout.
 *
 * Observed in production on 2026-09-07, run 34122569411, with no deploy or outage anywhere near it:
 *
 *     12:38:58  /api/cron/import-schedules  300,007ms  499
 *     12:43:58  /api/cron/import-schedules  300,009ms  499   <- the wrongful retry
 *     12:48:58  step fails
 *
 * The first handler was still running server-side when the second was fired at it, which is the
 * concurrent double-ingest the docblock warns about. In the same window `/api/cron/legacy-import-drain`
 * went from its usual 460-1040ms to 90s.
 *
 * The shapes below are the MEASURED ones, not guessed: `UND_ERR_HEADERS_TIMEOUT` from the run
 * quoted above the constant, and `UND_ERR_BODY_TIMEOUT` is its sibling for a response whose body
 * stalls mid-stream -- same class, same correct answer, and cheaper to include than to rediscover.
 */
export function isTimeoutError(err) {
  if (err?.name === 'AbortError') return true
  const code = err?.cause?.code ?? err?.code
  return code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_BODY_TIMEOUT'
}

/**
 * A failed attempt is retried only if it failed within this long.
 *
 * 🛑 THE SEPTEMBER FIX CLASSIFIED THE WRONG CUT. `isTimeoutError` covers undici's ~300.9s headers
 * timeout, but that never gets to fire against the worker: Railway's edge closes a request after
 * 5 minutes with no data transferred (docs: networking/public-networking/specs-and-limits), and it
 * gets there ~0.9s first. The client then sees `TypeError: fetch failed` with
 * `cause.code UND_ERR_SOCKET "other side closed"` -- measured on Node 22.22 and 24.11 -- which is
 * a CONNECTION failure, so `callJob` retried it. Production, 2026-10-16:
 *
 *     03:10:02  /api/cron/import-schedules?riProfiles=1   499 at 300,008ms  "client has closed the request"
 *     03:15:02  the retry -- while the first handler ran on until 03:33
 *
 * sync_job_runs shows the same pair shape on ~30 slow-tier fires in one week (compute-projections,
 * import-players, the RI profile and TheSportsDB schedule passes, image sync, ...).
 *
 * So the retry decision no longer depends on recognising every way a long request can end. It
 * asks the question that actually matters -- could this request have reached a handler? -- and
 * elapsed time answers it: a refused connection or a deploy-swap 502 fails in seconds, while
 * anything that failed after half a minute was almost certainly running. Retrying THAT is the
 * concurrent double-ingest this file exists to prevent.
 */
const RETRY_WINDOW_MS = 30_000

/*
 * ── A JOB KILLED BY A WORKER DEPLOY IS RUN AGAIN ONCE ───────────────────────────────────────────
 *
 * The rule above is right for a request that outlived its connection and wrong for one whose
 * container was replaced: that handler is dead, and a daily job lost that way is lost for the day.
 * Production, 2026-12-23: a worker-release dispatched at 06:40 swapped containers at 07:00:51, 50 s
 * into `import-player-game-stats?multiSport=1`. The dispatcher got a 502, assumed the handler was
 * still running, and the NBA player form went a day without a rebuild.
 *
 * Two independent signs are required before a second run, because running one beside a live handler
 * is the double-ingest this file exists to prevent:
 *   1. the failure is a dead connection -- Railway's "Application failed to respond", or a dropped
 *      socket -- and not the edge's 5-minute cut, whose 502 says "upstream error"; and
 *   2. `/api/af-debug/sha` names a different deployment than it did before the job was sent.
 * No reading, or the same deployment, means no second run: exactly the old behaviour.
 */

/** The edge cuts a silent request at 300 s, and that handler lives on. Nothing this old is a kill. */
const EDGE_CUT_MS = 290_000

/** Wait after a swap before running again. Railway stops the last old container within seconds. */
const RERUN_SETTLE_MS = 15_000

/**
 * Jobs that leave a `running` row which outlives the killed handler. Run again sooner and they see
 * their own dead run, decline, and the day is lost anyway. `path` matches exactly when the query
 * selects a mode without the lock. A test compares these with the routes' own thresholds.
 */
export const RERUN_LOCKS = [
  { path: '/api/cron/import-player-game-stats', exact: true, holdMs: 10 * 60_000 },
  { path: '/api/cron/recompute-allfantasy-adp', exact: false, holdMs: 45 * 60_000 },
]

export function rerunDelayMs(jobPath, settleMs = RERUN_SETTLE_MS) {
  const lock = RERUN_LOCKS.find((l) => (l.exact ? jobPath === l.path : jobPath.split('?')[0] === l.path))
  return settleMs + (lock?.holdMs ?? 0)
}

/** An hourly job is due again within the hour, so a lost run heals itself. Anything rarer does not. */
export function rerunsAfterSwap(schedule) {
  return String(schedule).trim().split(/\s+/)[1] !== '*'
}

/** Sign 1: does this failure look like the process on the other end died? */
export function looksKilled(result) {
  if (result.ok || result.elapsedMs >= EDGE_CUT_MS) return false
  if (result.status === 502) return /Application failed to respond/i.test(result.body ?? '')
  return result.dropped === true
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** The deployment answering at `baseUrl`, or null when it cannot be read. Never throws. */
async function currentDeployment(baseUrl) {
  try {
    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/af-debug/sha`, {
      headers: { 'user-agent': 'allfantasy-cron-dispatch/1' },
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) return null
    const id = (await res.json())?.deploymentId
    return typeof id === 'string' && id ? id : null
  } catch {
    return null
  }
}

/** Sign 2. Asks a few times: mid-swap, an old replica or nobody at all may still answer. */
async function deploymentChanged(baseUrl, before, settleMs) {
  for (let ask = 0; ask < 12; ask += 1) {
    if (ask > 0) await sleep(settleMs / 3)
    const now = await currentDeployment(baseUrl)
    if (now && now !== before) return true
  }
  return false
}

function parseArgs(argv) {
  const args = {
    schedule: null,
    slot: null,
    catchup: false,
    path: null,
    all: false,
    dryRun: false,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    retryWindowMs: RETRY_WINDOW_MS,
    rerunSettleMs: RERUN_SETTLE_MS,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--schedule') args.schedule = argv[++i] ?? null
    else if (a === '--slot') args.slot = argv[++i] ?? null
    else if (a === '--catchup') args.catchup = true
    else if (a === '--path') args.path = argv[++i] ?? null
    else if (a === '--all') args.all = true
    else if (a === '--dry-run') args.dryRun = true
    else if (a === '--timeout') args.timeoutMs = Number(argv[++i]) || DEFAULT_TIMEOUT_MS
    else if (a === '--retry-window-ms') {
      const n = Number(argv[++i])
      args.retryWindowMs = Number.isFinite(n) && n >= 0 ? n : RETRY_WINDOW_MS
    } else if (a === '--rerun-settle-ms') {
      const n = Number(argv[++i])
      args.rerunSettleMs = Number.isFinite(n) && n >= 0 ? n : RERUN_SETTLE_MS
    }
  }
  return args
}

/**
 * `--path` selects a registered slow-tier job by its path, and a query string on it is SENT.
 *
 * It used to be stripped for matching and then dropped, so `--path /api/cron/compute-projections?sport=MLB`
 * fired the registered all-sports rotation instead -- which, on a day NFL leads, spends the whole
 * budget on NFL and never reaches MLB. The base path must still be a registered slow-tier job, so
 * this cannot reach a route the registry does not already list.
 *
 * ONE PATH, ONE REQUEST. A route registered under several schedules used to match once per
 * registration, and each match was rewritten to the path asked for: `import-schedules?odds=1` was
 * sent five times in a row. An exact match now selects only that job, so a bare path that is itself
 * a registered job no longer fires its `?mode=` siblings too. A bare path registered ONLY with modes
 * still selects each mode once.
 */
export function selectJobs(crons, args) {
  if (args.all) return classifyCrons(crons).slow
  if (args.path) {
    const [wanted, query] = args.path.split('?')
    const matched = classifyCrons(crons).slow.filter((c) => c.path.split('?')[0] === wanted)
    if (matched.length === 0) return []
    // Looked up in every tier: a slow route can have a fast mode (`?gameDay=1`), and only its own
    // entry has the schedule that `rerunsAfterSwap` should judge.
    const exact = crons.find((c) => c.path === args.path)
    if (exact) return [exact]
    return query ? matched.slice(0, 1).map((c) => ({ ...c, path: args.path })) : matched
  }
  if (args.schedule) return slowTierJobsForSchedule(crons, args.schedule)
  return []
}

/**
 * One job, with a single retry.
 *
 * RETRIES ON 5xx AND CONNECTION FAILURE ONLY -- never on timeout. A timeout means the request was
 * abandoned client-side, not that the server stopped: the handler is very likely still running and
 * still writing. Retrying would double-run an ingest and, for anything wrapped in withSyncJobRun,
 * leave a second row stuck in `running` -- which makes computeJobHealth report amber forever
 * because it checks runningTooLong before freshness and can never escalate to red.
 *
 * 4xx is not retried either: a 401 or 404 will not fix itself on a second attempt.
 *
 * AND A 5xx OR CONNECTION FAILURE IS RETRIED ONLY IF IT CAME FAST (within `retryWindowMs`). The
 * edge's own 5-minute cut arrives as a dropped socket, not a timeout -- see RETRY_WINDOW_MS.
 *
 * `workerReplaced`, when given, is asked about any failure that looks like a killed process. If it
 * says yes the result carries `killedBySwap` and there is no immediate retry, which could reach
 * another container about to stop: `main` runs the job again once the swap is over.
 */
async function callJob(baseUrl, secret, job, timeoutMs, retryWindowMs = RETRY_WINDOW_MS, workerReplaced = null) {
  const settle = async (result) =>
    workerReplaced && looksKilled(result) && (await workerReplaced())
      ? { ...result, killedBySwap: true, error: `${result.error.split(' (NOT retried')[0]} -- a deploy replaced the worker` }
      : result
  const url = `${baseUrl.replace(/\/+$/, '')}${job.path}`
  let lastError = null

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const startedAt = Date.now()
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: { authorization: `Bearer ${secret}`, 'user-agent': 'allfantasy-cron-dispatch/1' },
        signal: controller.signal,
      })
      const elapsedMs = Date.now() - startedAt
      // Echo the body. `curl --fail --silent` used to discard it here, which left every failure in
      // the workflow log undiagnosable.
      const body = (await res.text().catch(() => '')).slice(0, 1500)

      if (res.ok) return { ok: true, status: res.status, elapsedMs, body, attempt }
      if (res.status >= 500 && attempt === 1 && elapsedMs > retryWindowMs) {
        return await settle({
          ok: false, status: res.status, elapsedMs, body, attempt,
          error: `HTTP ${res.status} after ${elapsedMs}ms (NOT retried -- a request that ran this long reached its handler)`,
        })
      }
      const failure = await settle({
        ok: false, status: res.status, elapsedMs, body, attempt, error: `HTTP ${res.status}`,
      })
      if (res.status >= 500 && attempt === 1 && !failure.killedBySwap) {
        lastError = failure.error
        continue
      }
      return failure
    } catch (err) {
      const elapsedMs = Date.now() - startedAt
      if (isTimeoutError(err)) {
        // Report the elapsed time, never `timeoutMs`. The undici ceiling fires at ~301s while
        // `timeoutMs` says 600000, and a message quoting the budget rather than the clock is how
        // this stayed invisible: the run reads "timed out after 600000ms" at the 300s mark.
        const cause = err?.cause?.code ?? err?.code
        return {
          ok: false, status: null, elapsedMs, body: '', attempt,
          error:
            `timed out after ${elapsedMs}ms` +
            (cause ? ` (${cause})` : '') +
            ' (NOT retried -- the handler is probably still running)',
        }
      }
      lastError = err?.message ?? String(err)
      if (attempt === 1 && elapsedMs > retryWindowMs) {
        const cause = err?.cause?.code ?? err?.code
        return await settle({
          ok: false, status: null, elapsedMs, body: '', attempt, dropped: true,
          error:
            `${lastError}${cause ? ` (${cause})` : ''} after ${elapsedMs}ms` +
            ' (NOT retried -- a request that ran this long reached its handler)',
        })
      }
      const failure = await settle({
        ok: false, status: null, elapsedMs, body: '', attempt, dropped: true, error: lastError,
      })
      if (attempt === 1 && !failure.killedBySwap) continue
      return failure
    } finally {
      clearTimeout(timer)
    }
  }
  return { ok: false, status: null, elapsedMs: 0, body: '', attempt: 2, error: lastError ?? 'unknown' }
}

/**
 * How long a claimed job's request gets to leave this process before a SIGTERM may end it. Well
 * inside the scheduler's own 10s grace.
 */
const FLUSH_MS = 3_000

/**
 * Claims jobs for one firing. `take` answers 'send', 'skip' or 'wait'.
 *
 * CLAIMED MUST MEAN SENT, or a restart would skip a job nobody sent. The scheduler stops this
 * process with SIGTERM, so from asking for a claim until the job's request has left, that signal is
 * held. At any other time it ends the process at once.
 */
function slotClaims(baseUrl, secret, { slot, catchup }) {
  const owner = randomUUID()
  let stopping = false
  /** Infinity while a claim is being asked for; then until its job's request has left. */
  let holdUntil = 0
  const stop = () => {
    stopping = true
    if (holdUntil !== Infinity) setTimeout(() => process.exit(143), Math.max(0, holdUntil - Date.now()))
  }
  process.on('SIGTERM', stop)
  const ask = (job) => claimJob(baseUrl, secret, { path: job.path, slot, owner, catchup, kind: catchupKind(job.schedule) })

  return {
    async take(job) {
      // The last job answered while the signal was held. Do not claim one there is no time to send.
      if (stopping) process.exit(143)
      holdUntil = Infinity
      const answer = await ask(job)
      holdUntil = answer === 'claimed' ? Date.now() + FLUSH_MS : 0
      if (stopping) {
        // Not claimed: the next scheduler can still find it.
        if (answer !== 'claimed') process.exit(143)
        stop()
      }
      if (answer === 'claimed' || (answer === 'unreadable' && !catchup)) return { action: 'send', recorded: answer === 'claimed' }
      if (answer === 'unreadable') return { action: 'wait' }
      return { action: 'skip', why: answer === 'no-record' ? 'due before sent jobs were recorded' : 'already sent' }
    },
    /** The job went out unrecorded because the record could not be reached. It may be reachable now. */
    async recordLate(job) {
      if ((await ask(job)) === 'unreadable') console.log(`   could not record ${job.path} as sent for ${slot}`)
    },
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const baseUrl = process.env.APP_URL?.trim()
  const secret = process.env.CRON_SECRET?.trim()

  const crons = readVercelCrons()
  const jobs = selectJobs(crons, args)

  if (jobs.length === 0) {
    const label = args.all ? 'all' : (args.schedule ?? args.path ?? '(nothing selected)')
    // Not a failure. A schedule listed in the workflow whose last job was removed from vercel.json
    // should go quiet, not turn red every hour until someone edits the YAML.
    console.log(`No slow-tier jobs match ${JSON.stringify(label)} -- nothing to do.`)
    return 0
  }

  console.log(`Selected ${jobs.length} slow-tier job(s):`)
  for (const j of jobs) console.log(`  ${j.schedule.padEnd(14)} ${j.path}`)
  console.log()

  if (args.dryRun) {
    console.log('--dry-run: no requests sent.')
    return 0
  }
  if (!baseUrl || !secret) {
    const missing = [!baseUrl && 'APP_URL', !secret && 'CRON_SECRET'].filter(Boolean).join(' and ')
    console.log(`::notice::${missing} not set -- skipping. Configure them to enable the slow tier.`)
    return 0
  }

  const claims = args.slot ? slotClaims(baseUrl, secret, args) : null
  const results = []
  // Sequential on purpose. These are ingest jobs against one Postgres, and the unbounded
  // per-league fan-out shape already took production to an OOM (53200) once.
  const run = async (job, workerReplaced) => {
    process.stdout.write(`-> ${job.path} ... `)
    const r = await callJob(baseUrl, secret, job, args.timeoutMs, args.retryWindowMs, workerReplaced)
    console.log(r.ok ? `OK ${r.status} (${r.elapsedMs}ms)` : `FAIL ${r.error} (${r.elapsedMs}ms)`)
    if (r.body) console.log(`   ${r.body.replace(/\n/g, '\n   ')}`)
    return { job, ...r, endedAt: Date.now() }
  }

  let unreadable = false
  for (const job of jobs) {
    const before = rerunsAfterSwap(job.schedule) ? await currentDeployment(baseUrl) : null
    // Claimed last, so nothing slow sits between a claim and its request.
    const claim = claims && catchupKind(job.schedule) ? await claims.take(job) : null
    if (claim?.action === 'wait') {
      console.log(`${job.path} -- cannot tell whether it was sent for ${args.slot}; not sending it.`)
      // Not a return: a job already sent and killed by a worker deploy still needs its second run.
      unreadable = true
      break
    }
    if (claim?.action === 'skip') {
      console.log(`${job.path} -- ${claim.why} (${args.slot}); not sending it.`)
      continue
    }
    results.push(await run(job, before && (() => deploymentChanged(baseUrl, before, args.rerunSettleMs))))
    if (claim && !claim.recorded) await claims.recordLate(job)
  }

  // Last, so a job waiting out its own lock does not hold up the ones after it. One more run each:
  // no `workerReplaced` is passed, so a second swap is reported as a failure and not chased.
  const killed = results
    .map((r, i) => ({ i, job: r.job, at: r.endedAt + rerunDelayMs(r.job.path, args.rerunSettleMs), killed: r.killedBySwap }))
    .filter((r) => r.killed)
    .sort((a, b) => a.at - b.at)
  for (const { i, job, at } of killed) {
    const wait = Math.max(0, at - Date.now())
    console.log(`\nA worker deploy killed ${job.path}. Running it again in ${Math.round(wait / 1000)}s.`)
    await sleep(wait)
    // No new claim: this is the same firing, already claimed by this process.
    results[i] = await run(job, null)
  }
  if (unreadable) return RECORD_UNREADABLE

  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} succeeded.`)
  if (failed.length > 0) {
    console.log('\nFailed:')
    for (const f of failed) console.log(`  ${f.job.path} -- ${f.error}`)
    return 1
  }
  return 0
}

/**
 * ⚠ ONLY RUN WHEN EXECUTED DIRECTLY, for the reason `scripts/cron-fast-tier-loop.mjs` already
 * records against its own copy of this guard: without it, merely IMPORTING this module fires every
 * selected cron -- at production, if APP_URL and CRON_SECRET happen to be in the environment. That
 * is what makes `isTimeoutError` testable at all.
 */
const invokedDirectly =
  process.argv[1] != null &&
  path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1])

if (invokedDirectly) {
  main()
    // Let pending fetch and stdio handles close before Node exits. Forced exit
    // during an HTTP retry can abort Windows libuv instead of returning 1.
    .then((code) => { process.exitCode = code })
    .catch((err) => {
      // Never interpolate the secret into output. It is only ever a header value above.
      console.error(`cron-dispatch crashed: ${err?.message ?? err}`)
      process.exitCode = 1
    })
}
