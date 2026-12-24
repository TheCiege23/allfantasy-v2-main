// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest"

/*
 * `user_subscriptions.cancelAtPeriodEnd`: what each store says about renewing. Settings › Billing says
 * "Renews" only when it is explicitly false, so a writer that guesses would promise a charge that is
 * not coming, or hide one that is.
 */

const h = vi.hoisted(() => ({
  subs: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn(), upsert: vi.fn() },
  plans: { upsert: vi.fn() },
  verifyNotification: vi.fn(),
  verifyTransaction: vi.fn(),
  verifyRenewalInfo: vi.fn(),
  currentTransaction: vi.fn(),
  partner: vi.fn(async () => undefined),
}))

vi.mock("server-only", () => ({}))
vi.mock("@/lib/prisma", () => ({ prisma: { userSubscription: h.subs, subscriptionPlan: h.plans } }))
vi.mock("@/lib/tokens/TokenSpendService", () => ({ TokenSpendService: class {} }))
vi.mock("@/lib/subscription/syncBridge", () => ({ syncUserProfileFromSubscriptions: vi.fn(async () => undefined) }))
vi.mock("@/lib/partner-codes/storeLedger", () => ({ onPartnerAppleNotification: h.partner }))
vi.mock("@/lib/notifications/supportAlerts", () => ({
  notifySupportOfSubscription: vi.fn(async () => undefined),
  planNameForSku: (sku: string) => sku,
}))
vi.mock("@/lib/monetization/appleStore", () => ({
  appleIapConfigured: () => true,
  verifyAppleNotification: h.verifyNotification,
  verifyAppleTransaction: h.verifyTransaction,
  verifyAppleRenewalInfo: h.verifyRenewalInfo,
  getCurrentAppleTransaction: h.currentTransaction,
}))

import { updateSubscriptionFromStripeEvent } from "@/lib/subscription/webhookHandlers"
import { applyApplePurchase } from "@/lib/monetization/applePurchases"
import { parsePlayPurchase } from "@/lib/google-play/billingState"
import { POST as appleNotification } from "@/app/api/monetization/apple/notifications/route"

beforeEach(() => {
  vi.clearAllMocks()
  h.subs.updateMany.mockResolvedValue({ count: 1 })
  h.plans.upsert.mockResolvedValue({ id: "plan-1" })
})

describe("Stripe", () => {
  const sub = (over: Record<string, unknown> = {}) =>
    ({ id: "sub_1", customer: "cus_1", status: "active", items: { data: [] }, cancel_at_period_end: false, cancel_at: null, ...over }) as never

  beforeEach(() => h.subs.findUnique.mockResolvedValue({ id: "row-1", userId: "u1" }))

  it.each([
    ["renews", {}, false],
    ["turned off in the billing portal", { cancel_at_period_end: true }, true],
    ["scheduled to stop on a date", { cancel_at: 1_800_000_000 }, true],
  ])("%s", async (_name, over, expected) => {
    await updateSubscriptionFromStripeEvent(sub(over), "u1")
    expect(h.subs.update.mock.calls[0]![0].data.cancelAtPeriodEnd).toBe(expected)
  })

  it("records it on the checkout row the event adopts, too", async () => {
    h.subs.findUnique.mockResolvedValue(null)
    h.subs.findFirst.mockResolvedValue({ id: "row-2" })
    await updateSubscriptionFromStripeEvent(sub({ cancel_at_period_end: true }), "u1")
    expect(h.subs.update.mock.calls[0]![0]).toMatchObject({ where: { id: "row-2" }, data: { cancelAtPeriodEnd: true } })
  })
})

