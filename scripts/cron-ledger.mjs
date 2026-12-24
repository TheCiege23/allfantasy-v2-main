/**
 * cron-ledger.mjs — lets a restarted scheduler send the daily and every-few-hours jobs the last one
 * never sent.
 *
 * WHY (2026-12-24). `allfantasy-cron` redeploys on every merge that touches a cron script or route:
 * dozens of times in two weeks. Each restart kills the dispatchers, so jobs still waiting on a
 * schedule are never sent, and any minute with no scheduler running is missed. An hourly job loses an
 * hour. A daily one loses the day: on 2026-12-11 the service was down 05:07 -> 13:19 UTC and none of
 * that morning's jobs ran. A six-hourly one loses six hours, and can lose the next firing the same way:
 * on 2026-12-24 restarts at 06:00, 06:03 and 12:07 cut both six-hourly batches short.
 *
 * HOW. The record of what was sent lives in the worker's Postgres, behind POST
 * /api/cron/dispatch-claim (lib/cron/dispatchClaim.ts), because this service has no database and its
 * disk is thrown away with the container.
 *   - cron-dispatch.mjs claims each such job immediately before sending it.
 *   - on start, the scheduler looks back CATCHUP_LOOKBACK_MS for their firings and dispatches each
 *     with --catchup. A job whose claim exists is skipped, whether it finished or is still running.
 *   - an every-few-hours firing is dropped once the next one is near: that one does the work, and two
 *     runs of one job must not meet.
 *
 * "CANNOT TELL" IS NOT THE SAME ANSWER IN BOTH PLACES. A firing on its own schedule is sent when the
 * record cannot be read, as it always was. A catch-up is NOT sent: it waits and asks again.
 */

export const CLAIM_PATH = '/api/cron/dispatch-claim'
/** Exit code of a catch-up dispatch that could not read the record (EX_TEMPFAIL). */
export const RECORD_UNREADABLE = 75

/**
 * How late a missed daily job may still be sent. Long enough for the 8h outage above; short enough
 * that a morning job is never sent the next night.
 */
export const CATCHUP_LOOKBACK_MS = 12 * 60 * 60_000
/** Railway starts the new container a few seconds before it stops the old one. Let that settle. */
export const CATCHUP_DELAY_MS = 60_000
const RETRY_MS = 60_000
/** After an outage the worker comes back later than this service does. */
const MAX_PASSES = 30

const CLAIM_TIMEOUT_MS = 4_000

/** One fixed minute and one fixed hour: nothing else sends this job today. Weekly jobs count too. */
export function isDailyOrRarer(schedule) {
  const [minute, hour] = String(schedule).trim().split(/\s+/)
  return /^\d+$/.test(minute ?? '') && /^\d+$/.test(hour ?? '')
}

const HOUR_MS = 60 * 60_000
/** A job that fires more often than this is not caught up: its next firing is soon enough. */
const MIN_GAP_HOURS = 3
/** Drop a missed firing this long before the next one. A batch of slow jobs takes about 15 minutes. */
const NEXT_FIRING_MARGIN_MS = 45 * 60_000

/** The shortest gap between two firings of `0 *\/6 * * *` or `10 3,9 * * *`, in hours; else null. */
function gapHours(schedule) {
  const [minute, hour] = String(schedule).trim().split(/\s+/)
  if (!/^\d+$/.test(minute ?? '')) return null
  const step = /^\*\/(\d+)$/.exec(hour ?? '')
  // A step that does not divide the day has a short gap at midnight.
  if (step) return Number(step[1]) > 0 ? 24 % Number(step[1]) || Number(step[1]) : null
  if (!/^\d+(,\d+)+$/.test(hour ?? '')) return null
  const hours = hour.split(',').map(Number).sort((a, b) => a - b)
  return Math.min(...hours.map((h, i) => (i ? h - hours[i - 1] : h + 24 - hours.at(-1))))
}

/** Which record a job's firings are kept in, or null for a job that is never caught up. */
export function catchupKind(schedule) {
  if (isDailyOrRarer(schedule)) return 'daily'
  return (gapHours(schedule) ?? 0) >= MIN_GAP_HOURS ? 'intraday' : null
}

