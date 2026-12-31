import { FANTASYCALC_NAME, FANTASYCALC_SITE, fantasyCalcCreditMessages } from '@/lib/fantasycalc-credit'
import { NextRequest, NextResponse } from 'next/server'
import { secretsMatch } from '@/lib/security/secretCompare'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { sendTemplatedEmail } from '@/lib/resend-client'
import { renderDigestEmail } from '@/lib/notifications/designedEmail'
import { getBaseUrl } from '@/lib/get-base-url'
import { getCommandCenter, type CommandCenterPayload } from '@/lib/dashboard-intel/commandCenterService'
import { recordSyncJobRun, withSyncJobRun } from '@/lib/production-health/syncJobRunTelemetry'
import { runActivationReminder, type ActivationReminderRun } from '@/lib/onboarding-retention/runActivationReminder'
import { runConfirmEmailReminder } from '@/lib/onboarding-retention/runConfirmEmailReminder'
import { runSavedSearchAlerts, type SavedSearchAlertsRun } from '@/lib/public-discovery/runSavedSearchAlerts'
import {
  parseDailyDraftMode,
  runDailyBlogDrafts,
  type DailyDraftReport,
} from '@/lib/automated-blog/daily/runDailyBlogDrafts'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/**
 * Morning Briefing — the Command Center payload as a daily email digest:
 * what needs your call (ranked, engine-tagged), this week's win probabilities,
 * and portfolio movers. One email per user per day (SportsDataCache dedupe).
 *
 * Rollout safety: the CRON sweep only runs when MORNING_BRIEFING_ENABLED=1 —
 * mass daily email is opt-in at the deployment level, never a surprise. The
 * MANUAL mode (signed-in GET) always works, so you can send yourself today's
 * briefing to test the format before enabling the fleet.
 */

/*
 * SECOND JOB, SAME DAILY FIRE: THE "CONNECT YOUR LEAGUE" REMINDER (2026-09-25).
 * lib/onboarding-retention/runActivationReminder.ts — at most two emails, ever, to a verified user
 * with no team. It rides this route because the cron registry is at its ceiling and both are daily
 * emails. Same rollout rule as the briefing: nothing is sent until the deployment sets
 * ACTIVATION_REMINDER_ENABLED=1. `?activationReminder=dry` (with the cron secret) reports who is due
 * without sending, whatever the flag; `=off` skips it. Its own `cron-activation-reminder` heartbeat
 * is written only on a real run.
 *
 * THIRD, SAME FLAG: THE "CONFIRM YOUR EMAIL" REMINDER (2026-09-25).
 * lib/onboarding-retention/runConfirmEmailReminder.ts — at most two emails, ever, to an account that
 * never confirmed its address, each with a fresh link. It is the step before the one above (the
 * import refuses an unconfirmed account), so it shares ACTIVATION_REMINDER_ENABLED and the same
 * `?activationReminder=dry|off` switch, and writes its own `cron-confirm-email-reminder` heartbeat.
 * The two never write to one person on one morning: one needs a confirmed address, the other an
 * unconfirmed one.
 */
/*
 * FOURTH: FIND A LEAGUE SAVED-SEARCH ALERTS (2026-11-01).
 * lib/public-discovery/runSavedSearchAlerts.ts — re-runs each search a player saved and sends one
 * IN-APP notification when new leagues match. No email, and it only reaches people who asked by
 * saving a search, so it needs no rollout flag. Same reason for riding here as the reminders: the
 * cron registry is at its ceiling and this is daily. Its own `cron-find-league-saved-searches`
 * heartbeat, written only when a search was due; `?savedSearches=off` skips it.
 */
async function savedSearchPhase(mode: string): Promise<SavedSearchAlertsRun | { ran: false; reason: 'off' | 'error'; error?: string }> {
  if (mode === 'off') return { ran: false, reason: 'off' }
  const started = Date.now()
  try {
    const run = await runSavedSearchAlerts({ baseUrl: getBaseUrl(), budgetMs: 60_000 })
    // Like the reminders' heartbeats, written only when there was something to check.
    if (run.due === 0) return run
    await recordSyncJobRun(
      { jobName: 'cron-find-league-saved-searches', trigger: 'cron' },
      {
        rowsRead: run.due,
        rowsWritten: run.alerted,
        rowsSkipped: run.due - run.checked,
        errors: run.errors,
        status: run.errors.length > 0 ? 'partial' : 'success',
        metadata: { checked: run.checked, budgetExhausted: run.budgetExhausted },
      },
      Date.now() - started,
    )
    return run
  } catch (err) {
    // Never allowed to fail the briefing it rides on.
    const message = err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160)
    console.error('[cron/morning-briefing] saved-search alerts failed:', message)
    return { ran: false, reason: 'error', error: message }
  }
}