describe("the App Store", () => {
  const userId = "11111111-1111-4111-8111-111111111111"
  const tx = (over: Record<string, unknown> = {}) => ({
    transactionId: "tx-2", originalTransactionId: "orig-1", productId: "af_pro_monthly", appAccountToken: userId,
    type: "Auto-Renewable Subscription", environment: "Sandbox",
    purchaseDate: Date.now() - 1000, expiresDate: Date.now() + 30 * 86_400_000, ...over,
  })
  const notify = async (notificationType: string, over: { subtype?: string; signedRenewalInfo?: string } = {}) => {
    h.verifyNotification.mockResolvedValue({
      payload: {
        notificationType, subtype: over.subtype,
        data: { signedTransactionInfo: "signed-tx", signedRenewalInfo: "signedRenewalInfo" in over ? over.signedRenewalInfo : "signed-renewal" },
      },
      environment: "Sandbox",
    })
    return appleNotification(new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ signedPayload: "p" }) }))
  }
  const recorded = () => h.subs.updateMany.mock.calls.map(([arg]) => arg)

  beforeEach(() => {
    h.verifyTransaction.mockResolvedValue(tx())
    h.currentTransaction.mockResolvedValue(tx())
    h.subs.findUnique.mockResolvedValue({ id: "row-1", userId, currentPeriodEnd: null, appleLatestTransactionId: "tx-2" })
  })

  it.each([[0, "AUTO_RENEW_DISABLED", true], [1, "AUTO_RENEW_ENABLED", false]])(
    "auto-renew status %s records it, for this period's row only",
    async (autoRenewStatus, subtype, expected) => {
      h.verifyRenewalInfo.mockResolvedValue({ autoRenewStatus })
      expect((await notify("DID_CHANGE_RENEWAL_STATUS", { subtype })).status).toBe(200)
      expect(recorded()).toEqual([
        { where: { appleOriginalTransactionId: "orig-1", appleLatestTransactionId: "tx-2" }, data: { cancelAtPeriodEnd: expected } },
      ])
    },
  )

  it("a new subscription records it as well, after the purchase is applied", async () => {
    h.verifyRenewalInfo.mockResolvedValue({ autoRenewStatus: 1 })
    expect((await notify("SUBSCRIBED")).status).toBe(200)
    expect(recorded()).toHaveLength(1)
    expect(h.subs.upsert.mock.invocationCallOrder[0]).toBeLessThan(h.subs.updateMany.mock.invocationCallOrder[0]!)
  })

  it("records nothing when Apple did not say, or when what it said cannot be verified", async () => {
    await notify("DID_RENEW", { signedRenewalInfo: undefined })
    h.verifyRenewalInfo.mockResolvedValue({})
    await notify("DID_RENEW")
    h.verifyRenewalInfo.mockRejectedValue(new Error("bad signature"))
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined)
    // The renewal itself still goes through: this is a label on it, not a condition for it.
    expect((await notify("DID_RENEW")).status).toBe(200)
    spy.mockRestore()
    expect(recorded()).toEqual([])
    expect(h.partner).toHaveBeenCalledTimes(3)
  })

  it("asks Apple to retry when the write fails", async () => {
    h.verifyRenewalInfo.mockResolvedValue({ autoRenewStatus: 0 })
    h.subs.updateMany.mockRejectedValue(new Error("db down"))
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined)
    expect((await notify("DID_CHANGE_RENEWAL_STATUS")).status).toBe(503)
    spy.mockRestore()
  })

  it("a new period starts as unknown, not with the last one's answer; the same period is left alone", async () => {
    h.subs.findUnique.mockResolvedValue({ userId, currentPeriodEnd: null, appleLatestTransactionId: "tx-1" })
    await applyApplePurchase(tx() as never, userId)
    expect(h.subs.upsert.mock.calls[0]![0].update).toMatchObject({ cancelAtPeriodEnd: null })

    h.subs.findUnique.mockResolvedValue({ userId, currentPeriodEnd: null, appleLatestTransactionId: "tx-2" })
    await applyApplePurchase(tx() as never, userId)
    expect(h.subs.upsert.mock.calls[1]![0].update).not.toHaveProperty("cancelAtPeriodEnd")
  })
})

describe("Google Play", () => {
  const receipt = (state: string, autoRenewingPlan: Record<string, unknown>) => ({
    subscriptionState: `SUBSCRIPTION_STATE_${state}`,
    startTime: "2026-10-26T00:00:00Z",
    lineItems: [{ productId: "af_pro_monthly", expiryTime: "2026-11-26T00:00:00Z", autoRenewingPlan, offerDetails: { basePlanId: "standard" } }],
  })
  const flag = (state: string, plan: Record<string, unknown>) =>
    parsePlayPurchase("subscription", receipt(state, plan), "af_pro_monthly").cancelAtPeriodEnd

  it("renews only when Google says auto-renew is on", () => {
    expect(flag("ACTIVE", { autoRenewEnabled: true })).toBe(false)
    expect(flag("ACTIVE", { autoRenewEnabled: false })).toBe(true)
    // Google leaves a false value out of its answer, so a missing one is not proof of anything.
    expect(flag("ACTIVE", {})).toBeNull()
  })

  it("a cancelled plan does not renew, whatever else the receipt says", () => {
    expect(flag("CANCELED", {})).toBe(true)
    expect(flag("CANCELED", { autoRenewEnabled: true })).toBe(true)
  })
})
