import { NextResponse, type NextRequest } from 'next/server'
import { requireAdminOrBearer } from '@/lib/adminAuth'
import { requireCronAuth } from '@/app/api/cron/_auth'
import { withSyncJobRun } from '@/lib/production-health/syncJobRunTelemetry'
import { rollPostseason, rollSeasonWeeks } from '@/lib/season-week/rollSeasonWeek'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Heartbeat job name, probed by scripts/cron-freshness-check.mjs.
 *
 * CONDITIONAL, and unusually so: a week boundary is a WEEKLY event, so the
 * healthy result for roughly 167 of every 168 hourly runs is "advanced 0". A
 * freshness probe on `redraft_seasons.updatedAt` would therefore read stale
 * exactly when this job is working. Only the scheduled GET records a run; the
 * admin POST must not, or a manual invocation masks a dead scheduler.
 */
const JOB = 'cron-season-week-roll'

/**
 * Advance every running league past a finished real-world week.
 *
 * 🛑 THIS IS THE MISSING CALLER, NOT NEW MACHINERY. `advance_week` and its guards
 * have been correct and unreachable since they were written; measured 2026-09-07,
 * all 246 seasons in production sit at `currentWeek = 1` because nothing invokes
 * them. Everything downstream — playoff bracket generation, which fires on the
 * `regular_season_complete` transition, and therefore the whole postseason and
 * offseason chain — has never run for the same reason.
 *
 * ⚠ DELIBERATELY NOT PUT BEHIND AN ENABLE FLAG, and that is a decision rather
 * than an omission. `app/api/cron/draft-tick` is the cautionary case in this
 * repo: it is scheduled every minute and its autopick half has been inert since
 * it shipped because `DRAFT_TICK_CRON_ENABLED` was never set anywhere but a
 * test. A flag that defaults off on a job whose entire purpose is to stop things
 * silently not happening reproduces the bug it is meant to prevent. The safety
 * here is structural instead:
 *
 *   - the scope is native leagues only (`engineSeasonScope`), which today is 4
 *     seasons, all the owner's own test leagues;
 *   - the runtime's own guards still apply — an unfinalized matchup refuses the
 *     advance and is reported, never overridden;
 *   - it is self-limiting: advancing increments `currentWeek`, so the next tick
 *     holds on `SLATE_IN_PROGRESS`. It cannot run away.
 *
 * `?dryRun=1` decides and reports without writing, for inspecting a run before
 * trusting it.
 */
async function run(options: { dryRun: boolean; limit?: number }) {
  const carryoverDeadline = Date.now() + 45_000
  // Imported pair standings come from their provider snapshots. Give publication its own bounded
  // run alongside the native season work so a large playoff roll cannot starve the workbook.
  const sheetPublication = options.dryRun ? Promise.resolve(null) :
    import('@/lib/core-app/commissioner/collegeProSheetPublication')
      .then(({ publishDueCollegeProSheets }) => publishDueCollegeProSheets())
      .catch((error: unknown) => ({ error: String(error).slice(0, 180) }))
  // Both phases in one job, in this order. A league that advances out of its
  // final regular week lands on `regular_season_complete` with a bracket
  // already generated; running the postseason pass immediately after means it
  // is picked up on the same tick rather than an hour later.
  const regular = await rollSeasonWeeks({ dryRun: options.dryRun, limit: options.limit })
  const postseason = await rollPostseason({ dryRun: options.dryRun, limit: options.limit })
  let nbaCampusCarryover: unknown = null
  if (!options.dryRun && Date.now() + 1_000 < carryoverDeadline) {
    try {
      const { prisma } = await import('@/lib/prisma')
      const { seedNbaCampusCarryover } = await import('@/lib/c2c/seedNbaCampusCarryover')
      nbaCampusCarryover = await seedNbaCampusCarryover(prisma, { now: new Date(), deadlineAt: Math.min(Date.now() + 15_000, carryoverDeadline), maxRosters: 100 })
    } catch (err) { nbaCampusCarryover = { error: String(err).slice(0, 200) } }
  }
  // A best ball league whose first scoring week has started with its draft still open has no season
  // for the passes above to roll, so nothing else would ever notice it. One commissioner-only log row
  // per league per season; dryRun reports without writing. Contained: it must not fail the roll.
  let bestBallDraftUnfinished: unknown = null
  try {
    const { recordBestBallDraftsUnfinishedAtSeasonStart } = await import('@/lib/bestball/draftUnfinishedAtSeasonStart')
    bestBallDraftUnfinished = await recordBestBallDraftsUnfinishedAtSeasonStart({ dryRun: options.dryRun })
  } catch (err) { bestBallDraftUnfinished = { error: String(err).slice(0, 200) } }
  const seasonActions = options.dryRun ? null : await import('@/lib/specialty-automation/seasonActionJobs')
    .then(({ processSeasonActions }) => processSeasonActions(new Date(), options.limit))
    .catch(() => ({ failed: 1, completed: 0, review: 0 }))
  const collegeProSheets = await sheetPublication
  return { ok: true as const, dryRun: options.dryRun, ...regular, postseason, nbaCampusCarryover, bestBallDraftUnfinished, collegeProSheets, seasonActions }
}

