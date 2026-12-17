import { gameAlertDeadline, pushRetentionSeconds } from "@/lib/notifications/gameAlertFreshness"
/**
 * Push notification service — store subscriptions, send via web-push (VAPID).
 */

import "server-only"
import webpush from "web-push"
import { prisma } from "@/lib/prisma"
import { getBaseUrl } from "@/lib/get-base-url"
import type { PushSubscriptionInput, PushPayload, SendPushResult } from "./types"
import { IOS_ENDPOINT_PREFIX, isIosEndpoint, isValidDeviceToken, sendApns } from "./apns"

import { resolvePushDevices } from "@/lib/notification-settings/NotificationPreferenceResolver"
import type { NotificationPreferences } from "@/lib/notification-settings/types"

let vapidConfigured = false

/** Conversation alerts: a new one on the same tag should buzz, not silently replace. */
const CHAT_PUSH_TYPES: ReadonlySet<string> = new Set(["direct_message", "huddle_message", "mention", "league_chat_message"])

/**
 * Live game alerts share ONE tag per game so they replace rather than stack (gamePushTag,
 * bigPlayNotifier). A replaced touchdown must still buzz, or grouping would silence every play
 * after the first.
 */
const GROUPED_GAME_TAG = /^(game|live-play):/

/** Whether a web push should alert again when it replaces a notification with the same tag. PURE. */
export function shouldRenotify(type: string | null | undefined, tag: string | null | undefined): boolean {
  if (!tag) return false
  return CHAT_PUSH_TYPES.has(String(type)) || GROUPED_GAME_TAG.test(tag)
}

function ensureVapid() {
  if (vapidConfigured) return
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim()
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim()
  if (!publicKey || !privateKey) {
    throw new Error("VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be set for push notifications.")
  }
  webpush.setVapidDetails(
    process.env.VAPID_MAILTO?.trim() || "mailto:noreply@allfantasy.ai",
    publicKey,
    privateKey
  )
  vapidConfigured = true
}

/** Save a push subscription for a user. */
export async function savePushSubscription(
  userId: string,
  input: PushSubscriptionInput
): Promise<{ id: string } | null> {
  try {
    const record = await (prisma as any).webPushSubscription.upsert({
      where: { endpoint: input.endpoint },
      update: {
        userId,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        userAgent: input.userAgent ?? null,
      },
      create: {
        userId,
        endpoint: input.endpoint,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        userAgent: input.userAgent ?? null,
      },
      select: { id: true },
    })
    return record
  } catch {
    return null
  }
}

/** Remove a subscription by endpoint. */
export async function removePushSubscription(
  userId: string,
  endpoint: string
): Promise<boolean> {
  try {
    await (prisma as any).webPushSubscription.deleteMany({
      where: { userId, endpoint },
    })
    return true
  } catch {
    return false
  }
}

/** Get all subscriptions for a user. */
export async function getPushSubscriptions(userId: string, strict = true): Promise<
  { id: string; endpoint: string; p256dh: string; auth: string; userAgent?: string | null }[]
> {
  const rows = await (prisma as any).webPushSubscription
    .findMany({
      where: { userId },
      select: { id: true, endpoint: true, p256dh: true, auth: true, userAgent: true },
    })
    .catch((error: unknown) => { if(strict)throw error;return [] })
  return rows
}

/**
 * A notification picture must be absolute https: Apple's extension and a browser both fetch it
 * from the device, with no idea which site sent it. A path on this site is made absolute; any
 * other scheme (http, data:, javascript:) is dropped rather than forwarded — the text still
 * goes out, it just goes out without a picture.
 */
export function absolutePushImageUrl(imageUrl: string | null | undefined): string | null {
  const url = imageUrl?.trim()
  if (!url) return null
  if (url.startsWith("https://")) return url
  if (url.startsWith("/") && !url.startsWith("//")) {
    const base = getBaseUrl().replace(/\/$/, "")
    return base.startsWith("https://") ? `${base}${url}` : null
  }
  return null
}