/*
 * FIFTH: DAILY BLOG DRAFTS (2026-11-15).
 * lib/automated-blog/daily/runDailyBlogDrafts.ts — up to two "fantasy standouts" DRAFTS a day from
 * last night's NBA/NHL box scores, each game checked against its final score and each draft checked
 * so it names no number or player outside those facts. Drafts only: a person publishes from the blog
 * admin. 12:00 UTC is after the 07:00 UTC stat-lines import. `BLOG_DAILY_DRAFTS=off` stops it;
 * `?blogDrafts=dry` reports what it would write without calling the model, `=off` skips one fire.
 * Its own `cron-blog-daily-drafts` heartbeat, written whenever it ran.
 */
async function blogDraftPhase(mode: string): Promise<DailyDraftReport | { ran: false; reason: 'error'; error: string }> {
  const started = Date.now()
  try {
    const report = await runDailyBlogDrafts({ mode: parseDailyDraftMode(mode) })
    if (!report.ran) return report
    const failures = report.skipped.filter((s) => s.reason === 'generation_failed' || s.reason === 'save_failed')
    await recordSyncJobRun(
      { jobName: 'cron-blog-daily-drafts', trigger: 'cron' },
      {
        rowsRead: report.created.length + report.wouldCreate.length + report.skipped.length,
        rowsWritten: report.created.length,
        rowsSkipped: report.skipped.length,
        errors: failures.map((s) => `${s.sport}: ${s.reason}${s.detail ? ` (${s.detail})` : ''}`),
        status: failures.length > 0 ? 'partial' : 'success',
        metadata: { date: report.date, created: report.created, wouldCreate: report.wouldCreate, skipped: report.skipped },
      },
      Date.now() - started,
    )
    return report
  } catch (err) {
    // Never allowed to fail the briefing it rides on.
    const message = err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160)
    console.error('[cron/morning-briefing] daily blog drafts failed:', message)
    return { ran: false, reason: 'error', error: message }
  }
}

type ActivationReport = ActivationReminderRun | { ran: false; reason: 'disabled' | 'off' | 'error'; error?: string }

async function reminderPhase(
  mode: string,
  jobName: 'cron-activation-reminder' | 'cron-confirm-email-reminder',
  runReminder: (opts: { dryRun: boolean }) => Promise<ActivationReminderRun>,
): Promise<ActivationReport> {
  if (mode === 'off') return { ran: false, reason: 'off' }
  const dryRun = mode === 'dry'
  if (!dryRun && process.env.ACTIVATION_REMINDER_ENABLED !== '1') return { ran: false, reason: 'disabled' }
  const started = Date.now()
  try {
    const run = await runReminder({ dryRun })
    if (!dryRun) {
      await recordSyncJobRun(
        { jobName, trigger: 'cron' },
        {
          rowsRead: run.candidates,
          rowsWritten: run.sent,
          rowsSkipped: run.notReached,
          errors: run.errors,
          status: run.failed > 0 ? 'partial' : 'success',
          metadata: { due: run.due, skipped: run.skipped },
        },
        Date.now() - started,
      )
    }
    return run
  } catch (err) {
    // Never allowed to fail the briefing it rides on.
    const message = err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160)
    console.error(`[cron/morning-briefing] ${jobName} failed:`, message)
    return { ran: false, reason: 'error', error: message }
  }
}

const SEEN_PREFIX = 'briefing-sent:v1:'
const SEEN_TTL_MS = 7 * 24 * 60 * 60 * 1000

function todayKey(userId: string): string {
  return `${SEEN_PREFIX}${userId}:${new Date().toISOString().slice(0, 10)}`
}

async function alreadySent(key: string): Promise<boolean> {
  const row = await prisma.sportsDataCache.findUnique({ where: { cacheKey: key } }).catch(() => null)
  return Boolean(row)
}
async function markSent(key: string): Promise<void> {
  const data = { version: 1, sentAt: new Date().toISOString() } as unknown as object
  await prisma.sportsDataCache
    .upsert({
      where: { cacheKey: key },
      update: { data, expiresAt: new Date(Date.now() + SEEN_TTL_MS) },
      create: { cacheKey: key, data, expiresAt: new Date(Date.now() + SEEN_TTL_MS) },
    })
    .catch(() => null)
}

