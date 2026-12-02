import { beforeEach, describe, expect, it, vi } from "vitest"
import { createMockNextRequest } from "@/__tests__/helpers/createMockNextRequest"
import { foreignStripeAppForEvent } from "@/lib/monetization/foreignStripeAppEvent"
import { buildStripeCheckoutClientReferenceId } from "@/lib/monetization/StripeCheckoutLinkRegistry"

/*
 * The shapes below are the real ones from the shared Stripe account (2026-12-02), with
 * customer details removed: Gooby tags `metadata.app` on subscriptions, on Basil invoices'
 * `parent.subscription_details` and on invoice lines; CafeConChimmy tags nothing but
 * returns its checkouts to its own site.
 */
const goobyMeta = { app: "gooby", uid: "uid_x", account_email: "x@example.com" }
const ev = (type: string, object: Record<string, unknown>) =>
  ({ id: `evt_${type}`, type, data: { object } }) as any

const GOOBY_CHECKOUT = ev("checkout.session.completed", {
  object: "checkout.session",
  mode: "subscription",
  metadata: { ...goobyMeta, trial_days: "7" },
  success_url: "https://www.gogooby.com/welcome?s={CHECKOUT_SESSION_ID}",
})
const GOOBY_SUBSCRIPTION = ev("customer.subscription.updated", {
  object: "subscription",
  customer: "cus_gooby",
  metadata: goobyMeta,
  items: { data: [{ metadata: {}, price: { id: "price_gooby" } }] },
})
const GOOBY_INVOICE_FAILED = ev("invoice.payment_failed", {
  object: "invoice",
  customer: "cus_gooby",
  metadata: {},
  parent: { subscription_details: { metadata: goobyMeta } },
  lines: { data: [{ metadata: goobyMeta }] },
})
const CAFE_CHECKOUT = ev("checkout.session.completed", {
  object: "checkout.session",
  mode: "payment",
  metadata: { kind: "product_order", pendingOrderId: "po_1" },
  success_url: "https://www.cafeconchimmy.com/order/thanks",
})

describe("foreignStripeAppForEvent", () => {
  it("names the other app on every real Gooby / CafeConChimmy shape", () => {
    expect(foreignStripeAppForEvent(GOOBY_CHECKOUT)).toBe("gooby")
    expect(foreignStripeAppForEvent(GOOBY_SUBSCRIPTION)).toBe("gooby")
    expect(foreignStripeAppForEvent(GOOBY_INVOICE_FAILED)).toBe("gooby")
    expect(foreignStripeAppForEvent(CAFE_CHECKOUT)).toBe("cafeconchimmy")
  })

  it("never claims an AllFantasy checkout, subscription or invoice", () => {
    const afMeta = { userId: "user_1", sku: "af_commissioner_monthly", purchaseType: "subscription" }
    expect(foreignStripeAppForEvent(ev("checkout.session.completed", {
      metadata: afMeta,
      success_url: "https://allfantasy.ai/subscription/success",
    }))).toBeNull()
    expect(foreignStripeAppForEvent(ev("customer.subscription.updated", { metadata: afMeta }))).toBeNull()
    expect(foreignStripeAppForEvent(ev("invoice.payment_succeeded", {
      metadata: {},
      parent: { subscription_details: { metadata: afMeta } },
    }))).toBeNull()
  })

  it("lets an AllFantasy marker win even when another app's tag is also present", () => {
    // The dangerous direction: a false "foreign" drops a paid AF purchase.
    expect(foreignStripeAppForEvent(ev("checkout.session.completed", {
      metadata: { app: "gooby", purchaseType: "subscription" },
    }))).toBeNull()
    expect(foreignStripeAppForEvent(ev("checkout.session.completed", {
      metadata: {},
      success_url: "https://www.gogooby.com/x",
      client_reference_id: buildStripeCheckoutClientReferenceId({
        userId: "user_1",
        sku: "af_commissioner_monthly",
        purchaseType: "subscription",
      } as any),
    }))).toBeNull()
    expect(foreignStripeAppForEvent(ev("invoice.paid", {
      lines: { data: [{ metadata: { app: "gooby" } }, { metadata: { sku: "af_pro_monthly" } }] },
    }))).toBeNull()
  })

  it("treats an app tag of AllFantasy as AllFantasy", () => {
    expect(foreignStripeAppForEvent(ev("customer.created", { metadata: { app: "AllFantasy" } }))).toBeNull()
  })

  it("answers null for anything it cannot place, so it is handled as before", () => {
    expect(foreignStripeAppForEvent(ev("payment_intent.created", { metadata: {} }))).toBeNull()
    expect(foreignStripeAppForEvent(ev("product.created", {}))).toBeNull()
    expect(foreignStripeAppForEvent(ev("checkout.session.completed", {
      metadata: {},
      success_url: "https://notgogooby.com/x", // a suffix match must be on a dot boundary
    }))).toBeNull()
    expect(foreignStripeAppForEvent(ev("checkout.session.completed", { success_url: "not a url" }))).toBeNull()
    expect(foreignStripeAppForEvent({ data: { object: null } } as any)).toBeNull()
  })
})

const constructEventMock = vi.hoisted(() => vi.fn())
const findUniqueMock = vi.hoisted(() => vi.fn())
const createMock = vi.hoisted(() => vi.fn())
const updateMock = vi.hoisted(() => vi.fn())
const partnerMock = vi.hoisted(() => vi.fn())

vi.mock("@/lib/stripe-client", () => ({
  getStripeClient: () => ({ webhooks: { constructEvent: constructEventMock } }),
  getStripeWebhookSecret: () => "whsec_test",
}))
vi.mock("@/lib/prisma", () => ({
  prisma: { stripeWebhookEvent: { findUnique: findUniqueMock, create: createMock, update: updateMock } },
}))
vi.mock("@/lib/partner-codes/ledger", () => ({ onPartnerStripeEvent: partnerMock }))

async function post() {
  const { POST } = await import("@/app/api/stripe/webhook/route")
  return POST(createMockNextRequest("http://localhost/api/stripe/webhook", {
    method: "POST",
    body: "{}",
    headers: { "stripe-signature": "sig" },
  }))
}

describe("POST /api/stripe/webhook — another app's events", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    findUniqueMock.mockResolvedValue(null)
    createMock.mockResolvedValue({})
    updateMock.mockResolvedValue({})
    partnerMock.mockResolvedValue(undefined)
  })

  it("answers 200 and writes nothing for a Gooby invoice", async () => {
    constructEventMock.mockReturnValue(GOOBY_INVOICE_FAILED)
    const res = await post()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ received: true, skipped: "other_app", app: "gooby" })
    expect(findUniqueMock).not.toHaveBeenCalled()
    expect(createMock).not.toHaveBeenCalled()
    expect(partnerMock).not.toHaveBeenCalled()
  })

  it("still records and processes an event it cannot place", async () => {
    constructEventMock.mockReturnValue(ev("product.created", { metadata: {} }))
    const res = await post()
    expect(res.status).toBe(200)
    expect(createMock).toHaveBeenCalledWith({
      data: { eventId: "evt_product.created", type: "product.created", status: "processing" },
    })
    expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: "processed" }),
    }))
  })
})
