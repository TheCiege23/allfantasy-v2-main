/**
 * Deploy the tested `main` to Railway's `allfantasy-v2-main`, one build at a time.
 * Run by .github/workflows/railway-deploy.yml — its header says WHY (2026-10-06).
 *
 * Steps: wait QUIET_SECONDS for more merges → wait until no build of this service is in flight →
 * deploy VERIFIED_SHA (latest main for standalone callers) → follow that deployment to its end. Exit 0 only when it is
 * live, so a failed build is a red run. Then, with SLOW_MACHINE_CHECK, release the same commit again if it landed on a
 * slow machine (leaveSlowMachine says why and how).
 *
 * Env: RAILWAY_TOKEN — a PROJECT token scoped to the production environment, sent in the
 * `Project-Access-Token` header and never printed. PROJECT_ID, ENVIRONMENT_ID, SERVICE_ID. Actions supplies VERIFIED_SHA. Standalone callers may use REPO_URL.
 * Optional: QUIET_SECONDS (180), POLL_SECONDS (30), WAIT_IDLE_SECONDS (2700), WAIT_BUILD_SECONDS
 * (2700), DEPLOY_SHA (deploy this commit instead of the newest main), RAILWAY_API, SKIP_IF_LIVE
 * (`1`: start no build when the service already serves this commit or a newer one that contains it;
 * the workflow sets it for runs started by a push, never for a manual run or with DEPLOY_SHA),
 * GITHUB_TOKEN (read-only, for GitHub's compare API: "does the live commit contain this one?"),
 * SLOW_MACHINE_CHECK (`1`: on; a recovery run never does it), SLOW_WARM_UP_MS (4500).
 *
 * ⚠ THE API REPORTS FAILURE IN AN `errors` ARRAY, OFTEN WITH HTTP 200 — an authorization denial is
 * a 200 (docs.railway.com/integrations/api). Every call checks `errors`; the status code alone is
 * never trusted.
 *
 * No dependencies: global fetch, and git for `ls-remote`. Pure core with injected I/O, so
 * __tests__/railway-batched-deploy.test.ts drives it against a fake API.
 */

import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const DEFAULT_API = 'https://backboard.railway.com/graphql/v2'
/** Deployment statuses that mean a build of this service is still in progress. */
export const IN_FLIGHT = new Set(['BUILDING', 'DEPLOYING', 'QUEUED', 'INITIALIZING', 'WAITING'])

export class DeployError extends Error {}

