import { gameAlertDeadline } from "./gameAlertFreshness"
import { readBracketAlerts } from "@/lib/playoffs/bracketExperience"
import { emailWithheldByUnsubscribe } from "@/lib/email/emailSubscription"
/**
 * NOTIFICATION OUTBOX RELAY — the delivery half of `notification_outbox`.
 *
 * WHY THIS EXISTS
 * `lib/automation/notifications.ts` has said this since it was written:
 *
 *     "Phase 1 — persist-only outbox. Twilio / Resend dispatch reads from this table in a later
 *      worker."
 *
 * That worker was never built. The table has been write-only for its entire life: measured
 * 2026-08-30, production held 4 rows, every one `status: 'pending'` with `attemptCount: 0` and the
 * newest dated 2026-06-21. Zero attempts is the tell — nothing had ever *tried* and failed, so
 * this was never a delivery bug, it was an absent consumer.
 *
 * The only thing in the repo named like a relay is `app/api/e2e/run-relay`, which is test-gated and
 * drains a DIFFERENT table — `lib/events/outboxStore.ts` reads `eventOutbox`/`domainEvent`, the
 * domain-event outbox. Grepping for "relay" finds it and looks like coverage. It is not.
 *
 * ⚠ WHAT THIS BLOCKS IF IT STOPS. `processLeagueWaiversJob` enqueues its league-chat announcement
 * here. It used to enqueue per-claim won/lost bell entries too; those were removed 2026-09-14 as a
 * duplicate of `onWaiverRunComplete`'s dispatcher announcement, which — unlike this relay — reads
 * the user's notification settings. Claim results therefore no longer depend on this relay.
 *
 * DESIGN NOTES, each one a failure this repo has already had:
 *
 *   CLAIM BEFORE SEND. Rows are moved `pending -> sending` with a conditional `updateMany` before
 *   anything is dispatched. Two overlapping runs (the fast tier can be superseded mid-window)
 *   would otherwise both read the same pending row and send twice. The update's own count is the
 *   claim receipt; we only process what we actually claimed.
 *
 *   NEVER SWALLOW A SEND FAILURE INTO A SUCCESS. A channel that cannot be delivered is written
 *   `failed` with `lastError` populated, not quietly dropped. `sms` has no configured provider, so
 *   it fails loudly with a reason rather than being skipped.
 *
 *   `sentAt` IS THE FRESHNESS PROBE. `scripts/cron-freshness-check.mjs` probes this job on
 *   `max(sentAt)`. A queue that is written but never drained is exactly the silent failure the
 *   monitor exists to catch, and it had no probe.
 */
import { prisma } from "@/lib/prisma"
import { sendTemplatedEmail } from "@/lib/resend-client"
import { getSettingsProfile } from "@/lib/user-settings"
import { resolveNotificationPreferences } from "@/lib/notification-settings/NotificationPreferenceResolver"
import { decidePush } from "./pushGate"
import { quietHoursSuppression } from "./quietHours"
import { isCategoryAllowedForLeague } from "./leagueOverrides"
import { isUndeliverableEmailDomain } from "@/lib/email/undeliverableDomains"
import { pushTagFor } from "./pushTag"
import type { NotificationCategoryId, NotificationPreferences } from "@/lib/notification-settings/types"
import { sendNotificationEmail } from "@/lib/resend-client"
import { sendPushToUser } from "@/lib/push-notifications/push-service"
import { decideFatigue } from "./fatigueBudget"

/** Terminal-ish states this relay writes back. `pending` means "retry on the next pass". */
export type RelayRowOutcome = "sent" | "retry" | "failed" | "skipped"

export type RelayResult = {
  claimed: number
  sent: number
  retried: number
  failed: number
  skipped: number
  byChannel: Record<string, { sent: number; failed: number; retried: number; skipped: number }>
  errors: string[]
}

export type RelayOptions = {
  /** Hard cap per invocation. Keeps a backlog from blowing the route's maxDuration. */
  limit?: number
  now?: Date
  /** Claim and report without dispatching. Used by the route's `?dryRun=1`. */
  dryRun?: boolean
}

