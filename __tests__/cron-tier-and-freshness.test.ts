import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  classifyCrons,
  isFastSchedule,
  readVercelCrons,
  slowTierJobsForSchedule,
  slowTierSchedules,
  SLOW_TIER_EXCLUSIONS,
} from '../scripts/cron-tier.mjs'
import {
  allowanceFor,
  classifyFreshness,
  degradedDetail,
  HEALTHY_STATES,
  heartbeatState,
  maxGapMs,
  NO_PROBE,
  PROBES,
} from '../scripts/cron-freshness-check.mjs'
import { withFastTierOperationalOverlays } from '../scripts/cron-fast-tier-loop.mjs'
// The canonical status vocabulary. Imported here — and only here — because this test file is the
// one place that can see both it and the `.mjs` checker that has to duplicate it.
import { normalizeRunStatus } from '../lib/production-health/productionHealthCore'

/**
 * Scheduling moved off the host after all 41 crons died on the Vercel -> Railway migration and
 * nothing noticed for six days. These tests pin the two things that would let that recur quietly:
 * a job landing in NEITHER tier, and the workflow's literal schedule list drifting from
 * vercel.json.
 */

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

describe('isFastSchedule', () => {
  it('treats sub-hourly minute fields as fast', () => {
    expect(isFastSchedule('* * * * *')).toBe(true)
    expect(isFastSchedule('*/1 * * * *')).toBe(true)
    expect(isFastSchedule('*/2 * * * *')).toBe(true)
    expect(isFastSchedule('*/30 * * * *')).toBe(true)
  })

  it('keys on the MINUTE field only, so a stepped HOUR stays slow', () => {
    // The trap: `0 */3 * * *` contains a step but fires every three hours. Keying on "contains a
    // step anywhere" would hand it to the host's fast tier for no benefit.
    expect(isFastSchedule('0 */3 * * *')).toBe(false)
    expect(isFastSchedule('0 */6 * * *')).toBe(false)
    expect(isFastSchedule('10 */6 * * *')).toBe(false)
  })

  it('treats fixed-minute schedules as slow', () => {
    expect(isFastSchedule('0 * * * *')).toBe(false)
    expect(isFastSchedule('30 7 * * 2')).toBe(false)
    expect(isFastSchedule('0 16-19 * * *')).toBe(false)
  })
})

describe('classifyCrons', () => {
  it('puts every declared cron in exactly one bucket', () => {
    const crons = readVercelCrons()
    const { fast, slow, excluded } = classifyCrons(crons)
    // The invariant that matters: nothing may fall through. A job in no bucket belongs to no
    // scheduler, which is indistinguishable from "declared and running" until the data goes stale.
    expect(fast.length + slow.length + excluded.length).toBe(crons.length)
    expect(crons.length).toBeGreaterThan(0)
  })

  it('matches exclusions on pathname, not the declared path', () => {
    // Regression: the first version keyed on the full declared path, so
    // `/api/brackets/world-cup/cron/sync?job=all&provider=apifootball&recalculate=true` matched
    // nothing and reported 3 exclusions instead of 4 -- which reads exactly like "nothing to
    // exclude" rather than "the key was wrong".
    const withQuery = [{ path: '/api/guillotine/ai/storyline?force=1', schedule: '0 9 * * 2' }]
    expect(classifyCrons(withQuery).excluded).toHaveLength(1)
    expect(classifyCrons(withQuery).slow).toHaveLength(0)
  })

  it('excludes a fast-scheduled job by cadence before consulting the exclusion list', () => {
    // Order matters: exclusions describe the SLOW tier. A sub-hourly job stays on the host
    // regardless of whether someone also listed it here.
    const fastButListed = [{ path: '/api/guillotine/ai/storyline', schedule: '*/5 * * * *' }]
    expect(classifyCrons(fastButListed).fast).toHaveLength(1)
    expect(classifyCrons(fastButListed).excluded).toHaveLength(0)
  })

  it('carries a reason for every exclusion', () => {
    // An unexplained exclusion is indistinguishable from an oversight.
    for (const [path, entry] of Object.entries(SLOW_TIER_EXCLUSIONS)) {
      expect(entry.reason, `${path} needs a reason`).toBeTruthy()
      expect(entry.reason.length).toBeGreaterThan(30)
    }
  })
})

