import { NextResponse } from 'next/server'

import { writeAutomationAuditLog } from '@/lib/automation/audit'
import { toErrorMessage } from '@/lib/automation/errors'
import { discoverWorkspaceRefreshLeagues } from '@/lib/automation/jobs/workspace/discoverWorkspaceRefreshLeagues'
import { refreshWorkspaceTasksBatch } from '@/lib/automation/jobs/workspace/refreshWorkspaceTasksJob'
import { generateScheduledReportsBatch } from '@/lib/automation/jobs/reports/generateScheduledReportsJob'
import { runCommissionerRecipesBatch } from '@/lib/automation/jobs/commissioner/runCommissionerRecipesJob'
import { postUntouchedRecapDrafts } from '@/lib/recap-review/recapReviewService'
import { withSyncJobRun } from '@/lib/production-health/syncJobRunTelemetry'
import { runScheduledAiCommissionerAlerts } from '@/lib/ai-commissioner/scheduledAlertsBatch'
import { runLeagueHealthAlerts } from '@/lib/league-health/healthAlerts'
import { recordImportedHealthPoints } from '@/lib/league-health/importedHealthPoints'
import { scanImportedLeaguesForTanking } from '@/lib/integrity/scanImportedTanking'
import { runWeeklyCommishDigests } from '@/lib/commissioner-workspace/weeklyDigest'
import { runSalaryCapNotificationSweep } from '@/lib/salary-cap/capNotifications'
import { secretsMatch } from "@/lib/security/secretCompare"

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Heartbeat job name, probed by scripts/cron-freshness-check.mjs.
 *
 * ⚠ UNLIKE `cron-waivers`, THIS ONE IS NOT CONDITIONAL. Every league with imported activity (and
 * every native league in season) is in scope every day — a healthy league still needs the scan that closes yesterday's findings — so an
 * output probe on `automation_runs` is a valid liveness signal here, not merely a seasonal one.
 * The `sync_job_runs` row is still written on every fire, for the same reason the waiver sweep
 * writes one: it is what proves the scheduler is alive independently of whether work was found.
 */
const JOB = 'cron-commissioner-workspace-refresh'

/**
 * GET /api/cron/commissioner-workspace-refresh
 * Auth: `Authorization: Bearer ${CRON_SECRET}`.
 *
 * 🛑 CRONS RUN ON THE WORKER SERVICE, NOT `allfantasy-v2-main`, and the worker deploys from
 * `worker-release` — which fast-forwards once a day. Landing this on `main` does not make it run;
 * `git ls-remote origin refs/heads/worker-release` is what says whether the container executing
 * crons has it yet. See the root CLAUDE.md.
 */
function authorizeCron(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false

  const auth = request.headers.get('authorization')
  const bearer = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : null
  if (secretsMatch(secret, bearer)) return true

  if (process.env.NODE_ENV !== 'production') {
    const q = new URL(request.url).searchParams.get('secret')
    if (secretsMatch(secret, q)) return true
  }

  return false
}

