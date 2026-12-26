/**
 * Load the home page's code BEFORE a new container takes over, not on its first visitor.
 *
 * Next loads a route's code on the first request for it (`preloadEntriesOnStart` is off on purpose: loading
 * every route held ~3.5 GB of the 8 GB cap). So the first home page after a deploy also paid for loading
 * `/core` and the dozen small routes its browser calls. Measured 2026-12-26: 5 of 5 first large home loads
 * after a deploy took 11-21 s, against 3-7 s otherwise, with a deploy about every half hour.
 *
 * HOW. Railway keeps the old container serving until the new one's `/api/health` answers 200, and asks from
 * its own hostname. The first such request starts the rehearsal below, and health is not reported until it
 * finishes. Nobody waits: visitors are still on the old container.
 *
 * SAFE BY CONSTRUCTION
 * - SIGNED OUT, GET only, no cookie. It is what an anonymous visitor could request, so it reads nobody's
 *   data. A POST-only route answers 405, which loads its code and runs none of it.
 * - FAILS OPEN. A failing or hanging step is logged and skipped, and past MAX_MS health is reported anyway:
 *   a slow first page is better than a deploy that cannot finish.
 * - Only Railway's health check starts it. Every other caller of `/api/health` is answered as before, and a
 *   container restarted after a crash (no health check, live traffic at once) is not given extra work.
 *
 * Off switch: AF_STARTUP_REHEARSAL=0.
 */
import { request } from 'node:http'
import { INTERNAL_HOP_HEADER, signInternalHop } from '@/lib/http/internalHop'
import { ORIGIN_AUTH_HEADER } from '@/lib/http/originLock'
import { getPublicSiteHostname } from '@/lib/site-public-origin'

/** https://docs.railway.com/deployments/healthchecks — the Host header of every health check. */
export const RAILWAY_HEALTHCHECK_HOST = 'healthcheck.railway.app'

/** The home page first (by far the most code), then what its browser calls while it loads. */
export const REHEARSAL_PATHS = [
  '/core',
  '/api/auth/session',
  '/api/auth/confirm-age',
  '/api/geo/check',
  '/api/user/profile',
  '/api/user/time-context',
  '/api/user/notifications',
  '/api/subscription/entitlements',
  '/api/core/league-view',
  '/api/core/league-version',
  '/api/core/league-progress',
  '/api/core/rail-scores',
  '/api/core/players/refresh-lineups',
  '/api/idp/players',
] as const

/** One health check waits this long, then answers "not yet" and Railway asks again. */
const HOLD_MS = 5_000
/** Past this the container is reported healthy whatever the rehearsal is doing. Railway allows 300 s. */
const MAX_MS = 45_000
const STEP_TIMEOUT_MS = 20_000

type Env = Record<string, string | undefined>
type Step = { name: string; run: () => Promise<string | number> }

export function rehearsalApplies(host: string | null, env: Env = process.env): boolean {
  if (env.AF_STARTUP_REHEARSAL?.trim() === '0') return false
  if (host?.trim().toLowerCase().replace(/:\d+$/, '') !== RAILWAY_HEALTHCHECK_HOST) return false
  // The cron service runs this same image and serves nobody a home page.
  return !/worker/i.test(env.RAILWAY_SERVICE_NAME ?? '')
}

/** A signed-out GET to this same container. Never leaves the machine, so the origin secret does not either. */
async function visit(path: string, env: Env): Promise<number> {
  const headers: Record<string, string> = {
    host: getPublicSiteHostname(),
    'x-forwarded-proto': 'https',
    'user-agent': 'af-startup-rehearsal',
  }
  const originSecret = env.CF_ORIGIN_AUTH_SECRET?.trim()
  if (originSecret) headers[ORIGIN_AUTH_HEADER] = originSecret
  const hop = await signInternalHop('GET', path)
  if (hop) headers[INTERNAL_HOP_HEADER] = hop
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port: Number(env.PORT) || 8080, path, headers, agent: false, timeout: STEP_TIMEOUT_MS },
      (res) => {
        // The body must be read to the end: the page streams, and its cards load their code as they render.
        res.resume()
        res.on('end', () => resolve(res.statusCode ?? 0))
        res.on('error', reject)
      },
    )
    req.on('timeout', () => req.destroy(new Error('timed out')))
    req.on('error', reject)
    req.end()
  })
}

function rehearsalSteps(env: Env): Step[] {
  return [
    ...REHEARSAL_PATHS.map((path) => ({ name: path, run: () => visit(path, env) })),
    {
      // Trade grades price against ~42 MB of history, parsed once per process by whoever asks first.
      name: 'trade value history',
      run: async () => {
        const { getDataInfo } = await import('@/lib/historical-values')
        getDataInfo()
        return 'ok'
      },
    },
  ]
}

/** Every step, one at a time: they all want the one JavaScript thread. Never rejects. */
async function rehearse(steps: Step[], givenUp: () => boolean): Promise<void> {
  const startedAt = Date.now()
  const report: string[] = []
  for (const step of steps) {
    if (givenUp()) break
    const at = Date.now()
    const outcome = await step.run().catch((err: unknown) => `failed (${err instanceof Error ? err.message.slice(0, 80) : 'error'})`)
    report.push(`${step.name} ${outcome} ${Date.now() - at}ms`)
  }
  const skipped = steps.length - report.length
  console.log(`[startup-rehearsal] ${skipped ? `gave up with ${skipped} step(s) left` : 'ready'} after ${Date.now() - startedAt}ms: ${report.join(', ')}`)
}

/** `ready()` starts the rehearsal on its first call and says whether the container may be reported healthy. */
export function createRehearsalGate(options: { steps: Step[]; holdMs?: number; maxMs?: number; now?: () => number }) {
  const { steps, holdMs = HOLD_MS, maxMs = MAX_MS, now = Date.now } = options
  let startedAt: number | null = null
  let finished: Promise<void> | null = null
  let done = false
  const expired = () => startedAt !== null && now() - startedAt >= maxMs
  return {
    async ready(): Promise<boolean> {
      if (done) return true
      if (!finished) {
        startedAt = now()
        finished = rehearse(steps, expired).finally(() => { done = true })
      }
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([finished, new Promise<void>((resolve) => { timer = setTimeout(resolve, holdMs) })])
      clearTimeout(timer)
      return done || expired()
    },
  }
}

let gate: ReturnType<typeof createRehearsalGate> | null = null

/** For `/api/health`: false only while Railway's health check should be told "not yet". */
export async function readyForTraffic(host: string | null, env: Env = process.env): Promise<boolean> {
  if (!rehearsalApplies(host, env)) return true
  gate ??= createRehearsalGate({ steps: rehearsalSteps(env) })
  return gate.ready()
}