describe('slowTierJobsForSchedule', () => {
  it('returns every slow job sharing one expression', () => {
    const crons = [
      { path: '/a', schedule: '0 * * * *' },
      { path: '/b', schedule: '0 * * * *' },
      { path: '/c', schedule: '0 9 * * *' },
      { path: '/d', schedule: '*/5 * * * *' },
    ]
    expect(slowTierJobsForSchedule(crons, '0 * * * *').map((c) => c.path)).toEqual(['/a', '/b'])
    expect(slowTierJobsForSchedule(crons, '*/5 * * * *')).toEqual([])
  })

  it('tolerates surrounding whitespace from github.event.schedule', () => {
    const crons = [{ path: '/a', schedule: '0 * * * *' }]
    expect(slowTierJobsForSchedule(crons, '  0 * * * *  ')).toHaveLength(1)
  })
})

describe('maxGapMs', () => {
  it.each([
    ['0 * * * *', HOUR],
    ['*/2 * * * *', 2 * MINUTE],
    ['*/15 * * * *', 15 * MINUTE],
    ['* * * * *', MINUTE],
    ['0 */3 * * *', 3 * HOUR],
    ['0 */6 * * *', 6 * HOUR],
    ['10 */6 * * *', 6 * HOUR],
    ['20 6 * * *', DAY],
    ['0 3 * * 1', 7 * DAY],
    ['30 7 * * 2', 7 * DAY],
  ])('%s -> largest gap %i ms', (expr, want) => {
    expect(maxGapMs(expr)).toBe(want)
  })

  it('measures the LARGEST gap, not the average', () => {
    // `0 16-19 * * *` fires hourly inside a four-hour window, then not again for 21 hours. An
    // average-based threshold (~6h) would page every single night.
    expect(maxGapMs('0 16-19 * * *')).toBe(21 * HOUR)
  })

  it('returns null for an unparseable expression rather than a misleading number', () => {
    expect(maxGapMs('not a cron')).toBeNull()
    expect(maxGapMs('0 0')).toBeNull()
  })
})

describe('age is computed by Postgres, not by the client clock', () => {
  /*
   * A SOURCE-LEVEL GUARD, deliberately, because no behavioural test can catch this.
   *
   * The freshness columns are `timestamp without time zone` holding UTC, and `pg` returns those as
   * JS Dates interpreted in the CLIENT's timezone. `Date.now() - newest` is therefore correct on a
   * UTC runner and wrong everywhere else — a row written 2 minutes ago read as 238 minutes in the
   * FUTURE on a UTC-4 machine. CI runs on UTC, so a test asserting behaviour would pass against
   * the broken code every single time.
   *
   * A negative age is not cosmetic: it makes data look NEWER than it is, so a fast-tier probe with
   * a 20-minute allowance reports healthy no matter how long its job has been dead — a false
   * negative in the tool whose whole purpose is to prevent false negatives.
   */
  const monitor = readFileSync(join(process.cwd(), 'scripts/cron-freshness-check.mjs'), 'utf8')
  const helper = readFileSync(join(process.cwd(), 'scripts/db-freshness.mjs'), 'utf8')

  it('keeps the mechanism in the shared helper', () => {
    expect(helper).toContain("SET TIME ZONE 'UTC'")
    expect(helper).toContain('EXTRACT(EPOCH FROM (now() - max(')
  })

  it('has the monitor DELEGATE rather than reimplement it', () => {
    // These two tests failed the moment the SQL moved out of the monitor, which is the guard
    // working: the rule is "the mechanism lives in exactly one place", so both halves are
    // asserted rather than just its presence somewhere.
    expect(monitor).toContain("from './db-freshness.mjs'")
    expect(monitor).not.toContain('EXTRACT(EPOCH FROM (now() - max(')
    expect(monitor).not.toContain("SET TIME ZONE 'UTC'")
  })

  it('never subtracts a fetched timestamp from Date.now(), in either file', () => {
    // The exact regression: `Date.now() - newest.getTime()`. Checked in both, because the helper
    // existing does not stop someone hand-rolling it next door.
    const offender = /Date\.now\(\)\s*-\s*\w+\.getTime\(\)/
    expect(monitor).not.toMatch(offender)
    expect(helper).not.toMatch(offender)
  })
})