export async function GET(request: Request) {
  if (!authorizeCron(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const url = new URL(request.url)
  const dryRun = url.searchParams.get('dryRun') === 'true'
  const leagueId = url.searchParams.get('leagueId') ?? undefined
  const limitRaw = url.searchParams.get('limit')
  const limit = limitRaw ? Math.min(100, Math.max(1, Number(limitRaw) || 25)) : 25

  /*
   * A dry run writes NO heartbeat, deliberately. The freshness probe matches on job name alone, so
   * a row written by a hand-issued smoke test would be indistinguishable from a scheduled fire and
   * could hide a dead scheduler — the same reasoning `cron-waivers` records.
   */
  if (dryRun) {
    try {
      const rows = await discoverWorkspaceRefreshLeagues({ limit, leagueId })
      return NextResponse.json({
        ok: true,
        dryRun: true,
        discovered: rows.length,
        results: rows.map((r) => ({
          leagueId: r.leagueId,
          lastActivityAt: r.lastActivityAt?.toISOString() ?? null,
          native: r.native,
        })),
      })
    } catch (error) {
      const detail = toErrorMessage(error)
      await writeAutomationAuditLog({
        action: 'workspace.cron.discovery_failed',
        entityType: 'system',
        entityId: 'cron',
        message: detail,
      }).catch(() => {})
      return NextResponse.json(
        { ok: false, error: process.env.NODE_ENV === 'production' ? 'discovery_failed' : detail },
        { status: 500 },
      )
    }
  }

  /*
   * ⚠ TWO JOBS, ONE CRON ENTRY, AND THAT IS A BUDGET DECISION NOT A DESIGN ONE.
   * `scripts/cron-budget-check.mjs` caps the registry at 60 schedules and it is AT 60 — measured
   * 2026-09-08. A 61st entry fails the budget check and blocks every PR that touches the registry.
   * The two still write separate `automation_runs` rows under separate job types, so the ledger
   * and Automation Center distinguish them exactly as if they had their own schedules; only this
   * entry point and the heartbeat are shared.
   *
   * The scan runs FIRST on purpose: reports package what the scan has just refreshed, so running
   * them in the other order would generate this week's digest from last night's picture.
   */
  const startedAt = Date.now()
  const outcome = await withSyncJobRun(
    { jobName: JOB, trigger: 'cron' },
    async () => {
      const workspace = await refreshWorkspaceTasksBatch({ limit, leagueId })
      const reports = await generateScheduledReportsBatch({ limit, leagueId }).catch((e) => {
        // Report generation must never take the task scan's heartbeat down with it — the scan is
        // the thing whose absence makes every other commissioner surface lie.
        console.error('[cron-commissioner] report generation failed:', toErrorMessage(e))
        return { enabled: true, discovered: 0, completed: 0, skipped: 0, failed: 1, generated: 0 }
      })
      /*
       * Commissioner automation recipes (Commissioner Hub item 8) ride this entry for the same
       * budget reason, and run LAST: a lineup or inactivity reminder should describe the league as
       * the scan has just seen it. Gated inside the batch on `commissioner_recipes_send_enabled`,
       * so until that toggle is set this is one config read and nothing else. Like the reports, a
       * failure here must never take the scan's heartbeat down with it.
       */
      const recipes = await runCommissionerRecipesBatch({ leagueId }).catch((e) => {
        console.error('[cron-commissioner] recipes failed:', toErrorMessage(e))
        return { enabled: true, discovered: 0, completed: 0, skipped: 0, failed: 1 }
      })
      /*
       * Weekly recaps held for review (lib/recap-review): a draft nobody touched by this morning
       * posts now, in leagues that asked for that. Off for every league until a commissioner picks
       * review mode, so on most runs this is one indexed read that finds nothing.
       */
      const recapDrafts = leagueId
        ? { checked: 0, posted: 0, failed: 0 }
        : await postUntouchedRecapDrafts().catch((e) => {
            console.error('[cron-commissioner] recap drafts failed:', toErrorMessage(e))
            return { checked: 0, posted: 0, failed: 1 }
          })
      /*
       * "Commissioner AI alerts" (League.leagueAiCommissionerAlerts): the AI commissioner cycle for
       * every league that switched it on and whose owner has AF Commissioner. It used to run only
       * when a commissioner pressed Run. New alerts only, so a daily run never repeats itself.
       */
      const aiAlerts = await runScheduledAiCommissionerAlerts({ leagueId }).catch((e) => {
        console.error('[cron-commissioner] ai alerts failed:', toErrorMessage(e))
        return { discovered: 0, ran: 0, skippedNoPlan: 0, failed: 1, created: 0 }
      })
      /*
       * The tanking monitor for IMPORTED Sleeper leagues (lib/integrity/scanImportedTanking.ts): the
       * latest finished week's lineup audit, opened as an integrity flag in leagues whose commissioner
       * switched tanking monitoring on. A native league's week is scanned by its own finalizer instead.
       */
      const importedTanking = await scanImportedLeaguesForTanking({ leagueId }).catch((e) => {
        console.error('[cron-commissioner] imported tanking scan failed:', toErrorMessage(e))
        return { discovered: 0, scanned: 0, flagged: 0, failed: 1 }
      })
      /*
       * League-health alerts (lib/league-health/healthAlerts.ts, 2026-12-02): each AllFantasy league in season is
       * read through the league-health meter, and its commissioners are told when the score drops a band or a
       * manager newly goes quiet for 14 days. Only changes alert; the first run per league only records. The
       * read also keeps the meter's weekly trend filled in.
       */
      const healthAlerts = await runLeagueHealthAlerts({ leagueId }).catch((e) => {
        console.error('[cron-commissioner] league health alerts failed:', toErrorMessage(e))
        return { discovered: 0, checked: 0, alerted: 0, skipped: 0, failed: 1 }
      })
      /*
       * Salary Cap notifications (lib/salary-cap/capNotifications.ts, audit 2026-12): each cap league's
       * managers hear when their team goes over the cap or back under, and once the season is over,
       * which contracts end while there is still time to tag or extend them. Changes only, so a daily
       * run never repeats itself.
       */
      const salaryCap = await runSalaryCapNotificationSweep({ leagueId }).catch((e) => {
        console.error('[cron-commissioner] salary cap notifications failed:', toErrorMessage(e))
        return { leagues: 0, overCap: 0, cleared: 0, expiring: 0, closing: 0, tenders: 0, failed: 1 }
      })
      /*
       * The weekly commissioner digest (lib/commissioner-workspace/weeklyDigest.ts): Tuesday, with
       * Wednesday as catch-up; a no-op the other five days. LAST on purpose, so it counts the cases
       * the tanking scan above has just opened.
       */
      const digest = await runWeeklyCommishDigests({ leagueId }).catch((e) => {
        console.error('[cron-commissioner] weekly digest failed:', toErrorMessage(e))
        return { day: true, weekKey: '', candidates: 0, sent: 0, quiet: 0, alreadySent: 0, failed: 1 }
      })
      /*
       * The weekly health score for imported leagues (lib/league-health/importedHealthPoints.ts, 2026-12-25): what the
       * My Leagues badge shows for a Sleeper, ESPN or Yahoo league you run. Saves a number and sends nothing, so it
       * runs after the digest and takes only the time that is left: the caller hangs up at 300 seconds, and a league
       * not reached today is still due tomorrow.
       */
      const importedHealth = await recordImportedHealthPoints({
        leagueId,
        budgetMs: Math.min(60_000, 230_000 - (Date.now() - startedAt)),
      }).catch((e) => {
        console.error('[cron-commissioner] imported league health failed:', toErrorMessage(e))
        return { due: 0, scored: 0, withheld: 0, failed: 1, ranOut: false }
      })
      return { ...workspace, reports, recipes, recapDrafts, aiAlerts, importedTanking, healthAlerts, salaryCap, digest, importedHealth }
    },
    (r) => ({
      rowsRead: r.discovered,
      rowsWritten: r.completed,
      status: r.failed > 0 || r.reports.failed > 0 ? 'partial' : 'success',
      /*
       * ⚠ `enabled` IS IN THE TELEMETRY BECAUSE A GATED RUN AND A RUN THAT FOUND NO WORK ARE
       * OTHERWISE THE SAME ROW — zero read, zero written, status success. Those are opposite
       * situations: one means the feature is switched off, the other means every league is
       * healthy. Without this field the freshness monitor would report a permanently disabled
       * job as a permanently healthy one.
       */
      metadata: {
        enabled: r.enabled,
        discovered: r.discovered,
        completed: r.completed,
        skipped: r.skipped,
        failed: r.failed,
        reportsEnabled: r.reports.enabled,
        reportsGenerated: r.reports.generated,
        reportsFailed: r.reports.failed,
        recipesEnabled: r.recipes.enabled,
        recipesCompleted: r.recipes.completed,
        recipesFailed: r.recipes.failed,
        recapDraftsPosted: r.recapDrafts.posted,
        recapDraftsFailed: r.recapDrafts.failed,
        aiAlertsRan: r.aiAlerts.ran,
        aiAlertsCreated: r.aiAlerts.created,
        aiAlertsFailed: r.aiAlerts.failed,
        importedTankingScanned: r.importedTanking.scanned,
        importedTankingFlagged: r.importedTanking.flagged,
        importedTankingFailed: r.importedTanking.failed,
        healthAlertsChecked: r.healthAlerts.checked,
        healthAlertsSent: r.healthAlerts.alerted,
        healthAlertsFailed: r.healthAlerts.failed,
        importedHealthDue: r.importedHealth.due,
        importedHealthScored: r.importedHealth.scored,
        importedHealthWithheld: r.importedHealth.withheld,
        importedHealthFailed: r.importedHealth.failed,
        importedHealthRanOut: r.importedHealth.ranOut,
        salaryCapLeagues: r.salaryCap.leagues,
        salaryCapOverCap: r.salaryCap.overCap,
        salaryCapExpiring: r.salaryCap.expiring,
        salaryCapTenders: r.salaryCap.tenders,
        salaryCapFailed: r.salaryCap.failed,
        digestDay: r.digest.day,
        digestSent: r.digest.sent,
        digestQuiet: r.digest.quiet,
        digestFailed: r.digest.failed,
      },
    }),
  )

  return NextResponse.json({
    ok: outcome.failed === 0 && outcome.reports.failed === 0,
    enabled: outcome.enabled,
    dryRun: false,
    discovered: outcome.discovered,
    completed: outcome.completed,
    skipped: outcome.skipped,
    failed: outcome.failed,
    reports: outcome.reports,
    recipes: outcome.recipes,
    aiAlerts: outcome.aiAlerts,
    importedTanking: outcome.importedTanking,
    results: outcome.leagues,
  })
}