function escapeHtml(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function briefingHtml(center: CommandCenterPayload): string {
  const parts: string[] = []
  if (center.feed.length > 0) {
    parts.push(
      `<b>Needs your call (${center.feed.length}):</b><br>` +
        center.feed
          .slice(0, 6)
          .map((f) => `• <b>${escapeHtml(f.leagueName)}</b> — ${escapeHtml(f.title)} <i>(via ${escapeHtml(f.engine)})</i>`)
          .join('<br>'),
    )
  } else {
    parts.push('<b>All clear</b> — no pending decisions across your leagues this morning.')
  }
  if (center.week.projectedCount > 0) {
    parts.push(
      `<b>Your week:</b> favored in ${center.week.favoredCount} of ${center.week.projectedCount}.<br>` +
        center.week.matchups
          .filter((m) => m.winProb != null)
          .map(
            (m) =>
              `• ${escapeHtml(m.leagueName)}: <b>${m.winProb?.toFixed(0)}%</b> vs ${escapeHtml(m.oppName)}${m.pirate ? ' ☠ (pirate — a loss forfeits a player)' : ''}${m.rivalry ? ` · all-time ${m.rivalry.wins}–${m.rivalry.losses}` : ''}`,
          )
          .join('<br>'),
    )
  }
  if (center.portfolio.leagues.length > 0) {
    const movers = [...center.portfolio.risers.slice(0, 3), ...center.portfolio.fallers.slice(0, 3)]
    parts.push(
      `<b>Portfolio:</b> total roster value ${center.portfolio.totalValue.toLocaleString()} across ${center.portfolio.leagues.length} leagues.` +
        (movers.length > 0
          ? `<br>Movers (30d): ${movers
              .map((m) => `${escapeHtml(m.name)} ${m.trend30Day > 0 ? '+' : ''}${m.trend30Day.toLocaleString()}`)
              .join(', ')}`
          : '') +
        `<br>${fantasyCalcCreditMessages.en.source} <a href="${FANTASYCALC_SITE}">${FANTASYCALC_NAME}</a>`,
    )
  }
  const injured = center.exposure.rows.filter((r) => r.injury)
  if (injured.length > 0) {
    parts.push(
      `<b>Injury exposure:</b> ${injured
        .map((r) => `${escapeHtml(r.name)} (${escapeHtml(r.injury?.status ?? '')}) hits ${r.count} of your leagues`)
        .join('; ')}.`,
    )
  }
  parts.push(
    '<i>Every line above comes from your synced engines — Decision OS, trade grades, draft intel, the matchup model, market values, and Legacy. Open the dashboard for the full deck.</i>',
  )
  return parts.join('<br><br>')
}

function briefingSubject(center: CommandCenterPayload): string {
  const urgent = center.feed.filter((f) => f.severity === 'crit').length
  if (urgent > 0) return `Morning briefing: ${urgent} thing${urgent === 1 ? '' : 's'} need${urgent === 1 ? 's' : ''} your call`
  if (center.week.projectedCount > 0)
    return `Morning briefing: favored in ${center.week.favoredCount} of ${center.week.projectedCount} this week`
  return 'Your AllFantasy morning briefing'
}

async function sendBriefing(userId: string, email: string): Promise<'sent' | 'skipped' | 'failed'> {
  const key = todayKey(userId)
  if (await alreadySent(key)) return 'skipped'
  const center = await getCommandCenter(userId)
  if (!center || center.leaguesScanned === 0) return 'skipped'
  // sendTemplatedEmail sends the HTML as-is (briefingHtml escapes at the leaf),
  // so the section markup survives instead of being stripped into one flat
  // paragraph by sendNotificationEmail's tag strip.
  const baseUrl = getBaseUrl()
  const res = await sendTemplatedEmail({
    to: email,
    subject: briefingSubject(center),
    html: renderDigestEmail({
      eyebrow: 'Morning briefing',
      title: 'Your AllFantasy morning briefing',
      bodyHtml: briefingHtml(center),
      cta: { href: `${baseUrl}/dashboard`, label: 'Open the Command Center' },
      baseUrl,
    }),
  }).catch(() => ({ ok: false as const }))
  if (!res.ok) return 'failed'
  await markSent(key)
  return 'sent'
}

export async function GET(req: NextRequest) {
  const authHeader = req.headers.get('authorization') ?? ''
  const cronSecret = process.env.CRON_SECRET?.trim()
  const isCron = Boolean(cronSecret) && secretsMatch(`Bearer ${cronSecret}`, authHeader)

  if (isCron) {
    /*
     * THE WRAP SPANS THE FLAG CHECK, NOT JUST THE SWEEP.
     *
     * It used to start below the MORNING_BRIEFING_ENABLED early-return, so with the flag off this
     * route answered 200 and recorded NOTHING. The freshness monitor probes this job by
     * max(started_at) in sync_job_runs, so a disabled job and a job whose scheduler died look
     * exactly alike — and this one sat at 3.1 days stale while firing correctly every single day.
     *
     * `withSyncJobRun` writes its row before the body runs, so the heartbeat now survives every
     * outcome: flag off, no league owners, or the platform killing the function at maxDuration
     * (which executes no user code afterwards, leaving started_at as the only evidence).
     *
     * Exactly the bug draft-tick had, for exactly the same reason: a wrap placed below an early
     * return only covers the path someone happened to be thinking about.
     */
    const outcome = await withSyncJobRun(
      { jobName: 'cron-morning-briefing', trigger: 'cron' },
      async () => {
        if (process.env.MORNING_BRIEFING_ENABLED !== '1') {
          return { enabled: false as const, candidates: 0, sent: 0, failed: 0 }
        }

        const owners = await prisma.league.findMany({
          where: { platform: 'sleeper', platformLeagueId: { not: '' } },
          select: { userId: true },
          distinct: ['userId'],
          take: 100,
        })
        const userIds = [...new Set(owners.map((o) => o.userId).filter((v): v is string => Boolean(v)))]
        const users = await prisma.appUser
          .findMany({ where: { id: { in: userIds } }, select: { id: true, email: true } })
          .catch(() => [] as { id: string; email: string | null }[])

        let sent = 0
        let failed = 0
        for (const u of users) {
          if (!u.email) continue
          const r = await sendBriefing(u.id, u.email)
          if (r === 'sent') sent += 1
          if (r === 'failed') failed += 1
        }
        return { enabled: true as const, candidates: users.length, sent, failed }
      },
      (r) =>
        r.enabled
          ? {
              rowsRead: r.candidates,
              rowsWritten: r.sent,
              errors: r.failed > 0 ? [`${r.failed} briefing email(s) failed to send`] : [],
            }
          : // Deliberately inert, not broken. `success` keeps a disabled job out of the failure
            // telemetry while the heartbeat still proves the scheduler fired.
            { status: 'success' as const, metadata: { disabled: true, reason: 'MORNING_BRIEFING_ENABLED is not 1' } },
    )

    // `req.url`, not `req.nextUrl`: this handler is also called with a plain Request.
    const reminderMode = (new URL(req.url).searchParams.get('activationReminder') ?? '').trim().toLowerCase()
    const activationReminder = await reminderPhase(reminderMode, 'cron-activation-reminder', runActivationReminder)
    const confirmEmailReminder = await reminderPhase(reminderMode, 'cron-confirm-email-reminder', runConfirmEmailReminder)
    const savedSearchMode = (new URL(req.url).searchParams.get('savedSearches') ?? '').trim().toLowerCase()
    const savedSearches = await savedSearchPhase(savedSearchMode)
    const blogDrafts = await blogDraftPhase(new URL(req.url).searchParams.get('blogDrafts') ?? '')

    // Response bodies are unchanged from before the wrap moved — callers see exactly what they did.
    // A reminder's report is added only once it does something: while they are disabled (the
    // default) the body is byte-for-byte what it was.
    const isDisabled = (r: ActivationReport) => 'reason' in r && r.reason === 'disabled'
    const reminderReport = {
      ...(isDisabled(activationReminder) ? {} : { activationReminder }),
      ...(isDisabled(confirmEmailReminder) ? {} : { confirmEmailReminder }),
      // Only once there is something to say, so a day with no saved searches leaves the body as it was.
      ...('due' in savedSearches && savedSearches.due === 0 ? {} : { savedSearches }),
      // Same rule: switched off, it leaves the body as it was.
      ...(!blogDrafts.ran && blogDrafts.reason !== 'error' ? {} : { blogDrafts }),
    }
    if (!outcome.enabled) {
      return NextResponse.json({
        mode: 'cron' as const,
        enabled: false,
        note: 'Set MORNING_BRIEFING_ENABLED=1 to enable the daily sweep.',
        ...reminderReport,
      })
    }
    return NextResponse.json({
      mode: 'cron' as const,
      enabled: true,
      candidates: outcome.candidates,
      sent: outcome.sent,
      failed: outcome.failed,
      ...reminderReport,
    })
  }

  const session = (await getServerSession(authOptions as never)) as {
    user?: { id?: string; email?: string | null }
  } | null
  const userId = session?.user?.id
  const email = session?.user?.email
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!email) return NextResponse.json({ error: 'No email on your account' }, { status: 400 })

  const result = await sendBriefing(userId, email)
  return NextResponse.json({ mode: 'manual' as const, result })
}