/** Send push to one subscription (web-push format). */
async function sendToSubscription(
  subscription: { endpoint: string; p256dh: string; auth: string },
  payload: PushPayload
): Promise<SendPushResult> {
  ensureVapid()
  const baseUrl = getBaseUrl().replace(/\/$/, "")
  const href = payload.href
    ? (payload.href.startsWith("http") ? payload.href : `${baseUrl}${payload.href}`)
    : baseUrl

  // Emit BOTH `href` and `url`. public/sw.js — the service worker SafeGlobalChrome registers
  // — reads `payload.url` and falls back to `/app`; the never-registered public/sw-push.js
  // read `href` and has since been deleted. Sending only `href` meant every notification
  // clicked through to `/app` rather than its target. The dual emission still matters with
  // one worker left, because a deploy does not update the copy already installed on a
  // user's device: whichever key that copy reads, it finds one.
  const payloadStr = JSON.stringify({
    title: payload.title,
    body: payload.body ?? "",
    href,
    url: href,
    tag: payload.tag ?? undefined,
    /*
     * A chat alert reuses its conversation's tag, so the 10-minute re-alert REPLACED the old
     * notification without a sound or buzz (`renotify` defaults to false in public/sw.js). For a
     * conversation the new message is the point, so it alerts again.
     */
    ...(shouldRenotify(payload.type, payload.tag) ? { renotify: true } : {}),
    type: payload.type ?? "notification",
    expiresAt: payload.expiresAt,
    leagueId: payload.leagueId ?? null,
    // public/sw.js already passes `payload.image` to showNotification; Android shows it large.
    image: payload.imageUrl ?? undefined,
    // public/sw.js reads `payload.icon` (falling back to the crest): the sender's face on a DM.
    icon: payload.iconUrl ?? undefined,
  })

  const pushSubscription = {
    endpoint: subscription.endpoint,
    keys: {
      p256dh: subscription.p256dh,
      auth: subscription.auth,
    },
  }

  try {
    await webpush.sendNotification(pushSubscription, payloadStr, { urgency: 'high', timeout: 8000, TTL: pushRetentionSeconds(payload.type, payload.expiresAt) })
    return { ok: true }
  } catch (e: unknown) {
    const err = e as { statusCode?: number; body?: string }
    if (err.statusCode === 410 || err.statusCode === 404) {
      return { ok: false, error: "Subscription expired" }
    }
    return { ok: false, error: err?.body ?? String(e) }
  }
}

export function pushDevice(subscription: { endpoint: string; userAgent?: string | null }): 'mobile' | 'desktop' {
  return isIosEndpoint(subscription.endpoint) || /Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(subscription.userAgent ?? '')
    ? 'mobile'
    : 'desktop'
}

/**
 * Send push notification to eligible subscriptions for a user.
 * Call from dispatcher when category is ai_alerts, chat_mentions, or league-related.
 */