describe('freshness coverage is total', () => {
  // The checker audits both the registry and the operational fast-tier overlay.
  const crons = withFastTierOperationalOverlays(readVercelCrons())

  it('classifies every declared cron as probed, deliberately unprobed, or excluded', () => {
    // The invariant that keeps the coverage list honest. A cron that is none of these is a silent
    // gap -- exactly what let the 41-cron outage run for six days -- so adding one to vercel.json
    // fails here until someone decides which it is.
    const unclassified = crons
      .filter((c) => !PROBES[c.path])
      .filter((c) => !NO_PROBE[c.path])
      .filter((c) => !SLOW_TIER_EXCLUSIONS[c.path.split('?')[0]])
      .map((c) => `${c.schedule}  ${c.path}`)

    expect(unclassified, `unclassified crons:\n  ${unclassified.join('\n  ')}`).toEqual([])
  })

  it('gives every deliberately-unprobed cron a substantive reason', () => {
    for (const [path, reason] of Object.entries(NO_PROBE)) {
      expect(reason, `${path} needs a reason`).toBeTruthy()
      expect(reason.length, `${path}: "${reason}" is too terse to act on`).toBeGreaterThan(40)
    }
  })

  it('never points a probe at both a table and a heartbeat', () => {
    // The two read completely different queries; carrying both would silently pick one.
    for (const [path, probe] of Object.entries(PROBES)) {
      const hasTable = Boolean(probe.table)
      const hasHeartbeat = Boolean(probe.heartbeat)
      expect(hasTable !== hasHeartbeat, `${path} must have exactly one of table/heartbeat`).toBe(true)
    }
  })

  it('does not both probe and excuse the same cron', () => {
    const both = Object.keys(PROBES).filter((p) => NO_PROBE[p])
    expect(both).toEqual([])
  })

  it('only names crons that are actually declared', () => {
    // A probe for a path removed from both schedulers is dead config that reads as coverage.
    const declared = new Set(crons.map((c) => c.path))
    const orphans = [...Object.keys(PROBES), ...Object.keys(NO_PROBE)].filter((p) => !declared.has(p))
    expect(orphans, `probe entries with no matching cron:\n  ${orphans.join('\n  ')}`).toEqual([])
  })
})

describe('cron-slow-tier.yml stays in sync with vercel.json', () => {
  // The workflow's `schedule:` block is literal YAML and cannot be generated at run time, so it is
  // the one place the two schedulers can silently drift apart. scripts/cron-budget-check.mjs
  // enforces this on every PR; this test is the same assertion where a developer sees it first.
  const yaml = readFileSync(join(process.cwd(), '.github/workflows/cron-slow-tier.yml'), 'utf8')
  const declared = [...yaml.matchAll(/^\s*-\s*cron:\s*["']([^"']+)["']/gm)].map((m) => m[1].trim())

  it('declares every slow-tier schedule', () => {
    const required = slowTierSchedules(readVercelCrons())
    expect([...declared].sort()).toEqual([...required].sort())
  })

  it('declares no schedule twice', () => {
    expect(new Set(declared).size).toBe(declared.length)
  })
})

/*
 * The freshness classifier's own states.
 *
 * ⚠ WHY THIS EXISTS AT ALL. Until `classifyFreshness` was extracted, these branches lived inside
 * the query loop with a live `pg` client either side of them, so exercising a state meant reaching
 * a database holding data in exactly that shape — which meant in practice that none of them was
 * ever exercised. The monitor's own header says a check that has never gone red is not evidence;
 * that applies to the monitor's classifier first.
 *
 * The case that motivated it: an all-NULL column used to report CONFIG `"wrong column for this
 * table"`, asserting a cause the counts cannot establish. `player_game_stats` (252,768 rows,
 * fetched_at NULL on every one) really is a wrong column; `notification_outbox.sentAt` was NULL
 * because its only four rows were retired unsent by operator decision. Same counts, opposite
 * causes.
 */
