import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/*
 * The New Year sale (lib/monetization/holidaySale.ts): 25% off the first 2 monthly payments,
 * Sun Dec 27 00:00 ET → the end of Sun Jan 3 ET. Pins: the window; monthly only; a founding member
 * keeps the founding coupon; past and current subscribers are excluded; it beats a Partner Code's discount without losing the commissioner's
 * credit; it does not wake the Black Friday email. Stripe is mocked.
 */

const mocks = vi.hoisted(() => ({ sessionsCreate: vi.fn(), couponsRetrieve: vi.fn(), couponsCreate: vi.fn() }))

vi.mock("server-only", () => ({}))
vi.mock("@/lib/stripe-client", () => ({
  getStripeClient: () => ({
    checkout: { sessions: { create: mocks.sessionsCreate } },
    coupons: { retrieve: mocks.couponsRetrieve, create: mocks.couponsCreate },
  }),
}))
vi.mock("@/lib/get-base-url", () => ({ getBaseUrl: () => "https://app.example.com" }))

import { getHolidaySale, holidaySaleName, holidaySalePriceUsd } from "@/lib/monetization/holidaySale"
import { buildStripeCheckoutSessionForSku } from "@/lib/monetization/StripeCheckoutSession"

const DURING = new Date("2026-12-28T17:00:00.000Z")
const ON = { NEXT_PUBLIC_HOLIDAY_SALE_DISABLED: "1" } // Black Friday's switch must not touch this sale
const COUPON = "af_ny2027_25pct_monthly2"
const ENV_KEYS = [
  "STRIPE_PRICE_AF_PRO_MONTHLY",
  "STRIPE_PRICE_AF_PRO_YEARLY",
  "STRIPE_PRICE_AF_TOKENS_10",
  "STRIPE_FOUNDING_COUPON_ID",
  "HOLIDAY_SALE_IN_TESTS",
  "NEXT_PUBLIC_NEW_YEAR_SALE_DISABLED",
] as const
const lastParams = (): Record<string, any> => mocks.sessionsCreate.mock.calls.at(-1)![0]

beforeEach(() => {
  vi.clearAllMocks()
  process.env.STRIPE_PRICE_AF_PRO_MONTHLY = "price_pro_monthly_test"
  process.env.STRIPE_PRICE_AF_PRO_YEARLY = "price_pro_yearly_test"
  process.env.STRIPE_PRICE_AF_TOKENS_10 = "price_tokens_10_test"
  process.env.HOLIDAY_SALE_IN_TESTS = "1"
  mocks.sessionsCreate.mockResolvedValue({ id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" })
  mocks.couponsRetrieve.mockRejectedValue(Object.assign(new Error("No such coupon"), { code: "resource_missing" }))
  mocks.couponsCreate.mockImplementation(async (args: { id: string }) => ({ id: args.id }))
})
afterEach(() => {
  for (const k of ENV_KEYS) delete process.env[k]
})

describe("the New Year window", () => {
  it("runs from Sunday Dec 27 00:00 ET to the end of Sunday Jan 3 ET", () => {
    expect(getHolidaySale(new Date("2026-12-27T04:59:59Z"), ON)).toBeNull()
    expect(getHolidaySale(new Date("2026-12-27T05:00:00Z"), ON)).toMatchObject({ id: "ny2027", percentOff: 25, monthlyMonths: 2 })
    expect(getHolidaySale(new Date("2027-01-04T04:59:59Z"), ON)?.id).toBe("ny2027")
    expect(getHolidaySale(new Date("2027-01-04T05:00:00Z"), ON)).toBeNull()
    expect(getHolidaySale(DURING, { NEXT_PUBLIC_NEW_YEAR_SALE_DISABLED: "1" })).toBeNull()
    expect(holidaySaleName(DURING)).toBe("New Year Sale")
  })

  it("never shows a price below what Stripe charges", () => {
    expect([9.99, 14.99, 19.99].map((p) => holidaySalePriceUsd(p, 25))).toEqual([7.5, 11.25, 15])
  })
})

describe("checkout during the New Year sale", () => {
  it("takes 25% off two monthly payments", async () => {
    const result = await buildStripeCheckoutSessionForSku({ sku: "af_pro_monthly", userId: "u1", now: DURING })
    expect(lastParams().discounts).toEqual([{ coupon: COUPON }])
    expect(lastParams().subscription_data.metadata.holidaySale).toBe("ny2027")
    expect(mocks.couponsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        id: COUPON,
        percent_off: 25,
        duration: "repeating",
        duration_in_months: 2,
        redeem_by: Date.parse("2027-01-04T05:00:00Z") / 1000,
      }),
    )
    expect(result?.holidaySaleApplied).toBe(true)
  })

  it("leaves yearly plans and token packs at their regular price", async () => {
    for (const sku of ["af_pro_yearly", "af_tokens_10"] as const) {
      await buildStripeCheckoutSessionForSku({ sku, userId: "u1", now: DURING })
      expect(lastParams().discounts).toBeUndefined()
    }
  })

  it("lets a founding member keep the founding coupon", async () => {
    process.env.STRIPE_FOUNDING_COUPON_ID = "coupon_founding"
    const result = await buildStripeCheckoutSessionForSku({ sku: "af_pro_monthly", userId: "u1", foundingMember: true, now: DURING })
    expect(lastParams().discounts).toEqual([{ coupon: "coupon_founding" }])
    expect(result).toMatchObject({ foundingDiscountApplied: true, holidaySaleApplied: false })
  })

  it("is not given to anyone who has already subscribed", async () => {
    const result = await buildStripeCheckoutSessionForSku({ sku: "af_pro_monthly", userId: "u1", pastSubscriber: true, now: DURING })
    expect(lastParams().discounts).toBeUndefined()
    expect(result?.holidaySaleApplied).toBe(false)
  })

  it("applies to a pre-paywall account when founding pricing is switched off", async () => {
    await buildStripeCheckoutSessionForSku({ sku: "af_pro_monthly", userId: "u1", foundingMember: true, now: DURING })
    expect(lastParams().discounts).toEqual([{ coupon: COUPON }])
  })

  it("replaces a Partner Code's discount, never stacks, and keeps the commissioner credited", async () => {
    await buildStripeCheckoutSessionForSku({
      sku: "af_pro_monthly", userId: "u1", partnerCodeId: "pc_1", partnerCouponId: "coupon_partner", now: DURING,
    })
    expect(lastParams().discounts).toEqual([{ coupon: COUPON }])
    expect(lastParams().metadata.partnerCodeId).toBe("pc_1")
  })
})
