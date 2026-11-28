import "server-only"
import { createHash } from 'node:crypto'
import { recordSportsDelivery } from "./sportsDeliveryAudit"
import { deliverDurably } from "./durableTransport"
import { allowsLeagueEventSms, emailsByDefaultForEvent } from "./channelPolicy"
import { createPlatformNotification } from "@/lib/platform/notification-service"
import { getSettingsProfile } from "@/lib/user-settings"
import { resolveNotificationPreferences, resolvePushDevices } from "@/lib/notification-settings/NotificationPreferenceResolver"
import { getDeliveryMethodAvailability } from "@/lib/notification-settings/DeliveryMethodResolver"
import type { NotificationCategoryId, NotificationPreferences } from "@/lib/notification-settings/types"
import { sendNotificationEmail, sendTemplatedEmail } from "@/lib/resend-client"
import { sendSms } from "@/lib/twilio-client"
import { hasSmsConsent } from "@/lib/sms/smsConsent"
import { reserveSmsToday } from "@/lib/notifications/smsDailyCap"
import { gameAlertDeadline } from "./gameAlertFreshness"
import { sendPushToUser } from "@/lib/push-notifications"
import { decidePush } from "@/lib/notifications/pushGate"
import { retryWithBackoff } from "@/lib/error-handling"
import { isUndeliverableEmailDomain } from "@/lib/email/undeliverableDomains"
import { shouldSuppressTokenMonetizationNotification } from "@/lib/notifications/tokenMonetizationNotificationBypass"
import { quietHoursSuppression } from "@/lib/notifications/quietHours"
import { isCategoryAllowedForLeague } from "@/lib/notifications/leagueOverrides"
import { pushTagFor } from "@/lib/notifications/pushTag"
import { emailWithheldByUnsubscribe } from "@/lib/email/emailSubscription"
import { prisma } from "@/lib/prisma"

import type { NotificationDeliveryReceipt, DeliveryChannelOutcome } from './deliveryReceipt'
export type DispatchNotificationParams = {
  /** Opt-in durable receipts. Await push results only for callers that request tracking. */
  onDeliveryReceipt?: (receipt: NotificationDeliveryReceipt) => Promise<void>
  userIds: string[]
  category: NotificationCategoryId
  productType?: "shared" | "app" | "bracket" | "legacy"
  type: string
  title: string
  body?: string
  actionHref?: string
  actionLabel?: string
  /** When set, stored on `PlatformNotification.leagueId` for filtering and analytics. */
  leagueIds?: string[]
  leagueId?: string | null
  meta?: Record<string, unknown>
  severity?: "low" | "medium" | "high"
  /** When set, `PlatformNotification.sourceKey` = `${dedupePrefix}:${userId}` to reduce duplicate in-app rows. */
  dedupePrefix?: string
  /**
   * Opt-out specific transport channels for this dispatch call.
   * Used by ChimmyAlertEngine to respect per-alert channel filtering
   * (e.g. when applyChannelPrefs has already stripped email/sms/push).
   */
  skipChannels?: { inApp?: boolean; email?: boolean; sms?: boolean; push?: boolean }
  /**
   * A fully designed email for this dispatch — subject + leaf-escaped HTML from
   * a real renderer (the draftEmails / tradeGradeEmail family). Sent through
   * sendTemplatedEmail instead of the plain-paragraph sendNotificationEmail
   * wrapper, behind exactly the same category / availability /
   * undeliverable-domain gates. Content is per-recipient, so pass it only on
   * single-user dispatches.
   */
  emailOverride?: { subject: string; html: string }
  /**
   * The text to SMS instead of `title` + `body`. Pass it whenever `body` carries words another
   * user wrote (broadcasts, chat, DMs): the A2P campaign covers notifications, and carriers
   * treat user-generated content over SMS as its own risk class — so the text says THAT there
   * is a message and where, and the words stay in-app, email and push.
   */
  smsBody?: string
}

/** One `sent` row per text in notification_outbox, for lib/admin-dashboard/NotificationVolumeService. Best effort. */
async function recordSmsSent(input: { userId: string; leagueId: string | null; type: string; title: string; category: NotificationCategoryId }): Promise<void> {
  try {
    const now = new Date()
    await prisma.notificationOutbox.create({ data: {
      userId: input.userId, leagueId: input.leagueId, channel: "sms", eventType: input.type, title: input.title.slice(0, 200), body: "",
      status: "sent", sentAt: now, attemptCount: 1, metadata: { notificationCategory: input.category, loggedOnly: true },
    } })
  } catch {
    console.warn("[NotificationDispatcher] SMS log write failed", { type: input.type })
  }
}