describe('allowanceFor — a probe may only RAISE its own allowance', () => {
  it('derives it from the cadence when the probe declares nothing', () => {
    expect(allowanceFor(15 * MINUTE)).toBe(45 * MINUTE)
    expect(allowanceFor(6 * HOUR, { table: 'x' })).toBe(12 * HOUR)
    expect(allowanceFor(2 * MINUTE)).toBe(20 * MINUTE) // the global floor still holds
  })

  it('uses minAllowanceMs when it is larger, and ignores it when it is smaller', () => {
    expect(allowanceFor(15 * MINUTE, { minAllowanceMs: 3 * HOUR })).toBe(3 * HOUR)
    expect(allowanceFor(DAY, { minAllowanceMs: 3 * HOUR })).toBe(2 * DAY)
  })

  it('import-news tolerates its measured early-morning quiet period (2.0h max) but not a stalled feed', () => {
    const probe = PROBES['/api/cron/import-news']
    expect(probe).toMatchObject({ table: 'player_news', column: 'created_at' })
    expect(probe).not.toHaveProperty('heartbeat') // must stay a TABLE probe
    const allow = allowanceFor(maxGapMs('*/15 * * * *'), probe)
    expect(classifyFreshness({ rowCount: 1, timestampCount: 1, ageMs: 2 * HOUR, allowanceMs: allow })).toBe('OK')
    expect(classifyFreshness({ rowCount: 1, timestampCount: 1, ageMs: 3.5 * HOUR, allowanceMs: allow })).toBe('STALE')
  })

  it('betting lines tolerate the 12-hour midweek refresh but not a stalled feed', () => {
    const probe = PROBES['/api/cron/import-schedules?odds=1']
    expect(probe).toMatchObject({ table: 'game_odds', column: 'fetched_at' })
    expect(probe).not.toHaveProperty('heartbeat') // must stay a TABLE probe
    const allow = allowanceFor(HOUR, probe)
    expect(classifyFreshness({ rowCount: 1, timestampCount: 1, ageMs: 13 * HOUR, allowanceMs: allow })).toBe('OK')
    expect(classifyFreshness({ rowCount: 1, timestampCount: 1, ageMs: 15 * HOUR, allowanceMs: allow })).toBe('STALE')
  })

  it('the live check passes the probe in, so a declared minimum is actually applied', () => {
    // The probe loop talks to Postgres and is not unit-tested, so pin its one line here. Without
    // the probe argument, minAllowanceMs is declared, tested above, and never used.
    const src = readFileSync(join(__dirname, '..', 'scripts', 'cron-freshness-check.mjs'), 'utf8')
    expect(src).toContain('const allowanceMs = allowanceFor(gap, probe)')
    expect(src.match(/\* toleranceForGap\(/g) ?? []).toHaveLength(1) // only inside allowanceFor
  })

  it('no other probe declares minAllowanceMs without it being noticed here', () => {
    const raised = Object.entries(PROBES)
      .filter(([, p]) => (p as { minAllowanceMs?: number }).minAllowanceMs != null)
      .map(([path]) => path)
    expect(raised.sort()).toEqual(['/api/cron/import-news', '/api/cron/import-schedules?odds=1'])
  })
})

describe('classifyFreshness', () => {
  const ALLOW = 60_000

  it('reports UNPOPULATED — not CONFIG — when the column exists but is NULL on every row', () => {
    expect(
      classifyFreshness({ rowCount: 252_768, timestampCount: 0, ageMs: null, allowanceMs: ALLOW }),
    ).toBe('UNPOPULATED')
  })

  it('separates UNPOPULATED (rows exist, none stamped) from EMPTY (no rows at all)', () => {
    expect(classifyFreshness({ rowCount: 4, timestampCount: 0, ageMs: null, allowanceMs: ALLOW })).toBe('UNPOPULATED')
    expect(classifyFreshness({ rowCount: 0, timestampCount: 0, ageMs: null, allowanceMs: ALLOW })).toBe('EMPTY')
  })

  it('reports OK inside the allowance and STALE beyond it', () => {
    expect(classifyFreshness({ rowCount: 10, timestampCount: 10, ageMs: ALLOW - 1, allowanceMs: ALLOW })).toBe('OK')
    expect(classifyFreshness({ rowCount: 10, timestampCount: 10, ageMs: ALLOW + 1, allowanceMs: ALLOW })).toBe('STALE')
  })

  it('softens STALE to IDLE only when the probe is out of season', () => {
    const args = { rowCount: 10, timestampCount: 10, ageMs: ALLOW + 1, allowanceMs: ALLOW }
    expect(classifyFreshness({ ...args, outOfSeason: true })).toBe('IDLE')
    expect(classifyFreshness({ ...args, outOfSeason: false })).toBe('STALE')
  })

  /*
   * ⚠ THE ORDER GUARD. Out of season, a job cannot have new data, so age carries no information —
   * but a column NOTHING writes is broken in or out of season. If the seasonal softening were
   * moved above the UNPOPULATED/EMPTY checks, a misconfigured probe would report IDLE, which
   * `HEALTHY_STATES` treats as passing, and the alarm would be silently disabled for months.
   */
  it('never softens UNPOPULATED or EMPTY to IDLE, even out of season', () => {
    expect(
      classifyFreshness({ rowCount: 99, timestampCount: 0, ageMs: null, allowanceMs: ALLOW, outOfSeason: true }),
    ).toBe('UNPOPULATED')
    expect(
      classifyFreshness({ rowCount: 0, timestampCount: 0, ageMs: null, allowanceMs: ALLOW, outOfSeason: true }),
    ).toBe('EMPTY')
  })

  it('treats only OK and IDLE as healthy, so UNPOPULATED still fails the run', () => {
    expect([...HEALTHY_STATES].sort()).toEqual(['IDLE', 'OK'])
    for (const s of ['UNPOPULATED', 'EMPTY', 'STALE', 'CONFIG']) {
      expect(HEALTHY_STATES.has(s), `${s} must fail the run`).toBe(false)
    }
  })
})

/*
 * A heartbeat used to answer only "did this job ARRIVE", so a job firing perfectly on cadence and
 * failing every single time read as OK. These pin the outcome half.
 *
 * ⚠ THEY EXIST BECAUSE THE LIVE CONTROL FOR IT IS AMBIGUOUS. Forcing DEGRADED against production
 * needs a job that is simultaneously on cadence AND failing, and none exists most of the time. The
 * obvious attempt — repointing a probe at a job whose last run failed — reports STALE instead,
 * because that job's last run is also old. STALE and DEGRADED produce an identical healthy-count
 * and an identical exit code, so that control cannot tell the two branches apart. It was tried, it
 * was ambiguous, and that is why the decision was extracted into a pure function.
 */
describe('heartbeatState — arrival and outcome are separate questions', () => {
  it('reports DEGRADED when a job is ON CADENCE but its last run failed', () => {
    expect(heartbeatState('OK', 'failed')).toBe('DEGRADED')
    expect(heartbeatState('OK', 'timed_out')).toBe('DEGRADED')
    expect(heartbeatState('OK', 'abandoned')).toBe('DEGRADED')
  })

  it('lets STALENESS win when the job is both late and failing', () => {
    // Late AND failing is a dead job, not a degraded one — DEGRADED would understate it.
    expect(heartbeatState('STALE', 'failed')).toBe('STALE')
    expect(heartbeatState('EMPTY', 'failed')).toBe('EMPTY')
  })

  it('treats both healthy vocabularies as healthy', () => {
    // `completed` is what the six untyped writers emit, `success` what the typed one emits.
    expect(heartbeatState('OK', 'success')).toBe('OK')
    expect(heartbeatState('OK', 'completed')).toBe('OK')
  })

  it('does NOT degrade on partial, which is job-dependent', () => {
    // alert-sweep used partial to report push being unconfigured — 135 runs in one day, every one
    // of them correct. Failing on partial would have reddened a job behaving exactly as designed.
    expect(heartbeatState('OK', 'partial')).toBe('OK')
  })

  it('does NOT degrade on an unknown or absent status', () => {
    // A new writer inventing a new word must not page anybody.
    expect(heartbeatState('OK', 'running')).toBe('OK')
    expect(heartbeatState('OK', 'some_future_word')).toBe('OK')
    expect(heartbeatState('OK', null)).toBe('OK')
  })

  it('DEGRADED is not a healthy state, so it fails the run', () => {
    expect(HEALTHY_STATES.has('DEGRADED')).toBe(false)
  })

  /*
   * 🛑 THE CHECKER KEEPS ITS OWN COPY OF "WHICH WORDS MEAN FAILURE", AND THIS IS WHAT STOPS THAT
   * BEING THE TWO-IMPLEMENTATIONS BUG.
   *
   * `normalizeRunStatus` is the repo's canonical status vocabulary. The checker cannot import it —
   * it is a plain `.mjs` script with no build step and that module is TypeScript — so it carries a
   * duplicate. A duplicate nobody checks is how two rules quietly disagree; this test makes the
   * checker's set a PROVEN superset of the canonical one, so a word added there and not here turns
   * this red instead of silently going unnoticed by the monitor.
   */
  it('never falls behind the canonical normalizer on what counts as failure', () => {
    const canonicalFailures = ['failed', 'failure', 'error', 'errored']
    for (const word of canonicalFailures) {
      expect(
        normalizeRunStatus(word),
        `${word} must still be a canonical failure — if this changed, update the checker too`,
      ).toBe('failed')
      expect(
        heartbeatState('OK', word),
        `the checker must treat "${word}" as a failure, because normalizeRunStatus does`,
      ).toBe('DEGRADED')
    }
  })

  it('extends the canonical vocabulary only where it is deliberately thinner', () => {
    // The reaper writes these; canonically they normalize to `unknown`, which is a gap in the
    // shared normalizer rather than agreement with it. A run killed at its timeout is a failed run
    // for the purpose of "is this cron working".
    for (const word of ['timed_out', 'abandoned']) {
      expect(normalizeRunStatus(word)).toBe('unknown')
      expect(heartbeatState('OK', word)).toBe('DEGRADED')
    }
  })

  it('agrees with the canonical normalizer that completed is healthy', () => {
    // 27,020 rows say `completed` and a live reader (fantasyDataEvidence) queries for it, so this
    // is load-bearing in both directions.
    expect(normalizeRunStatus('completed')).toBe('success')
    expect(heartbeatState('OK', 'completed')).toBe('OK')
  })
})

describe('honest job statuses (work order 2026-12-12 §2d)', () => {
  it('one partial is left to a human; two in a row is DEGRADED', () => {
    expect(heartbeatState('OK', 'partial', 'success')).toBe('OK')
    expect(heartbeatState('OK', 'partial', null)).toBe('OK')
    expect(heartbeatState('OK', 'partial', 'partial')).toBe('DEGRADED')
  })

  it('staleness still wins over a repeated partial', () => {
    expect(heartbeatState('STALE', 'partial', 'partial')).toBe('STALE')
  })

  it('no_work and waiting are healthy, here and in the canonical normalizer', () => {
    for (const s of ['no_work', 'waiting']) {
      expect(heartbeatState('OK', s, s)).toBe('OK')
      expect(normalizeRunStatus(s)).toBe('success')
    }
  })
})

describe('a DEGRADED alert says why (#4988)', () => {
  it('tells a repeated partial from a failing run', () => {
    expect(degradedDetail('partial')).toMatch(/PARTIAL twice in a row/)
    expect(degradedDetail('failed')).toMatch(/FAILING.*"failed"/)
    expect(degradedDetail('timed_out')).toMatch(/FAILING.*"timed_out"/)
  })

  it('puts the reason in `detail`, the only reason field the alert workflow prints', () => {
    const workflow = readFileSync(join(process.cwd(), '.github/workflows/cron-freshness.yml'), 'utf8')
    expect(workflow).toContain('detail: r.detail ?? null')
    expect(workflow).not.toContain('r.caveat')

    const checker = readFileSync(join(process.cwd(), 'scripts/cron-freshness-check.mjs'), 'utf8')
    expect(checker).toMatch(/^\s*\.\.\.\(state === 'DEGRADED' \? \{ detail: degradedDetail\(latestStatus\) \} : \{\}\),$/m)
  })
})
