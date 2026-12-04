import "server-only"
import { prisma } from "@/lib/prisma"
import { getResendClient, resendSendError } from "@/lib/resend-client"
import { getMonetizationCatalog, getMonetizationCatalogItemBySku, getMonetizationStripePriceIdForSku, type MonetizationSku } from "@/lib/monetization/catalog"
import { APP_SOURCE_LABEL, type AppSource } from "./appSource"

/**
 * Internal alerts to the support mailbox: every new account and every subscription start,
 * cancellation and end, across the website (Stripe), the App Store and Google Play.
 * Owner's request, 2026-12-03.
 *
 * Sent straight through Resend rather than sendNotificationEmail: that sender flattens the
 * body to one line of text and adds a member-facing unsubscribe footer, neither of which
 * belongs on staff mail.
 *
 * 🛑 NEVER THROWS. A failed alert must not fail a signup or a payment webhook. Callers on a
 * webhook call this only AFTER the event is processed, so a retried event (Stripe dedupes by
 * event id; Apple and Google retry only a failed one) does not mail twice.
 */
export const SUPPORT_ALERT_EMAIL = "support@allfantasy.ai"

type Row = [label: string, value: string | null | undefined]

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/** The email body: a heading and one row per field. Exported for tests. */
export function renderSupportAlertHtml(heading: string, rows: Row[]): string {
  const body = rows
    .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "")
    .map(
      ([k, v]) =>
        `<tr><td style="padding:4px 16px 4px 0;color:#555;white-space:nowrap;vertical-align:top">${escapeHtml(k)}</td>` +
        `<td style="padding:4px 0">${escapeHtml(String(v))}</td></tr>`
    )
    .join("")
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="font-family:Arial,sans-serif;font-size:14px;color:#111">` +
    `<p style="font-size:16px;font-weight:bold;margin:0 0 12px">${escapeHtml(heading)}</p>` +
    `<table style="border-collapse:collapse">${body}</table>` +
    `<p style="color:#888;font-size:12px;margin-top:16px">Automatic alert from AllFantasy.</p></body></html>`
}

export async function sendSupportAlert(subject: string, heading: string, rows: Row[]): Promise<boolean> {
  try {
    const { client, fromEmail } = getResendClient()
    const result = await client.emails.send({
      from: fromEmail,
      to: SUPPORT_ALERT_EMAIL,
      subject,
      html: renderSupportAlertHtml(heading, rows),
    })
    const error = resendSendError(result)
    if (error) {
      console.warn("[supportAlerts] send rejected:", error)
      return false
    }
    return true
  } catch (err) {
    console.warn("[supportAlerts] non-blocking failure:", err instanceof Error ? err.message : err)
    return false
  }
}

// ── Signups ───────────────────────────────────────────────────────────────────

export type SignupAlert = {
  method: string
  source: AppSource
  userId: string
  email: string | null
  username: string | null
  createdAt?: Date
}

const METHOD_LABEL: Record<string, string> = {
  email: "Email and password",
  phone: "Phone number",
  sleeper: "Sleeper",
  "oauth:google": "Google",
  "oauth:apple": "Apple",
  "oauth:facebook": "Facebook",
  "oauth:discord": "Discord",
  "oauth:twitter": "X",
  "oauth:spotify": "Spotify",
}

export function signupMethodLabel(method: string): string {
  return METHOD_LABEL[method] ?? (method.startsWith("oauth:") ? method.slice(6) : method)
}

export async function notifySupportOfSignup(signup: SignupAlert): Promise<boolean> {
  const who = signup.username ?? signup.email ?? signup.userId
  const where = APP_SOURCE_LABEL[signup.source]
  return sendSupportAlert(`New signup: ${who} (${where})`, "New AllFantasy account", [
    ["Signed up from", where],
    ["Signed up with", signupMethodLabel(signup.method)],
    ["Username", signup.username],
    ["Email", signup.email],
    ["User ID", signup.userId],
    ["When", (signup.createdAt ?? new Date()).toISOString()],
  ])
}

// ── Subscriptions ─────────────────────────────────────────────────────────────

export type SubscriptionStore = "stripe" | "apple" | "google_play"
export type SubscriptionAlertKind = "started" | "cancel_requested" | "resumed" | "ended" | "refunded"

const STORE_LABEL: Record<SubscriptionStore, string> = {
  stripe: "Website (Stripe)",
  apple: "App Store",
  google_play: "Google Play",
}

const KIND_HEADING: Record<SubscriptionAlertKind, string> = {
  started: "New subscription",
  cancel_requested: "Subscription canceled",
  resumed: "Cancellation undone",
  ended: "Subscription ended",
  refunded: "Subscription refunded",
}

export type SubscriptionAlert = {
  kind: SubscriptionAlertKind
  store: SubscriptionStore
  userId?: string | null
  plan?: string | null
  /** e.g. "$9.99", or "Free trial". */
  amount?: string | null
  /** For a cancellation: the plan keeps working until this date. */
  accessUntil?: Date | null
  reason?: string | null
  reference?: string | null
}

/** A plan's customer-facing name from a SKU or Play/App Store product id (they are the same). */
export function planNameForSku(sku: string | null | undefined): string | null {
  if (!sku) return null
  return getMonetizationCatalogItemBySku(sku as MonetizationSku)?.title ?? sku
}

/** A plan's name from a Stripe price id, via the price env vars the catalog names. */
export function planNameForStripePrice(priceId: string | null | undefined): string | null {
  if (!priceId) return null
  for (const item of getMonetizationCatalog().all) {
    if (getMonetizationStripePriceIdForSku(item.sku) === priceId) return item.title
  }
  return null
}

export function formatUsdCents(cents: number | null | undefined): string | null {
  if (typeof cents !== "number" || !Number.isFinite(cents)) return null
  return cents === 0 ? "Free trial ($0.00)" : `$${(cents / 100).toFixed(2)}`
}

async function lookupUser(userId: string | null | undefined): Promise<{ email: string | null; username: string | null } | null> {
  if (!userId) return null
  try {
    return await prisma.appUser.findUnique({ where: { id: userId }, select: { email: true, username: true } })
  } catch {
    return null
  }
}

export async function notifySupportOfSubscription(alert: SubscriptionAlert): Promise<boolean> {
  try {
    const user = await lookupUser(alert.userId)
    const who = user?.username ?? user?.email ?? alert.userId ?? "unknown member"
    const heading = KIND_HEADING[alert.kind]
    const plan = alert.plan ?? "plan"
    return await sendSupportAlert(`${heading}: ${who}, ${plan} (${STORE_LABEL[alert.store]})`, heading, [
      ["Plan", alert.plan],
      ["Paid through", STORE_LABEL[alert.store]],
      ["Amount", alert.amount],
      [alert.kind === "cancel_requested" ? "Still active until" : "Period ends", alert.accessUntil?.toISOString().slice(0, 10)],
      ["Reason given", alert.reason],
      ["Username", user?.username],
      ["Email", user?.email],
      ["User ID", alert.userId ?? "not linked to an account yet"],
      ["Reference", alert.reference],
      ["When", new Date().toISOString()],
    ])
  } catch (err) {
    console.warn("[supportAlerts] subscription alert failed:", err instanceof Error ? err.message : err)
    return false
  }
}