export async function sendPushToUser(
  userId: string,
  input: PushPayload,
  options?: {
    strictSubscriptionRead?: boolean
    devices?: ReturnType<typeof resolvePushDevices>
    /** Retry only the destinations which failed after a partial push. Always intersect with current subscriptions. */
    retrySubscriptionIds?: readonly string[]
  }
): Promise<SendPushResult[]> {
  const subscriptions = await getPushSubscriptions(userId, options?.strictSubscriptionRead)
  if (subscriptions.length === 0) return []
  const devices = options?.devices ?? resolvePushDevices(
    (await prisma.userProfile.findUnique({ where: { userId }, select: { notificationPreferences: true } }))?.notificationPreferences as NotificationPreferences | null,
  )
  const retry = options?.retrySubscriptionIds
  const all = subscriptions.filter((sub) => devices[pushDevice(sub)] && (!retry || retry.includes(sub.id)))
  if (all.length === 0) return []
  // Resolved once here so the APNs and web-push halves see the same, already-vetted picture.
  const deadline = gameAlertDeadline(input.type, new Date(), input.expiresAt)
  if (deadline !== undefined && deadline <= Date.now()) return []
  const payload: PushPayload = {
    ...input,
    expiresAt: deadline === undefined ? undefined : new Date(deadline).toISOString(),
    imageUrl: absolutePushImageUrl(input.imageUrl),
    iconUrl: absolutePushImageUrl(input.iconUrl),
  }

  /*
   * iPhones (endpoint `apns:<token>`, registered by the iOS app) go to Apple's push service;
   * browsers go through web-push. Each half depends only on ITS OWN keys — this used to return
   * "VAPID not configured" for every row, which would have silenced iPhones whenever VAPID was
   * unset, and handed an APNs token to web-push otherwise.
   */
  const results: SendPushResult[] = []
  const ios = all.filter((s) => isIosEndpoint(s.endpoint))
  const subs = all.filter((s) => !isIosEndpoint(s.endpoint))

  if (ios.length > 0) {
    const sent = await sendApns(
      ios.map((s) => s.endpoint.slice(IOS_ENDPOINT_PREFIX.length)),
      // iOS has no remote icon slot: a face with no other picture rides the attachment instead.
      { ...payload, imageUrl: payload.imageUrl ?? payload.iconUrl ?? null },
    )
    for (let i = 0; i < ios.length; i += 1) {
      const r = sent[i]
      results.push(r.ok ? { ok: true, subscriptionId: ios[i].id, device: "mobile" } : { ok: false, error: r.expired ? 'Subscription expired' : r.error, subscriptionId: ios[i].id, device: "mobile" })
      if (!r.ok && r.expired) {
        await (prisma as any).webPushSubscription
          .deleteMany({ where: { endpoint: ios[i].endpoint } })
          .catch(() => undefined)
      }
    }
  }
  if (subs.length === 0) return results

  try {
    ensureVapid()
  } catch {
    return [...results, ...subs.map((sub) => ({ ok: false, error: "VAPID not configured", subscriptionId: sub.id, device: pushDevice(sub) }))]
  }

  await Promise.all(subs.map(async sub => {
    const result = await sendToSubscription(sub, payload)
    results.push({ ...result, subscriptionId: sub.id, device: pushDevice(sub) })
    if (!result.ok && result.error === "Subscription expired") {
      try {
        await (prisma as any).webPushSubscription.deleteMany({
          where: { endpoint: sub.endpoint },
        })
      } catch {
        // ignore
      }
    }
  }))
  return results
}

/*
 * ── The iOS app's device tokens ──────────────────────────────────────────────
 * Stored in web_push_subscriptions beside browser subscriptions: endpoint `apns:<token>`,
 * p256dh/auth empty (APNs has no per-subscription keys), and userAgent `ios-app sid:<sid>` —
 * the login's session id (lib/auth/sessionRevocation), so SIGNING OUT removes exactly that
 * phone and a signed-out phone stops getting someone's notifications.
 */

const iosAgent = (sid: string | null) => (sid ? `ios-app sid:${sid}` : "ios-app")

/** Register (or re-point) an iPhone. A token already held by another user moves to this one. */
export async function saveIosDevice(userId: string, token: string, sid: string | null): Promise<boolean> {
  if (!isValidDeviceToken(token)) return false
  const endpoint = `${IOS_ENDPOINT_PREFIX}${token.toLowerCase()}`
  try {
    await (prisma as any).webPushSubscription.upsert({
      where: { endpoint },
      update: { userId, userAgent: iosAgent(sid) },
      create: { userId, endpoint, p256dh: "", auth: "", userAgent: iosAgent(sid) },
    })
    return true
  } catch {
    return false
  }
}

/** Unregister one iPhone for this user (the app turned notifications off). */
export async function removeIosDevice(userId: string, token: string): Promise<boolean> {
  if (!isValidDeviceToken(token)) return false
  return removePushSubscription(userId, `${IOS_ENDPOINT_PREFIX}${token.toLowerCase()}`)
}

/** Sign-out: the phone that held this session stops receiving this user's notifications. */
export async function removeIosDevicesForSession(sid: string): Promise<number> {
  if (!sid) return 0
  const res = await (prisma as any).webPushSubscription
    .deleteMany({ where: { endpoint: { startsWith: IOS_ENDPOINT_PREFIX }, userAgent: iosAgent(sid) } })
    .catch(() => ({ count: 0 }))
  return res.count
}