type OutboxRow = {
  id: string
  leagueId: string | null
  userId: string | null
  channel: string
  eventType: string
  title: string
  body: string
  attemptCount: number
  maxAttempts: number
  metadata: unknown
  createdAt: Date
}

function emptyChannelTally() {
  return { sent: 0, failed: 0, retried: 0, skipped: 0 }
}

function actionHrefFrom(metadata: unknown): string | undefined {
  if (!metadata || typeof metadata !== "object") return undefined
  const href = (metadata as Record<string, unknown>).actionHref
  return typeof href === "string" && href.trim() ? href.trim() : undefined
}

function actionLabelFrom(metadata: unknown): string | undefined {
  if (!metadata || typeof metadata !== "object") return undefined
  const label = (metadata as Record<string, unknown>).actionLabel
  return typeof label === "string" && label.trim() ? label.trim() : undefined
}

/**
 * Deliver one row. Returns the outcome plus an error string when there is one.
 *
 * A `skipped` outcome means the row can never be delivered as addressed — an email with no
 * recipient, a league-chat post for a league that no longer exists. Those are recorded as `failed`
 * by the caller with the reason attached, because a row nobody will ever look at again should not
 * sit in `pending` forever pretending it is queued.
 */
async function deliver(row: OutboxRow): Promise<{ outcome: RelayRowOutcome; error?: string; retrySubscriptionIds?: string[] }> {
  /*
   * R7 — the fatigue budget, enforced HERE because this is the one point every channel passes
   * through. Putting it in a producer would protect only that producer; the outbox is where
   * waivers, trades, Chimmy alerts and marketing all converge.
   *
   * ⚠ IT WIDENS `skipped` SLIGHTLY, AND THAT IS DELIBERATE. Everything else marked `skipped`
   * here can NEVER be delivered as addressed. A fatigue suppression could have been delivered
   * yesterday and may be deliverable tomorrow. `retry` is the wrong outcome anyway — it would
   * burn `attemptCount` on a row that is not failing, and eventually mark it `failed`, turning a
   * deliberate policy decision into a fake error. Terminal-and-not-an-error is the honest shape,
   * and the reason lands in `lastError` so the suppression is auditable rather than silent.
   *
   * ⚠ AND IT IS CHECKED BEFORE THE CHANNEL SWITCH, not inside one branch, so a user cannot be
   * over budget on email and under it on push for the same flood.
   */
  const fatigue = await decideFatigue(row)
  if (fatigue.suppress) return { outcome: "skipped", error: fatigue.reason }

  const metadata = row.metadata && typeof row.metadata === 'object' ? row.metadata as Record<string, unknown> : {}
  if (row.eventType.startsWith('pirate_claim_') && typeof metadata.pirateClaimId === 'string') {
    const claim = await prisma.pirateClaim.findUnique({ where: { id: metadata.pirateClaimId }, select: { status: true } })
    // A reopened steal waits on the winner's pick again, so both managers' notices hold only until it is made.
    const expectedStatus = row.eventType === 'pirate_claim_created' || row.eventType.startsWith('pirate_claim_restored')
      ? 'awaiting_selection'
      : row.eventType.startsWith('pirate_claim_counter') ? 'countered'
        : 'pending'
    if (claim?.status !== expectedStatus) return { outcome: 'skipped', error: 'pirate claim is no longer awaiting this action' }
  }
  const deadline = gameAlertDeadline(row.eventType, row.createdAt, metadata.expiresAt)
  if (deadline !== undefined && deadline <= Date.now()) {
    return { outcome: 'skipped', error: 'notification expired before delivery' }
  }
  // A reminder is queued well before kickoff. The manager may have saved since then.
  if (row.eventType === 'pirate_protection_reminder' && row.leagueId && metadata.pirateProtection) {
    const { seasonId, week, rosterId } = metadata.pirateProtection as Record<string, unknown>
    if (typeof seasonId !== 'string' || typeof week !== 'number' || !Number.isInteger(week) || typeof rosterId !== 'string') {
      return { outcome: 'skipped', error: 'invalid Pirate protection period' }
    }
    const saved = await prisma.pirateProtectionSet.findUnique({
      where: { leagueId_seasonId_week_rosterId: { leagueId: row.leagueId, seasonId, week, rosterId } },
      select: { status: true, playerIds: true },
    })
    if (saved && (saved.status === 'void' || (Array.isArray(saved.playerIds) && saved.playerIds.length > 0))) {
      return { outcome: 'skipped', error: 'Pirate protection reminder no longer needed' }
    }
  }
  const category = metadata.notificationCategory as NotificationCategoryId | undefined
  // Durable dispatcher rows re-evaluate current preferences at retry time.
  if (category && row.userId && (row.channel === 'push' || row.channel === 'email' || row.channel === 'in_app')) {
    const profile = await getSettingsProfile(row.userId)
    if (!profile) return { outcome: 'skipped', error: 'profile unavailable' }
    if (row.eventType === 'bracket_personal_update') {
      if (typeof metadata.challengeId !== 'string') return { outcome: 'skipped', error: 'bracket scope missing' }
      const personal = readBracketAlerts(profile.notificationPreferences, metadata.challengeId)
      const keys = { missing: 'missingPicks', lock: 'locks', result: 'results', rank: 'rankChanges' } as const
      const kinds = Array.isArray(metadata.bracketAlertKinds) ? metadata.bracketAlertKinds : []
      if (!personal.enabled || !kinds.length || !kinds.every(k => typeof k === 'string' && k in keys && personal[keys[k as keyof typeof keys]])) return { outcome: 'skipped', error: 'bracket alerts muted' }
      if (personal.spoilerSafe && metadata.spoilerSafe !== true) return { outcome: 'skipped', error: 'spoiler preference changed' }
    }
    const prefs = resolveNotificationPreferences(profile.notificationPreferences as NotificationPreferences | null)
    const cat = prefs.categories?.[category]
    if (!prefs.globalEnabled || !cat?.enabled || !isCategoryAllowedForLeague(prefs, category, row.leagueId)) {
      return { outcome: 'skipped', error: 'notifications muted' }
    }
    if (row.channel === 'in_app' && !cat.inApp) {
      return { outcome: 'skipped', error: 'in-app notifications muted' }
    }
    if (row.channel !== 'in_app') {
      const quiet = quietHoursSuppression(prefs.quietHours, new Date(), metadata.severity === 'high' ? 'high' : 'medium', profile.timezone)
      if (quiet.push) return { outcome: 'skipped', error: 'quiet hours; retained in app' }
    }
    if (row.channel === 'email' && (!cat.email || !profile.email || isUndeliverableEmailDomain(profile.email) || emailWithheldByUnsubscribe(profile.emailSubscription, category))) {
      return { outcome: 'skipped', error: 'email unavailable or muted' }
    }
    if (row.channel === 'push') {
      const decision = decidePush(profile.notificationPreferences as NotificationPreferences | null, {
        category, leagueId: row.leagueId, severity: metadata.severity === 'high' ? 'high' : 'medium', fallbackTimezone: profile.timezone,
      })
      if (!decision.allowed) return decision.reason === 'quiet_hours'
        ? { outcome: 'skipped', error: 'quiet hours; retained in app' } : { outcome: 'skipped', error: decision.reason }
    }
  }

  switch (row.channel) {
    case "email": {
      if (!row.userId) return { outcome: "skipped", error: "email row has no userId" }
      const user = await prisma.appUser.findUnique({
        where: { id: row.userId },
        select: { email: true },
      })
      if (!user?.email) return { outcome: "skipped", error: `no email for user ${row.userId}` }

      const designed = metadata.emailOverride as { subject: string; html: string } | undefined
      const res = designed ? await sendTemplatedEmail({ to: user.email, subject: designed.subject, html: designed.html }) : await sendNotificationEmail({
        to: user.email,
        subject: row.title,
        bodyHtml: row.body,
        actionHref: actionHrefFrom(row.metadata),
        actionLabel: actionLabelFrom(row.metadata),
      })
      return res.ok ? { outcome: "sent" } : { outcome: "retry", error: res.error ?? "send failed" }
    }

    case "push": {
      if (!row.userId) return { outcome: "skipped", error: "push row has no userId" }
      const pirate = row.eventType.startsWith('pirate_')
      const retryIds = pirate && row.attemptCount > 0 && Array.isArray(metadata.retrySubscriptionIds)
        ? metadata.retrySubscriptionIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
        : undefined
      const results = await sendPushToUser(row.userId, {
        title: row.title,
        body: row.body,
        href: actionHrefFrom(row.metadata),
        type: row.eventType,
        expiresAt: deadline === undefined ? undefined : new Date(deadline).toISOString(),
        leagueId: row.leagueId,
        // Each Pirate row has a stable ID per action and recipient. Separate claims must coexist.
        tag: pirate ? row.id : pushTagFor(category ?? row.eventType, metadata),
        imageUrl: typeof metadata.imageUrl === "string" ? metadata.imageUrl : null,
        iconUrl: typeof metadata.iconUrl === "string" ? metadata.iconUrl : null,
      }, retryIds ? { retrySubscriptionIds: retryIds } : undefined)
      /*
       * No subscriptions is a legitimate end state, not a failure: the user has simply never
       * granted push. Retrying it every five minutes until maxAttempts would burn the queue on
       * users who will never receive push at all.
       */
      // A partial retry implies at least one device already accepted this row.
      if (retryIds && results.every(r => r.ok || r.error === 'Subscription expired')) return { outcome: 'sent' }
      if (results.length === 0) return { outcome: "skipped", error: "no push subscriptions" }
      if (results.every(r => !r.ok && r.error === 'Subscription expired')) return { outcome: 'skipped', error: 'all subscriptions expired' }
      if (results.every((r) => r.ok || r.error === 'Subscription expired')) return { outcome: "sent" }
      const failed = results.filter(r => !r.ok && r.error !== 'Subscription expired')
      const failedIds = failed.flatMap(r => r.subscriptionId ? [r.subscriptionId] : [])
      return {
        outcome: "retry",
        error: failed[0]?.error ?? "push delivery failed",
        retrySubscriptionIds: pirate && results.some(r => r.ok) && failedIds.length === failed.length ? failedIds : undefined,
      }
    }

    case "in_app": {
      if (!row.userId) return { outcome: "skipped", error: "in_app row has no userId" }
      await prisma.platformNotification.create({
        data: {
          userId: row.userId,
          leagueId: row.leagueId,
          type: row.eventType,
          title: row.title,
          body: row.body,
          meta: (row.metadata ?? undefined) as never,
        },
      })
      return { outcome: "sent" }
    }

    case "league_chat": {
      if (!row.leagueId) return { outcome: "skipped", error: "league_chat row has no leagueId" }
      /*
       * `LeagueChatMessage.userId` is required and FKs to AppUser, so a system post needs a real
       * author. The league owner is the established stand-in — `lib/league/faqGenerator.ts` posts
       * announcements the same way, tagged in metadata rather than by a synthetic user.
       */
      const league = await prisma.league.findUnique({
        where: { id: row.leagueId },
        select: { userId: true },
      })
      if (!league?.userId) {
        return { outcome: "skipped", error: `league ${row.leagueId} has no owner to post as` }
      }
      await prisma.leagueChatMessage.create({
        data: {
          leagueId: row.leagueId,
          userId: league.userId,
          message: row.body,
          type: "host_announcement",
          metadata: {
            senderIsHost: true,
            contentType: "automation_notification",
            eventType: row.eventType,
            title: row.title,
            outboxId: row.id,
          },
        },
      })
      return { outcome: "sent" }
    }

    case "sms":
      /* No SMS provider is wired. Fail with the reason rather than dropping the row — a channel
       * nobody implemented should be visible in `lastError`, not invisible in `pending`. */
      return { outcome: "skipped", error: "sms channel has no configured provider" }

    default:
      return { outcome: "skipped", error: `unknown channel '${row.channel}'` }
  }
}