/**
 * The firings worth asking about in the lookback ending at `now`, oldest first. Includes the current
 * minute: the scheduler's own loop starts at the next one. An intraday firing has `until`, the last
 * moment it may still be sent.
 * @param {{ expr: string, matches: (d: Date) => boolean }[]} compiled
 */
export function missableSlots(compiled, now, lookbackMs = CATCHUP_LOOKBACK_MS) {
  const kept = compiled.map((c) => ({ ...c, kind: catchupKind(c.expr) })).filter((c) => c.kind)
  const last = Math.floor(now.getTime() / 60_000) * 60_000
  const out = []
  for (let t = last - lookbackMs; t <= last; t += 60_000) {
    const slot = new Date(t)
    for (const c of kept) {
      if (!c.matches(slot)) continue
      if (c.kind === 'daily') {
        out.push({ expr: c.expr, slot })
        continue
      }
      const until = t + gapHours(c.expr) * HOUR_MS - NEXT_FIRING_MARGIN_MS
      if (now.getTime() < until) out.push({ expr: c.expr, slot, until })
    }
  }
  return out
}

/**
 * Asks the worker for one job of one firing.
 *
 * Intraday firings have been recorded for less long than daily ones, so the worker is told which record
 * is meant and answers with it. A worker from before that (it is released once a day, this service on
 * every merge) knows only the older date and would call an intraday job it was never told about unsent,
 * though it ran. An answer that does not name the record is therefore no record.
 * @returns {Promise<'claimed' | 'already-sent' | 'no-record' | 'unreadable'>}
 */
export async function claimJob(baseUrl, secret, { path, slot, owner, catchup, kind = 'daily' }) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await fetch(`${baseUrl.replace(/\/+$/, '')}${CLAIM_PATH}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${secret}`,
          'content-type': 'application/json',
          'user-agent': 'allfantasy-cron-dispatch/1',
        },
        body: JSON.stringify({ path, slot, owner, catchup, kind }),
        signal: AbortSignal.timeout(CLAIM_TIMEOUT_MS),
      })
      const body = await res.json()
      if (res.ok && catchup && kind === 'intraday' && typeof body?.claimed === 'boolean' && body.kind !== kind) return 'no-record'
      if (res.ok && body?.claimed === true) return 'claimed'
      if (res.ok && body?.claimed === false) return body.reason === 'no-record' ? 'no-record' : 'already-sent'
    } catch {
      /* unreadable: try once more, then say so */
    }
  }
  return 'unreadable'
}

/**
 * Runs each slot through `dispatch`, one at a time, until every one has been answered.
 * `dispatch` resolves to the dispatcher's exit code. Stops at the first RECORD_UNREADABLE and starts
 * again from that slot after RETRY_MS, so an outage is one question a minute rather than a burst.
 * A slot whose `until` has passed while it waited is dropped.
 */
export async function catchUp({ slots, dispatch, sleep, log, isStopping = () => false, maxPasses = MAX_PASSES, now = Date.now }) {
  const left = [...slots]
  for (let pass = 1; left.length && !isStopping(); pass += 1) {
    while (left.length && !isStopping()) {
      if (left[0].until && now() >= left[0].until) {
        log(`[catch-up] ${left[0].expr} is due again soon: leaving ${left[0].slot.toISOString()} to that firing`)
        left.shift()
        continue
      }
      const code = await dispatch(left[0])
      if (code === RECORD_UNREADABLE) break
      left.shift()
    }
    if (!left.length || isStopping()) break
    if (pass >= maxPasses) {
      log(`[catch-up] the record of sent jobs stayed unreadable: gave up on ${left.length} firing(s): ${left.map((s) => s.expr).join(' | ')}`)
      break
    }
    log(`[catch-up] cannot read the record of sent jobs: ${left.length} firing(s) waiting, trying again in ${RETRY_MS / 1000}s`)
    await sleep(RETRY_MS)
  }
  return left
}