/** Counts per hold reason, plus the leagues held on an open rookie draft (the stall worth seeing). */
function summarizeDynastyKickoff(outcomes: Array<{ leagueId: string; action: string; detail: string }>) {
  const holds: Record<string, number> = {}
  const draftHeldLeagues: string[] = []
  let activated = 0
  for (const o of outcomes) {
    if (o.action === 'activated') {
      activated++
      continue
    }
    // Drop the variable tail (a timestamp, a pick count, an error message) so reasons group.
    const reason = o.detail.split(':')[0]
    holds[reason] = (holds[reason] ?? 0) + 1
    if (reason.startsWith('ROOKIE_DRAFT') && draftHeldLeagues.length < 25) draftHeldLeagues.push(`${o.leagueId}:${o.detail}`.slice(0, 160))
  }
  return { activated, held: outcomes.length - activated, holds, draftHeldLeagues }
}

function readOptions(request: Request): { dryRun: boolean; limit?: number } {
  const url = new URL(request.url)
  const limitRaw = Number(url.searchParams.get('limit'))
  return {
    dryRun: url.searchParams.get('dryRun') === '1',
    limit: Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : undefined,
  }
}

/** Admin/manual path. Uninstrumented on purpose — see the JOB comment. */
export async function POST(request: Request) {
  const gate = await requireAdminOrBearer(request)
  if (!gate.ok) return gate.res
  return NextResponse.json(await run(readOptions(request)))
}

export async function GET(request: Request) {
  // Name CRON_SECRET explicitly. `requireCronAuth` otherwise resolves
  // LEAGUE_CRON_SECRET first, which IS set in prod, so a bare call compares the
  // scheduler's `Bearer $CRON_SECRET` against the wrong variable and 401s — the
  // failure that left 13 other routes silently dead.
  if (!requireCronAuth(request as unknown as NextRequest, 'CRON_SECRET')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const options = readOptions(request)

  // The row is written before the body runs, so an hour that legitimately
  // advances nothing — and a run the platform kills at maxDuration, which
  // executes no user code afterwards — still leaves a usable started_at.
  const out = await withSyncJobRun(
    { jobName: JOB, trigger: 'cron' },
    () => run(options),
    (r) => ({
      rowsWritten:
        r.advanced + r.postseason.generated + r.postseason.advanced + r.postseason.finalized + (r.seasonActions?.completed ?? 0),
      rowsRead: r.considered + r.postseason.considered,
      // A refusal is a degraded run, not a dead one: the sweep worked and a
      // league needs a human. Reporting it as success hides exactly the case
      // this job exists to surface.
      // Name every refused league and the runtime's own code, so a `partial` row says what to fix
      // (§2d). Until 2026-12-12 the row carried only `RUNTIME_REFUSED: 2`, every hour, for weeks.
      errors: r.outcomes.flatMap((o) =>
        o.plan.action === 'hold' && o.plan.reason === 'RUNTIME_REFUSED'
          ? [`runtime_refused season=${o.seasonId} league=${o.leagueId} sport=${o.sport} week=${o.currentWeek} code=${o.plan.detail ?? 'unknown'}${o.applied && !o.applied.ok ? `: ${o.applied.message}` : ''}`]
          : [],
      ).slice(0, 10),
      status: r.failed > 0 || (r.seasonActions?.failed ?? 0) > 0 || (r.seasonActions?.review ?? 0) > 0 || (r.nbaCampusCarryover && typeof r.nbaCampusCarryover === 'object' && 'error' in r.nbaCampusCarryover) ||
        (r.collegeProSheets != null && ('error' in r.collegeProSheets || r.collegeProSheets.failed > 0)) ? 'partial' : 'success',
      metadata: {
        seasonActions: r.seasonActions,
        collegeProSheets: r.collegeProSheets,
        considered: r.considered,
        advanced: r.advanced,
        held: r.held,
        failed: r.failed,
        postseason: {
          considered: r.postseason.considered,
          generated: r.postseason.generated,
          advanced: r.postseason.advanced,
          finalized: r.postseason.finalized,
          held: r.postseason.held,
        },
        // A dynasty season waiting in `setup` is outside `considered`; without this a stalled one is invisible.
        dynastyKickoff: summarizeDynastyKickoff(r.dynastyKickoff ?? []),
        rookieDraftsOpened: (r.rookieDraftsOpened ?? []).filter((o) => o.action === 'opened').length,
        // The permanent coverage gaps, by league, so they can be fixed rather than counted.
        formatNotSupported: r.outcomes
          .filter((o) => o.plan.action === 'hold' && o.plan.reason === 'FORMAT_NOT_SUPPORTED')
          .slice(0, 10)
          .map((o) => ({ leagueId: o.leagueId, sport: o.sport, detail: o.plan.action === 'hold' ? o.plan.detail ?? null : null })),
        // College weeks waiting on corrected boxes, and when each wait ends. Past that it is an error above.
        weeksSettling: r.outcomes.flatMap((o) =>
          o.plan.action === 'hold' && o.plan.reason === 'WEEK_SETTLING'
            ? [{ leagueId: o.leagueId, week: o.currentWeek, until: o.plan.detail ?? null }]
            : [],
        ).slice(0, 10),
        holdReasons: r.outcomes.reduce<Record<string, number>>((acc, o) => {
          if (o.plan.action === 'hold') acc[o.plan.reason] = (acc[o.plan.reason] ?? 0) + 1
          return acc
        }, {}),
      },
    }),
  )
  return NextResponse.json(out)
}