/** One GraphQL request. Throws on a transport failure, a non-JSON body, or an `errors` array. */
export async function gql(fetchImpl, { api, token }, query, variables) {
  let res
  try {
    res = await fetchImpl(api, {
      method: 'POST',
      headers: { 'Project-Access-Token': token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(30_000),
    })
  } catch (e) {
    throw new DeployError(`Railway API request failed (network): ${e?.message ?? e}`)
  }
  let json
  try {
    json = await res.json()
  } catch {
    throw new DeployError(`Railway API returned a non-JSON response (HTTP ${res.status})`)
  }
  const errors = Array.isArray(json?.errors) ? json.errors : []
  if (errors.length) {
    const what = errors.map((e) => `${e?.message ?? 'error'}${e?.extensions?.code ? ` [${e.extensions.code}]` : ''}`).join('; ')
    throw new DeployError(`Railway API error: ${what}`)
  }
  if (!res.ok) throw new DeployError(`Railway API HTTP ${res.status}`)
  return json.data
}

export async function inFlightCount(fetchImpl, conn, ids) {
  const data = await gql(
    fetchImpl,
    conn,
    'query($input: DeploymentListInput!) { deployments(input: $input, first: 10) { edges { node { id status } } } }',
    { input: { projectId: ids.projectId, serviceId: ids.serviceId, environmentId: ids.environmentId } },
  )
  const edges = data?.deployments?.edges
  if (!Array.isArray(edges)) throw new DeployError('Railway API: deployments list missing from the response')
  return edges.filter((e) => IN_FLIGHT.has(e?.node?.status)).length
}

/**
 * The commit the service is serving: the newest deployment that reached SUCCESS. Null when the list
 * does not say (no SUCCESS in it, or no commit recorded on that deployment).
 */
export async function liveCommit(fetchImpl, conn, ids) {
  const data = await gql(
    fetchImpl,
    conn,
    'query($input: DeploymentListInput!) { deployments(input: $input, first: 10) { edges { node { id status meta } } } }',
    { input: { projectId: ids.projectId, serviceId: ids.serviceId, environmentId: ids.environmentId } },
  )
  const edges = data?.deployments?.edges
  if (!Array.isArray(edges)) return null
  const sha = edges.find((e) => e?.node?.status === 'SUCCESS')?.node?.meta?.commitHash
  return typeof sha === 'string' && /^[0-9a-f]{40}$/.test(sha) ? sha : null
}

export async function deploymentStatus(fetchImpl, conn, id) {
  const data = await gql(fetchImpl, conn, 'query($id: String!) { deployment(id: $id) { id status } }', { id })
  const status = data?.deployment?.status
  if (!status) throw new DeployError(`Railway API: no status for deployment ${id}`)
  return status
}

export async function triggerDeploy(fetchImpl, conn, ids, sha) {
  const data = await gql(
    fetchImpl,
    conn,
    'mutation($s: String!, $e: String!, $c: String!) { serviceInstanceDeployV2(serviceId: $s, environmentId: $e, commitSha: $c) }',
    { s: ids.serviceId, e: ids.environmentId, c: sha },
  )
  const id = data?.serviceInstanceDeployV2
  if (!id || typeof id !== 'string') throw new DeployError('Railway returned no deployment id')
  return id
}

/**
 * A warm-up this long means the release landed on a slow machine.
 *
 * Before a release takes its first visitor it always does the same work (lib/http/startupRehearsal.ts) and logs how
 * long that took, so the time measures the machine, not the code. 71 releases from 2026-12-27 to 2027-01-01: 56 took
 * 2.1-4.3 s and 15 took 4.6-9.0 s, and pages stayed slow on those until the next release. The same home page code took
 * 8.6-13.7 s a visit on one machine and 2.4-3.4 s on another, minutes apart.
 */
export const SLOW_WARM_UP_MS = 4500
/** Extra releases at most. After those 15, the next release was quick 10 times, and one of the next two 13 times. */
const MAX_MOVES = 2
/** A move still building after this is cancelled: Railway did not reuse the finished build, or the build hangs. */
const MOVE_BUILD_SECONDS = 600
/** One move is followed for this long, then left to finish by itself. */
const MOVE_TOTAL_SECONDS = 1200
const STILL_BUILDING = new Set(['BUILDING', 'QUEUED', 'INITIALIZING', 'WAITING'])

/** The slowest warm-up in these log lines, in ms. Null when there is none to trust: a failed step times the failure. */
export function slowestWarmUp(logs) {
  const times = (Array.isArray(logs) ? logs : []).flatMap((line) => {
    const m = /\[startup-rehearsal\] ready after (\d+)ms: (.*)/s.exec(String(line?.message ?? ''))
    return m && !/ failed \(/.test(m[2]) ? [Number(m[1])] : []
  })
  return times.length ? Math.max(...times) : null
}

async function readWarmUp(fetchImpl, conn, id) {
  const data = await gql(
    fetchImpl,
    conn,
    'query($id: String!, $filter: String, $limit: Int) { deploymentLogs(deploymentId: $id, filter: $filter, limit: $limit) { message } }',
    { id, filter: '"[startup-rehearsal]"', limit: 20 },
  )
  return slowestWarmUp(data?.deploymentLogs)
}

/** True only when `id` is the release being served and no other deployment has started. */
async function isServingAlone(fetchImpl, conn, ids, id) {
  const data = await gql(
    fetchImpl,
    conn,
    'query($input: DeploymentListInput!) { deployments(input: $input, first: 10) { edges { node { id status } } } }',
    { input: { projectId: ids.projectId, serviceId: ids.serviceId, environmentId: ids.environmentId } },
  )
  const nodes = (data?.deployments?.edges ?? []).map((e) => e?.node)
  return !nodes.some((n) => IN_FLIGHT.has(n?.status)) && nodes.find((n) => n?.status === 'SUCCESS')?.id === id
}

/**
 * After a release: if it landed on a slow machine, release the same commit again, which usually lands on another one.
 *
 * HOW. The normal deploy call, never Railway's own "redeploy": railway-release-audit.mjs rightly flags that as a
 * snapshot nobody reviewed. Railway can reuse the build it just finished (3.5 min from start to live on 2026-12-31) but
 * does not promise to, so a move that turns into a full build is cancelled and no later merge waits 20 min for it.
 *
 * SAFE BY CONSTRUCTION. The release is already live when this starts, and Railway keeps it serving until the next one
 * passes its health check. So nothing in here fails the run, with one exception: a move that failed AND left the site
 * without the release it had. It does nothing when the warm-up cannot be read, and never deploys over a deployment
 * somebody else has started.
 *
 * Returns { warmUps, deploymentId, note }: every warm-up read (ms), the release now live, and why it stopped.
 */
async function leaveSlowMachine({ fetchImpl, conn, ids, sleep, now, log, pollSeconds, slowMs, sha, deploymentId }) {
  const warmUps = []
  let current = deploymentId
  const stop = (note) => {
    log(note)
    return { warmUps, deploymentId: current, note }
  }
  /** The value, or null when Railway did not answer. */
  const ask = async (read) => {
    try {
      return await read()
    } catch (e) {
      log(`Machine check: ${e?.message ?? e}`)
      return null
    }
  }

  for (;;) {
    // The line is written just before the release goes live, but logs can arrive a little later.
    let ms = null
    for (let i = 0; i < 6 && ms === null; i++) {
      if (i) await sleep(10_000)
      ms = await ask(() => readWarmUp(fetchImpl, conn, current))
    }
    if (ms === null) return stop('Could not read how fast this machine is, so the release stays where it is')
    warmUps.push(ms)
    if (ms < slowMs) return stop('This machine is quick enough')
    if (warmUps.length > MAX_MOVES) return stop(`Still a slow machine after ${MAX_MOVES} moves, so the release stays where it is`)
    if ((await ask(() => isServingAlone(fetchImpl, conn, ids, current))) !== true) {
      return stop('Not moving: another deployment has started, or Railway did not answer')
    }

    const next = await ask(() => triggerDeploy(fetchImpl, conn, ids, sha))
    if (!next) return stop('Not moved: Railway did not start another release')
    log(`Slow machine (warm-up ${ms} ms): releasing ${sha.slice(0, 9)} again → Railway deployment ${next}`)

    const startedAt = now()
    const waited = () => (now() - startedAt) / 1000
    let status = null
    let cancelled = false
    while (waited() <= MOVE_TOTAL_SECONDS) {
      status = (await ask(() => deploymentStatus(fetchImpl, conn, next))) ?? status
      if (status && !IN_FLIGHT.has(status)) break
      if (!cancelled && STILL_BUILDING.has(status) && waited() > MOVE_BUILD_SECONDS) {
        cancelled = true
        log('Railway is building this from scratch, so cancelling it')
        await ask(() => gql(fetchImpl, conn, 'mutation($id: String!) { deploymentCancel(id: $id) }', { id: next }))
      }
      await sleep(pollSeconds * 1000)
    }

    if (status === 'SUCCESS') {
      current = next
      continue
    }
    if (status === 'FAILED' || status === 'CRASHED') {
      let before = null
      for (let i = 0; i < 3 && before === null; i++) {
        if (i) await sleep(10_000)
        before = await ask(() => deploymentStatus(fetchImpl, conn, current))
      }
      if (before !== 'SUCCESS') {
        throw new DeployError(`Moving off a slow machine ended ${status}, and release ${current} is ${before ?? 'unreadable'}. Check the site.`)
      }
      return stop(`The move ended ${status}, so the release before it is still live`)
    }
    if (cancelled) return stop('The move needed a full build, so it was cancelled')
    return stop(`The move was not followed to its end (last seen: ${status ?? 'no answer'})`)
  }
}

/** The newest commit on main, read at deploy time. */
export function readMainSha(repoUrl, exec = execFileSync) {
  const out = String(exec('git', ['ls-remote', repoUrl, 'refs/heads/main'], { encoding: 'utf8', timeout: 30_000 }))
  return out.split(/\s+/)[0] ?? ''
}

/**
 * Does `live` contain `sha`? True only on a clear yes; anything else is "could not tell" or "no".
 *
 * Loaded at run time on purpose. A queued run uses the workflow file of its own push but checks out
 * the newest main, so its sparse checkout can lack this file. That must mean "could not tell", not a
 * run that dies before it deploys.
 */
async function liveContains(sha, live) {
  const { servedContains } = await import('./deploy-verify-wait.mjs')
  return servedContains(sha, live)
}

/** The run's result as one line for the job summary. */
export function describeOutcome(r) {
  const sha = `\`${r.sha.slice(0, 9)}\``
  if (r.outcome === 'live') return `✅ Live: ${sha} (Railway deployment \`${r.deploymentId}\`) after ${r.minutes} min of build`
  if (r.outcome === 'already-live') return `✅ Already live: ${sha} — an earlier run deployed it, no build started`
  if (r.outcome === 'superseded') return `✅ Newer commit already live: \`${r.liveSha.slice(0, 9)}\` contains ${sha} — no build started`
  return `⚠ Deployment \`${r.deploymentId}\` ended ${r.outcome.toUpperCase()} (superseded or skipped)`
}

/** What the machine check found, as one line for the job summary. Null when it did not run or could read nothing. */
export function describeMachine(r) {
  const warmUps = r.machine?.warmUps ?? []
  if (!warmUps.length) return null
  const s = (ms) => `${(ms / 1000).toFixed(1)} s`
  const moves = warmUps.slice(1).map((ms) => ` → released again: ${s(ms)}`).join('')
  return `Machine warm-up ${s(warmUps[0])}${moves}. ${r.machine.note}.`
}

/**
 * The whole run. Returns { outcome, sha, deploymentId, minutes } and, when the machine check ran, `machine`;
 * throws DeployError on anything that must turn the run red.
 */
export async function runBatchedDeploy(opts) {
  const {
    fetchImpl = globalThis.fetch,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    now = () => Date.now(),
    log = (m) => console.log(m),
    readSha = () => readMainSha(opts.repoUrl),
    quietSeconds = 180,
    pollSeconds = 30,
    waitIdleSeconds = 2700,
    waitBuildSeconds = 2700,
    verifiedSha,
    deploySha = '',
    skipIfLive = false,
    contains = liveContains,
    slowMs = 0,
  } = opts
  const conn = { api: opts.api || DEFAULT_API, token: opts.token }
  const ids = { projectId: opts.projectId, environmentId: opts.environmentId, serviceId: opts.serviceId }
  for (const [k, v] of Object.entries({ token: conn.token, ...ids })) {
    if (!v) throw new DeployError(`${k} is not set`)
  }

  // 1. Quiet window: merges that land meanwhile ride along in this deploy.
  if (quietSeconds > 0) {
    log(`Waiting ${quietSeconds}s for more merges to land…`)
    await sleep(quietSeconds * 1000)
  }

  // 2. Never start a second build while one is in flight — overlapping builds share one builder
  //    machine and slow each other down (2026-10-06: a 6-min compile became 21.6).
  const idleStart = now()
  for (;;) {
    const busy = await inFlightCount(fetchImpl, conn, ids)
    if (busy === 0) break
    if (now() - idleStart > waitIdleSeconds * 1000) {
      throw new DeployError(`A build has been in flight for over ${Math.round(waitIdleSeconds / 60)} min — not starting another. Check Railway.`)
    }
    log(`${busy} deployment(s) still in flight — waiting ${pollSeconds}s`)
    await sleep(pollSeconds * 1000)
  }

  // 3. Never re-resolve main after the workflow has tested a specific commit.
  const sha = String(verifiedSha ?? (deploySha || readSha())).trim()
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new DeployError(`Could not read the main commit (got '${sha}')`)

  // 3b. A run is queued by one push but deploys the newest main, so the run before it has often
  //     deployed this very commit already. Measured 2026-11-25: 976895ad17 was built by the 04:52 run
  //     and again by the 05:00 run, a second full build of identical code. Skipped only when the
  //     service is known to be serving this commit: an unreadable answer deploys, as before.
  if (skipIfLive && !deploySha) {
    let live = null
    try {
      live = await liveCommit(fetchImpl, conn, ids)
    } catch (e) {
      log(`Could not read the live commit (${e?.message ?? e}) — deploying`)
    }
    if (live === sha) {
      log(`${sha.slice(0, 9)} is already live — no build started`)
      return { outcome: 'already-live', sha, deploymentId: null, minutes: 0 }
    }

    // 3c. Never put an older commit over a newer live one. On 2026-12-24 a deployment started
    //     outside this workflow landed fd619931b during the wait above, and this run then replaced
    //     it with its parent. Skipping strands no merge: a later merge has its own queued run, which
    //     checks out the newest main. Only a clear yes skips. It is asked twice because one lost
    //     request would roll production back.
    if (live) {
      let newer = null
      for (let attempt = 1; attempt <= 2 && typeof newer !== 'boolean'; attempt++) {
        if (attempt > 1) await sleep(5_000)
        try {
          newer = await contains(sha, live)
        } catch (e) {
          log(`Ancestry check failed (${e?.message ?? e})`)
        }
      }
      if (newer === true) {
        log(`${live.slice(0, 9)} is already live and contains ${sha.slice(0, 9)} — no build started`)
        return { outcome: 'superseded', sha, liveSha: live, deploymentId: null, minutes: 0 }
      }
      if (newer !== false) log(`Could not tell whether ${live.slice(0, 9)} contains ${sha.slice(0, 9)} — deploying`)
    }
  }

  // Recheck the operator-selected deployment after any wait for idle.
  await opts.beforeDeploy?.()
  const deploymentId = await triggerDeploy(fetchImpl, conn, ids, sha)
  log(`Deploying ${sha.slice(0, 9)} → Railway deployment ${deploymentId}`)

  // 4. Follow it to the end: a failed build is a red run, and the next queued run starts only
  //    after this build has finished.
  const buildStart = now()
  for (;;) {
    const status = await deploymentStatus(fetchImpl, conn, deploymentId)
    const minutes = Math.round((now() - buildStart) / 60000)
    if (status === 'SUCCESS') {
      if (!(slowMs > 0)) return { outcome: 'live', sha, deploymentId, minutes }
      // 5. It is live. Is it on a slow machine?
      const machine = await leaveSlowMachine({ fetchImpl, conn, ids, sleep, now, log, pollSeconds, slowMs, sha, deploymentId })
      return { outcome: 'live', sha, deploymentId: machine.deploymentId, minutes, machine }
    }
    if (status === 'FAILED' || status === 'CRASHED') throw new DeployError(`Railway deployment ${deploymentId} ended ${status}`)
    if (status === 'REMOVED' || status === 'SKIPPED') return { outcome: status.toLowerCase(), sha, deploymentId, minutes }
    if (now() - buildStart > waitBuildSeconds * 1000) {
      throw new DeployError(`Deployment ${deploymentId} still ${status} after ${Math.round(waitBuildSeconds / 60)} min`)
    }
    log(`Deployment ${deploymentId}: ${status}`)
    await sleep(pollSeconds * 1000)
  }
}

function num(v, d) {
  const n = Number(v)
  return v !== undefined && v !== '' && Number.isFinite(n) && n >= 0 ? n : d
}

async function main() {
  const env = process.env
  const summary = (line) => {
    console.log(line)
    if (env.GITHUB_STEP_SUMMARY) {
      try {
        appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`)
      } catch {}
    }
  }
  try {
    const r = await runBatchedDeploy({
      beforeDeploy: env.RECOVERY_ID ? () => execFileSync(process.execPath,
        ['scripts/railway-release-audit.mjs', 'before'], { stdio: 'inherit' }) : undefined,
      token: env.RAILWAY_TOKEN,
      projectId: env.PROJECT_ID,
      environmentId: env.ENVIRONMENT_ID,
      serviceId: env.SERVICE_ID,
      repoUrl: env.REPO_URL,
      api: env.RAILWAY_API,
      quietSeconds: num(env.QUIET_SECONDS, 180),
      pollSeconds: num(env.POLL_SECONDS, 30),
      waitIdleSeconds: num(env.WAIT_IDLE_SECONDS, 2700),
      waitBuildSeconds: num(env.WAIT_BUILD_SECONDS, 2700),
      verifiedSha: env.GITHUB_ACTIONS ? env.VERIFIED_SHA ?? '' : env.VERIFIED_SHA,
      deploySha: env.DEPLOY_SHA,
      skipIfLive: env.SKIP_IF_LIVE === '1',
      // A recovery then audits the exact release it made, so that one is left alone.
      slowMs: env.SLOW_MACHINE_CHECK === '1' && !env.RECOVERY_ID ? num(env.SLOW_WARM_UP_MS, SLOW_WARM_UP_MS) : 0,
    })
    if (env.RECOVERY_ID) {
      if (r.outcome !== 'live') throw new DeployError('Recovery did not complete.')
      execFileSync(process.execPath, ['scripts/railway-release-audit.mjs', 'after'], {
        stdio: 'inherit', env: { ...env, RELEASE_ID: r.deploymentId },
      })
    }
    summary(describeOutcome(r))
    const machine = describeMachine(r)
    if (machine) summary(machine)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.log(`::error::${msg}`)
    summary(`❌ ${msg}`)
    process.exitCode = 1
  }
}

// Run only when executed directly, never when imported by the test.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