/**
 * Drain one batch of the notification outbox.
 *
 * Safe to call concurrently: the claim step is a conditional `updateMany`, so a row can only be
 * taken by one caller.
 */
export async function relayNotificationOutbox(options: RelayOptions = {}): Promise<RelayResult> {
  const now = options.now ?? new Date()
  const limit = Math.max(1, Math.min(options.limit ?? 100, 500))

  const result: RelayResult = {
    claimed: 0,
    sent: 0,
    retried: 0,
    failed: 0,
    skipped: 0,
    byChannel: {},
    errors: [],
  }

  if (!options.dryRun) await prisma.notificationOutbox.updateMany({
    where: { status: 'sending', updatedAt: { lt: new Date(now.getTime() - 10 * 60_000) } },
    data: { status: 'pending', lastError: 'Recovered expired delivery lease' },
  })
  const due = await prisma.notificationOutbox.findMany({
    where: {
      status: "pending",
      OR: [{ sendAfter: null }, { sendAfter: { lte: now } }],
    },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { id: true },
  })
  if (due.length === 0) return result

  const ids = due.map((r) => r.id)

  if (options.dryRun) {
    result.claimed = ids.length
    return result
  }

  /* THE CLAIM. `status: "pending"` in the where clause is what makes this safe under concurrency —
   * a row already taken by another run no longer matches and is not re-sent. */
  const claimedIds: string[] = []
  for (const id of ids) {
    const claim = await prisma.notificationOutbox.updateMany({
      where: { id, status: "pending" }, data: { status: "sending", updatedAt: now },
    })
    if (claim.count) claimedIds.push(id)
  }
  if (!claimedIds.length) return result

  const rows = (await prisma.notificationOutbox.findMany({
    where: { id: { in: claimedIds }, status: "sending" },
    select: {
      id: true,
      leagueId: true,
      userId: true,
      channel: true,
      eventType: true,
      title: true,
      body: true,
      attemptCount: true,
      maxAttempts: true,
      metadata: true,
      createdAt: true,
    },
  })) as OutboxRow[]

  result.claimed = rows.length

  const deliverRow = async (row: OutboxRow) => {
    const tally = (result.byChannel[row.channel] ??= emptyChannelTally())
    const attempt = row.attemptCount + 1

    let outcome: RelayRowOutcome
    let error: string | undefined
    let retrySubscriptionIds: string[] | undefined
    try {
      const d = await deliver(row)
      retrySubscriptionIds = d.retrySubscriptionIds
      outcome = d.outcome
      error = d.error
    } catch (e) {
      outcome = "retry"
      error = e instanceof Error ? e.message : String(e)
    }

    if (outcome === "sent") {
      await prisma.notificationOutbox.update({
        where: { id: row.id },
        data: { status: "sent", sentAt: new Date(), attemptCount: attempt, lastError: null },
      })
      result.sent += 1
      tally.sent += 1
      return
    }

    if (outcome === "skipped") {
      /* Undeliverable as addressed. Terminal — see the note on `deliver`. */
      await prisma.notificationOutbox.update({
        where: { id: row.id },
        data: { status: "failed", attemptCount: attempt, lastError: (error ?? "skipped").slice(0, 500) },
      })
      result.skipped += 1
      tally.skipped += 1
      if (error) result.errors.push(`${row.channel}/${row.id}: ${error}`)
      return
    }

    if (error === 'quiet hours') {
      await prisma.notificationOutbox.update({ where: { id: row.id }, data: {
        status: 'pending', sendAfter: new Date(now.getTime() + 15 * 60_000), lastError: error,
      } })
      result.retried++; tally.retried++
      return
    }
    // Transient. Back to pending until maxAttempts is spent, then terminal.
    const exhausted = attempt >= row.maxAttempts
    await prisma.notificationOutbox.update({
      where: { id: row.id },
      data: {
        status: exhausted ? "failed" : "pending",
        ...(!exhausted && retrySubscriptionIds
          ? { metadata: { ...(row.metadata as object), retrySubscriptionIds } }
          : {}),
        attemptCount: attempt,
        lastError: (error ?? "unknown error").slice(0, 500),
      },
    })
    if (exhausted) {
      result.failed += 1
      tally.failed += 1
    } else {
      result.retried += 1
      tally.retried += 1
    }
    if (error) result.errors.push(`${row.channel}/${row.id}: ${error}`)
  }

  let next = 0
  await Promise.all(Array.from({ length: Math.min(8, rows.length) }, async () => {
    while (next < rows.length) await deliverRow(rows[next++]!)
  }))

  return result
}