/** Claim an event before texting so retries and concurrent requests cannot charge twice. */
async function claimSmsEvent(userId: string, eventKey: string): Promise<string | null> {
  const key = `notification-sms:${createHash('sha256').update(`${eventKey}:${userId}`).digest('hex')}`
  try {
    await prisma.sportsDataCache.create({ data: {
      cacheKey: key, expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), data: { sentAt: new Date().toISOString() },
    } })
    return key
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') return null
    console.error('[NotificationDispatcher] SMS event claim failed', { userId, eventKey, error })
    return null
  }
}

/**
 * Single entry point for notifications: in-app + optional email and SMS
 * per user preferences and delivery availability (email/phone).
 */
export type DispatchNotificationResult = { requested: number; suppressed: number; delivered: number; failed: number }
export async function dispatchNotification(params: DispatchNotificationParams): Promise<DispatchNotificationResult> {
  const tally = { requested: new Set(params.userIds).size, suppressed: 0, delivered: 0, failed: 0 }
  const {
    userIds,
    category,
    productType = "app",
    type,
    title,
    body,
    actionHref,
    actionLabel,
    leagueId,
    meta,
    severity = "medium",
    dedupePrefix,
    skipChannels,
    emailOverride,
  } = params

  const detectedAt = typeof meta?.detectedAt === "string" ? meta.detectedAt : new Date().toISOString()
  const recipients = [...new Set(userIds)]
  const dispatchToUser = async (userId: string) => {
    let transportFailed = false
    let inboxRowId: string | undefined
    const deviceDelivery: Record<string, { status: string }> = {}
    let inboxMeta: Record<string, unknown> | undefined
    const channels: NotificationDeliveryReceipt['channels'] = {
      inApp: {status:'unknown',reason:'evaluation_incomplete'}, email: {status:'unknown',reason:'evaluation_incomplete'},
      sms: {status:'unknown',reason:'evaluation_incomplete'}, push: {status:'unknown',reason:'evaluation_incomplete'},
    }
    const suppressAll = (reason: string) => { for (const channel of Object.keys(channels) as Array<keyof typeof channels>) channels[channel] = {status:'suppressed',reason} }
    const set = (channel:keyof typeof channels,outcome:DeliveryChannelOutcome) => { channels[channel]=outcome }
    try {
      if (
        shouldSuppressTokenMonetizationNotification(userId, {
          type,
          title,
          body,
          category,
        })
      ) {
        suppressAll('policy_bypass'); return
      }

      const profile = await getSettingsProfile(userId)
      if (!profile) { suppressAll('no_profile'); return }

      const prefs = resolveNotificationPreferences(
        profile.notificationPreferences as NotificationPreferences | null
      )
      if ((profile.notificationPreferences as NotificationPreferences | null)?.globalEnabled === false || !prefs.globalEnabled) { suppressAll('global_off'); return }

      const catPrefs = prefs.categories?.[category]
      if (!catPrefs?.enabled) { suppressAll('category_off'); return }

      /*
       * Per-league override (spec item 15: global by default, per-league where wanted).
       * Absence inherits the global answer — see leagueOverrides.ts, where treating a
       * missing entry as a decision would have silenced every league on deploy.
       */
      const eligibleLeagueIds = params.leagueIds?.filter(id => isCategoryAllowedForLeague(prefs, category, id))
      if (params.leagueIds?.length && !eligibleLeagueIds?.length) { suppressAll('league_muted'); return }
      const effectiveLeagueId = eligibleLeagueIds?.[0] ??
        leagueId ?? (meta && typeof meta.leagueId === "string" ? meta.leagueId : null)
      if (!isCategoryAllowedForLeague(prefs, category, effectiveLeagueId)) { suppressAll('league_muted'); return }

      const availability = getDeliveryMethodAvailability({
        hasEmail: !!profile.email,
        phoneVerified: !!profile.phoneVerifiedAt,
        smsConsented: hasSmsConsent(profile.notificationPreferences, profile.phone),
      })

      /*
       * Quiet hours (spec item 16), evaluated in the USER's timezone.
       *
       * ⚠ THIS SUPPRESSES EXTERNAL ALERTS (PUSH, EMAIL AND SMS). The in-app row below is a log; dropping it
       * would mean the user wakes to no record that anything happened and the unread
       * badge — which counts stored rows — under-reports their night. Quiet hours defer
       * a buzz, they do not delete history.
       *
       * The profile timezone is passed as the fallback because the stored preference's
       * own `timezone` was accepted by the API and never read by anything; see
       * quietHours.ts for what that silently did to every user who set one.
       */
      const quiet = quietHoursSuppression(
        prefs.quietHours,
        new Date(),
        severity,
        profile.timezone
      )

      if (catPrefs.inApp && availability.inApp && !skipChannels?.inApp) {
        inboxMeta = {
          ...(meta ?? {}),
          ...(eligibleLeagueIds ? { leagueIds: eligibleLeagueIds } : {}),
          notificationCategory: category,
          ...(actionHref && { actionHref, actionLabel: actionLabel ?? "Open" }),
        }
        const stored = await createPlatformNotification({
          userId,
          leagueId: effectiveLeagueId,
          productType,
          type,
          title,
          body: body ?? undefined,
          severity,
          sourceKey: dedupePrefix ? `${dedupePrefix}:${userId}` : undefined,
          meta: inboxMeta,
          onCreated: (id) => { inboxRowId = id },
        })
        set('inApp',{status:stored?'stored':'failed',reason:stored?'in_app_saved':'storage_failed'})
      } else set('inApp',{status:'suppressed',reason:skipChannels?.inApp?'caller_excluded':'channel_off'})

      const deadline = gameAlertDeadline(type, new Date(), meta?.expiresAt)
      const transportMessage = {
        userId, leagueId: effectiveLeagueId, eventType: type, title, body: body ?? title,
        eventKey: dedupePrefix ?? (typeof meta?.eventKey === 'string' ? meta.eventKey : undefined),
        metadata: { ...(meta ?? {}), notificationCategory: category, severity, actionHref, actionLabel,
          ...(deadline !== undefined ? { expiresAt: new Date(deadline).toISOString() } : {}),
          ...(emailOverride ? { emailOverride } : {}) },
      }
      const pushDelivery = (async () => {
      /*
       * Push goes through pushGate's rule, the same one every direct push sender uses, so a
       * switch honoured here cannot be ignored elsewhere. Since 2026-09-14 push has its own
       * per-category switch; a row without one follows in-app, as push always did.
       */
      const push = decidePush(profile.notificationPreferences as NotificationPreferences | null, {
        category,
        leagueId: effectiveLeagueId,
        severity,
        fallbackTimezone: profile.timezone,
      })
      if (push.allowed && !skipChannels?.push) {
        const payload = {
          title,
          body: body ?? undefined,
          href: actionHref,
          // One tag per category unless the caller names one per event — see pushTagFor.
          tag: pushTagFor(category, meta),
          type,
          expiresAt: transportMessage.metadata.expiresAt,
          // The service worker builds league-scoped action buttons from this; it was dropped here.
          leagueId: effectiveLeagueId,
          // A producer that has a picture (headshot, trade card) names it in meta.imageUrl.
          imageUrl: typeof meta?.imageUrl === "string" ? meta.imageUrl : null,
          // A producer with a face for it (a DM's sender) names it in meta.iconUrl.
          iconUrl: typeof meta?.iconUrl === "string" ? meta.iconUrl : null,
        }
        try {
          const outcome = await deliverDurably({ ...transportMessage, channel: 'push' }, async () => {
            const results = await sendPushToUser(userId, payload, { strictSubscriptionRead: true, devices: resolvePushDevices(prefs) })
            for (const device of ['mobile', 'desktop'] as const) {
              const attempts = results.filter((result) => result.device === device)
              if (attempts.length > 0) {
                const accepted = attempts.filter((result) => result.ok).length
                deviceDelivery[device] = { status: accepted === attempts.length ? 'accepted' : accepted ? 'partial' : 'failed' }
              }
            }
            const accepted = results.filter(r => r.ok).length
            set('push', results.length === 0 ? { status: 'suppressed', reason: 'no_subscriptions' } : {
              status: accepted === results.length ? 'accepted' : accepted > 0 ? 'partial' : 'failed',
              reason: accepted > 0 ? 'provider_accepted' : 'provider_failed', endpoints: results.length, acceptedEndpoints: accepted,
            })
            if (!results.length) return 'unavailable' as const
            if (results.some(r => !r.ok && r.error !== 'Subscription expired')) throw new Error('Push device handoff failed')
          })
          if (outcome === 'queued') set('push', { ...channels.push, status: 'delayed', reason: 'queued_for_retry' })
          if (outcome === 'existing') set('push', { status: 'unknown', reason: 'existing_transport_record' })
        } catch { transportFailed = true; set('push', {status:'failed',reason:'push_persistence_failed'}) }

      } else set('push',{status:'suppressed',reason:skipChannels?.push?'caller_excluded':!push.allowed?push.reason:'channel_off'})
      })()

      // Undeliverable domains (RFC-reserved fixture rows, example.com seeds)
      // never get a send — they only bounce and burn the sending domain.
      //
      // ⚠ AND AN UNSUBSCRIBED ADDRESS GETS NO ALERT EMAIL. Every notification email carries an
      // Unsubscribe link, which wrote `EmailPreference.unsubscribedAt` — and this dispatcher never
      // read it, so alerts kept arriving after the user had clicked it (found 2026-10-03). Account
      // notices (`system_account`) still send, as the unsubscribe page says; a failed read withholds.
      /*
       * Chimmy's weekly lineup check emails by default though `lineup_reminders` email starts off
       * (channelPolicy `emailsByDefaultForEvent`) — only while the person has not saved an email choice
       * for the category, so an explicit "off" stays off.
       */
      const savedEmailChoice = (profile.notificationPreferences as NotificationPreferences | null)?.categories?.[category]?.email
      const emailOn = catPrefs.email || (savedEmailChoice === undefined && emailsByDefaultForEvent(category, { type }))
      if (
        emailOn &&
        !quiet.push &&
        availability.email &&
        profile.email &&
        !skipChannels?.email &&
        !isUndeliverableEmailDomain(profile.email) &&
        !emailWithheldByUnsubscribe(profile.emailSubscription, category)
      ) {
        let attempts=0,providerId:string|undefined
        try {
          const outcome = await deliverDurably({ ...transportMessage, channel: 'email' }, () => retryWithBackoff(
            async () => {
              attempts++
              const result = emailOverride
                ? await sendTemplatedEmail({
                    to: profile.email!,
                    subject: emailOverride.subject,
                    html: emailOverride.html,
                  })
                : await sendNotificationEmail({
                    to: profile.email!,
                    subject: title,
                    bodyHtml: body ?? title,
                    actionHref,
                    actionLabel: actionLabel ?? "Open",
                  })
              providerId=result.providerId
              if (!result.ok) {
                const err = new Error(result.error ?? "Email send failed") as Error & { status?: number }
                err.status = 503
                throw err
              }
            },
            { maxAttempts: 2, baseMs: 500, maxMs: 2000 }
          ))
          set('email',{status:outcome === 'queued' ? 'delayed' : outcome === 'existing' ? 'unknown' : 'accepted',reason:outcome === 'queued' ? 'queued_for_retry' : outcome === 'existing' ? 'existing_transport_record' : 'provider_accepted',attempts,...(providerId?{providerId}:{})})
        } catch (e) {
          transportFailed = true
          set('email',{status:'failed',reason:'persistence_failed',attempts})
          console.warn("[NotificationDispatcher] email send failed after retry for user", userId, e)
        }
      } else set('email',{status:'suppressed',reason:!emailOn?'channel_off':quiet.push?'quiet_hours':skipChannels?.email?'caller_excluded':!availability.email||!profile.email?'contact_unavailable':isUndeliverableEmailDomain(profile.email)?'undeliverable_domain':'unsubscribed'})

      /*
       * "Text me a reminder for the draft" (Draft tab checkbox, per league): the manager asked for THIS text, so it
       * goes even when their draft-alerts SMS switch is off. Consent, a verified phone and quiet hours still apply.
       */
      const draftReminderTextOptIn =
        category === 'draft_alerts' && type === 'draft_starting_soon' && !!effectiveLeagueId &&
        (profile.notificationPreferences as NotificationPreferences | null)?.leagues?.[effectiveLeagueId]?.draftReminderText === true
      if ((draftReminderTextOptIn || (allowsLeagueEventSms(category, effectiveLeagueId, { type, severity }) && catPrefs.sms)) && availability.sms && profile.phone && !skipChannels?.sms && !quiet.sms) {
        const smsClaim = dedupePrefix ? await claimSmsEvent(userId, dedupePrefix) : undefined
        if (smsClaim === null) {
          set('sms',{status:'suppressed',reason:'duplicate_event'})
        } else {
        // A Twilio charge per text, previously uncapped. Over the daily cap the text is
        // skipped; the in-app row, email and push above/below still go out.
        if (!(await reserveSmsToday(userId, category === 'draft_alerts' ? 'draft_alerts' : undefined))) {
          if (smsClaim) await prisma.sportsDataCache.delete({ where: { cacheKey: smsClaim } }).catch(() => {})
          set('sms',{status:'suppressed',reason:'daily_cap'})
          console.warn("[NotificationDispatcher] SMS daily cap reached; text skipped", { userId, category, type })
        } else {
          const smsText = params.smsBody ?? (body ? `${title}\n${body}` : title)
          let smsSent=false,smsProviderId:string|undefined
          try { smsSent=params.onDeliveryReceipt?await sendSms(profile.phone,smsText.slice(0,320),id=>{smsProviderId=id}):await sendSms(profile.phone,smsText.slice(0,320)) } catch { /* Receipt records failure; other channels still run. */ }
          set('sms',{status:smsSent?'accepted':'failed',reason:smsSent?'provider_accepted':'provider_failed',attempts:1,...(smsProviderId?{providerId:smsProviderId}:{})})
          // Texts had no delivery log, so the admin volume tracker could not count them. Record a
          // `sent` row — inert to the relay, which only claims `pending` — and never fail the send on it.
          if (smsSent) await recordSmsSent({ userId, leagueId: effectiveLeagueId, type, title, category })
          if (!smsSent) {
            if (smsClaim) await prisma.sportsDataCache.delete({ where: { cacheKey: smsClaim } }).catch(() => {})
            console.error("[NotificationDispatcher] SMS send returned false", {
              userId,
              category,
              type,
            })
          }
        }
        }
      } else set('sms',{status:'suppressed',reason:!catPrefs.sms?'channel_off':skipChannels?.sms?'caller_excluded':quiet.sms?'quiet_hours':'contact_or_consent_unavailable'})

      await pushDelivery

    } catch (e) {
      for (const channel of Object.keys(channels) as Array<keyof typeof channels>) if(channels[channel].status==='unknown') set(channel,{status:'unknown',reason:'dispatch_interrupted'})
      console.error("[NotificationDispatcher] dispatch error for user", userId, e)
    } finally {
      if (transportFailed || channels.inApp.status === "failed" || Object.values(channels).some(c => c.reason === "dispatch_interrupted")) tally.failed++
      else if (Object.values(channels).every(c => c.status === "suppressed")) tally.suppressed++
      else tally.delivered++
      if (dedupePrefix && typeof meta?.sport === 'string' && /^(game_|postseason_|breaking_news$|sports_news$)/.test(type)) {
        try { await recordSportsDelivery({ eventKey: dedupePrefix, type, sport: meta.sport, detectedAt,
          occurredAt: typeof meta.occurredAt === 'string' ? meta.occurredAt : undefined }, { userId, completedAt: new Date().toISOString(), channels }) }
        catch { tally.failed++; console.error('[sports-alerts] receipt persistence failed', { eventKey: dedupePrefix }) }
      }
      if (inboxRowId && inboxMeta) {
        const delivery = Object.fromEntries(Object.entries(channels).map(([channel, { status, reason }]) => [channel, { status, reason }]))
        try {
          await prisma.platformNotification.updateMany({
            where: { id: inboxRowId, userId },
            data: { meta: { ...inboxMeta, delivery: { ...delivery, ...deviceDelivery } } as import('@prisma/client').Prisma.InputJsonObject },
          })
        } catch {
          console.warn('[NotificationDispatcher] inbox delivery details unavailable', { type })
        }
      }
      if(params.onDeliveryReceipt) {
        try { await params.onDeliveryReceipt({userId,completedAt:new Date().toISOString(),channels}) }
        catch { console.error('[NotificationDispatcher] receipt persistence failed', {userId,type}) }
      }
    }
  }
  let next = 0
  await Promise.all(Array.from({ length: Math.min(8, recipients.length) }, async () => {
    while (next < recipients.length) await dispatchToUser(recipients[next++]!)
  }))
  return tally
}
