import { createHash } from "node:crypto"
import { isAdOptOutRequest } from "@/lib/privacy/adMeasurementOptOut"

const valid = (id: unknown): id is string =>
  typeof id === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)

export async function referral() {
  try {
    const { headers } = await import("next/headers")
    const h = await headers()
    if (isAdOptOutRequest(h) || h.get("dnt") === "1") return
    const id = h.get("cookie")?.match(/(?:^|;\s*)__Host-gooby_ref=([^;]+)/)?.[1]
    return valid(id) ? id : undefined
  } catch { return }
}

export function referralMetadata(id?: string): Record<string, string> {
  return valid(id) ? { gooby_fantasy_ref: id } : {}
}

// Only send opaque conversion keys. Never log the click ID or customer details.
async function send(id: unknown, key: string, cents: number, account?: string) {
  const token = process.env.GOOBY_PROMO_FANTASY_TOKEN
  if (!valid(id) || !token) return
  try {
    if (account && await (await import("@/lib/privacy/adOptOutStore")).isUserAdOptedOut(account)) return
    const eventId = createHash("sha256").update(key).digest("hex")
    const body = JSON.stringify({ brand: "fantasy", id, type: cents ? "purchase" : "signup", cents, eventId })
    for (let i = 0; i < 3; i++) {
      if (i) await new Promise(resolve => setTimeout(resolve, i * 300))
      try {
        const response = await fetch("https://www.gogooby.com/api/gooby/family-promotions/conversion", {
          method: "POST", body, redirect: "error", cache: "no-store",
          headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
          signal: AbortSignal.timeout(2500),
        })
        if (response.ok && (await response.json()).ok) return true
        if ([400, 401, 403].includes(response.status)) break
      } catch { /* transient network failure */ }
    }
  } catch { /* reporting is independent of authentication and fulfillment */ }
  console.warn("[gooby] Conversion not confirmed")
}

export function reportSignup(id: string | undefined, account: string) {
  return send(id, "account:" + account, 0, account)
}

type Paid = {
  id?: string
  currency: string | null
  livemode: boolean
  payment_status?: string
  amount_total?: number | null
  metadata?: Record<string, string> | null
  invoice?: string | { id: string } | null
}

export function reportCheckout(session: Paid) {
  const amount = session.amount_total
  if (!session.livemode || session.payment_status !== "paid" || session.currency !== "usd" ||
      !session.id || !amount || amount < 0 || !Number.isSafeInteger(amount)) return
  const invoice = typeof session.invoice === "string" ? session.invoice : session.invoice?.id
  return send(session.metadata?.gooby_fantasy_ref, invoice || session.id, amount, session.metadata?.userId)
}

// Trials may finish checkout at $0. The first paid invoice carries a snapshot
// of subscription metadata. Initial paid checkouts share the invoice key.
export function reportInvoice(input: unknown) {
  const invoice = input as {
    id?: string; currency?: string; amount_paid?: number; livemode?: boolean
    parent?: { subscription_details?: { metadata?: Record<string, string> } }
    subscription_details?: { metadata?: Record<string, string> }
  }
  const meta = (invoice.parent?.subscription_details ?? invoice.subscription_details)?.metadata
  if (invoice.livemode && invoice.id && invoice.currency === "usd" && invoice.amount_paid &&
      invoice.amount_paid > 0 && Number.isSafeInteger(invoice.amount_paid)) {
    return send(meta?.gooby_fantasy_ref, invoice.id, invoice.amount_paid, meta?.userId)
  }
}

/** Only reserved referrals can reach the test report. The caller verifies
 * the independent sandbox signature before any fulfillment or live ledger write.
 */
export async function reportTestCheckout(event: {
  type: string
  livemode: boolean
  data: { object: unknown }
}): Promise<boolean> {
  if (event.livemode !== false) return false
  if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded") return true
  const session = event.data.object as Paid
  const ref = session?.metadata?.gooby_fantasy_ref
  if (!valid(ref) || !ref.startsWith("00000000-0000-4000-b0")) return true
  if (session.livemode !== false || !session.id?.startsWith("cs_test_")) return false
  const cents = session.amount_total
  if (session.payment_status !== "paid" || session.currency !== "usd" ||
      !cents || cents < 0 || !Number.isSafeInteger(cents)) return true
  const invoice = typeof session.invoice === "string" ? session.invoice : session.invoice?.id
  return Boolean(await send(ref, invoice || session.id, cents, session.metadata?.userId))
}
