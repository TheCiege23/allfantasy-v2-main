import type Stripe from "stripe"
import { parseStripeCheckoutClientReferenceId } from "@/lib/monetization/StripeCheckoutLinkRegistry"

/*
 * The Stripe account is SHARED with the owner's other apps (Gooby, CafeConChimmy and
 * others), so this webhook receives every one of their checkouts, subscriptions and
 * invoices. Measured 2026-12-02: all six checkouts and every subscription/invoice event
 * from Nov 18–29 belonged to Gooby or CafeConChimmy, and each was written to
 * `stripe_webhook_events` as an AllFantasy event with a null purchaseType.
 *
 * 🛑 A FALSE POSITIVE HERE DROPS A PAID AF PURCHASE — the customer is charged and gets
 * no plan. So this only ever answers "foreign" on POSITIVE evidence of another app, and
 * any AllFantasy marker wins over it. Anything it cannot place is answered `null` and
 * the webhook handles it exactly as before (those handlers already no-op for a customer
 * we do not know). Being wrong in that direction costs one log row; the other way costs
 * a customer.
 */

/** Values of `metadata.app` that mean AllFantasy. AF does not set `app` today. */
const ALLFANTASY_APP_TAGS = new Set(["allfantasy", "all-fantasy", "all_fantasy", "af"])

/**
 * Checkout return hosts of the other apps on the shared account, for apps that do not
 * tag their objects with `metadata.app`. Measured from live events 2026-12-02. Add a
 * host only after seeing it on a real event — never guess one.
 */
const FOREIGN_CHECKOUT_HOSTS: Record<string, string> = {
  "gogooby.com": "gooby",
  "cafeconchimmy.com": "cafeconchimmy",
}

/** Metadata keys AllFantasy writes on everything it creates (lib/monetization/StripeCheckoutSession.ts). */
const ALLFANTASY_METADATA_KEYS = ["purchaseType", "purchase_type", "paymentType", "sku", "userId"] as const

type MetadataBag = Record<string, unknown>

function asBag(value: unknown): MetadataBag | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as MetadataBag) : null
}

/** Every metadata bag an event object can carry: its own, its subscription's (invoices), its lines'. */
function metadataBags(object: Record<string, any>): MetadataBag[] {
  const bags: Array<MetadataBag | null> = [
    asBag(object.metadata),
    // Basil (2025-03-31+) invoices: parent.subscription_details.metadata; older: subscription_details.
    asBag(object.parent?.subscription_details?.metadata),
    asBag(object.subscription_details?.metadata),
  ]
  const lines = Array.isArray(object.lines?.data) ? object.lines.data : []
  for (const line of lines) bags.push(asBag(line?.metadata))
  const items = Array.isArray(object.items?.data) ? object.items.data : []
  for (const item of items) bags.push(asBag(item?.metadata))
  return bags.filter((bag): bag is MetadataBag => bag !== null)
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null
}

function hasAllFantasyMarker(object: Record<string, any>, bags: MetadataBag[]): boolean {
  if (bags.some((bag) => ALLFANTASY_METADATA_KEYS.some((key) => nonEmptyString(bag[key]) !== null))) {
    return true
  }
  if (bags.some((bag) => {
    const app = nonEmptyString(bag.app)
    return app !== null && ALLFANTASY_APP_TAGS.has(app.toLowerCase())
  })) {
    return true
  }
  // Payment Links carry AF's purchase in client_reference_id rather than metadata.
  return parseStripeCheckoutClientReferenceId(object.client_reference_id) !== null
}

function foreignAppFromHost(url: unknown): string | null {
  const raw = nonEmptyString(url)
  if (!raw) return null
  let host: string
  try {
    host = new URL(raw).hostname.toLowerCase()
  } catch {
    return null
  }
  for (const [domain, app] of Object.entries(FOREIGN_CHECKOUT_HOSTS)) {
    if (host === domain || host.endsWith(`.${domain}`)) return app
  }
  return null
}

/**
 * The other app a Stripe event belongs to, or `null` when it is AllFantasy's or cannot
 * be placed. Only a non-null answer may be skipped.
 */
export function foreignStripeAppForEvent(event: Pick<Stripe.Event, "data">): string | null {
  const object = asBag(event?.data?.object) as Record<string, any> | null
  if (!object) return null

  const bags = metadataBags(object)
  if (hasAllFantasyMarker(object, bags)) return null

  for (const bag of bags) {
    const app = nonEmptyString(bag.app)
    if (app) return app.toLowerCase()
  }

  return foreignAppFromHost(object.success_url) ?? foreignAppFromHost(object.cancel_url)
}
