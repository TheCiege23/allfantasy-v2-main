import { NextResponse } from "next/server"
import { isAppleIosShellRequest } from "@/lib/monetization/isAppleIosShellRequest"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import {
  assertNoLeagueSettlementIntent,
  isMonetizationComplianceError,
} from "@/lib/monetization/compliance-guardrails"
import {
  getMonetizationCatalogItemBySku,
  type MonetizationSku,
} from "@/lib/monetization/catalog"
import { resolveSafeReturnPath } from "@/lib/monetization/checkout-urls"
import { buildStripeCheckoutSessionForSku } from "@/lib/monetization/StripeCheckoutSession"
import { switchToSupreme } from "@/lib/monetization/supremeSwitch"
import { getStripeClient } from "@/lib/stripe-client"
import { isFoundingMemberUser } from "@/lib/monetization/foundingMemberServer"
import {
  duplicatePlanReason,
  findLiveStripePlanFamiliesForUser,
  findStripeCustomerIdForUser,
} from "@/lib/monetization/stripeCustomerForUser"
import { enforcePaidSubscriptionGeo } from "@/lib/geo/enforcePaidSubscriptionGeo"
import { enforcePaidAccountLock } from "@/lib/geo/enforcePaidAccountLock"
import { buildSubscriptionMetaEvent } from "@/lib/monetization/meta"
import { trackMetaServerEvent } from "@/lib/meta-capi"
import { cookies } from "next/headers"
import { getHolidaySale, saleIsForNewSubscribers } from "@/lib/monetization/holidaySale"
import { recordFunnelEvent } from "@/lib/analytics/recordFunnelEvent"
import { MONETIZATION } from "@/lib/analytics/eventNames"
import { normalizeEntrySource } from "@/lib/monetization/upgradeEntrySource"
import { hasNeverSubscribed, trialDaysForCheckout } from "@/lib/monetization/freeTrialEligibility"
import {
  validateCouponForUser,
  createPendingRedemption,
  calculateDiscountedAmounts,
  findSponsorCoupon,
} from "@/lib/promotions/sponsorCoupon"
import { resolvePartnerCheckout } from "@/lib/partner-codes/checkout"
import { clientIpFromHeaders } from "@/lib/http/clientIp"
import { PARTNER_CODE_COOKIE } from "@/lib/partner-codes/flags"

type CheckoutSubscriptionBody = {
  sku?: string
  returnPath?: string
  /** Optional sponsor/promo code entered by user at checkout (e.g. "WassupFred") */
  couponCode?: string
  /** Which surface sent the buyer (lib/monetization/upgradeEntrySource.ts). Normalized; junk is dropped. */
  entrySource?: string
  /**
   * The buyer confirmed switching their current plan to Supreme. A switch charges the card on file with no
   * Checkout page in between, so it never happens without this (the first request gets `confirm_switch`).
   */
  confirmSwitch?: boolean
}

export async function POST(req: Request) {
  try {
    if (isAppleIosShellRequest(req)) {
      return NextResponse.json({ error: "Use Apple In-App Purchase in the iOS app." }, { status: 403 })
    }
    const geoBlock = await enforcePaidSubscriptionGeo(req)
    if (geoBlock) return geoBlock

    const session = (await getServerSession(authOptions as any)) as
      | { user?: { id?: string; email?: string | null } }
      | null
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    // A card-locked account never reaches Stripe (lib/subscription/paidStateRefusal).
    const accountLock = await enforcePaidAccountLock(session.user.id)
    if (accountLock) return accountLock

    const body = (await req.json()) as CheckoutSubscriptionBody
    const sku = String(body?.sku ?? "").trim()
    if (!sku) {
      return NextResponse.json({ error: "Missing sku" }, { status: 400 })
    }

    assertNoLeagueSettlementIntent(sku, {
      route: "/api/monetization/checkout/subscription",
      purchaseType: "subscription",
      sku,
    })

    const item = getMonetizationCatalogItemBySku(sku as MonetizationSku)
    if (!item || item.type !== "subscription" || !item.planFamily) {
      return NextResponse.json({ error: "Invalid subscription sku" }, { status: 400 })
    }

    // Nothing used to stop a second checkout for a plan the user already pays for —
    // Stripe would simply bill both.
    const livePlanFamilies = await findLiveStripePlanFamiliesForUser(session.user.id)
    const duplicate = duplicatePlanReason(livePlanFamilies, item.planFamily)
    if (duplicate) {
      return NextResponse.json(
        {
          error:
            duplicate === "has_supreme"
              ? "AF Supreme already includes this plan. You can manage your subscription in Settings → Billing."
              : "You already have this plan. You can manage it in Settings → Billing.",
          code: "already_subscribed",
        },
        { status: 409 }
      )
    }

    /*
     * 🛑 SUPREME OVER PRO / COMMISSIONER IS A SWITCH, NOT A SECOND SUBSCRIPTION (owner's decision,
     * 2026-11-16 — lib/monetization/supremeSwitch.ts). The plan they already pay for becomes Supreme,
     * charged only the difference; no Checkout page. `not_applicable` falls through to a normal checkout.
     */
    if (item.planFamily === "af_supreme" && (livePlanFamilies.has("af_pro") || livePlanFamilies.has("af_commissioner"))) {
      if (body?.confirmSwitch !== true) {
        const current = livePlanFamilies.has("af_commissioner") && livePlanFamilies.has("af_pro")
          ? "AF Pro and AF Commissioner plans"
          : livePlanFamilies.has("af_commissioner") ? "AF Commissioner plan" : "AF Pro plan"
        const price = `$${item.amountUsd.toFixed(2)}/${item.interval === "year" ? "year" : "month"}`
        return NextResponse.json(
          {
            code: "confirm_switch",
            message: `Switch your ${current} to AF Supreme? Your card on file is charged the difference for the rest of this billing period today, then ${price}. You won't be billed for both.`,
          },
          { status: 409 }
        )
      }
      const entrySourceForSwitch = normalizeEntrySource(body?.entrySource)
      const result = await switchToSupreme({
        userId: session.user.id,
        supremeSku: item.sku,
        stripe: getStripeClient(),
        entrySource: entrySourceForSwitch,
      })
      if (result.kind === "failed") {
        return NextResponse.json({ error: result.error, code: result.code }, { status: result.status })
      }
      if (result.kind === "switched") {
        try {
          const jar = await cookies()
          await recordFunnelEvent({
            event: MONETIZATION.PLAN_SWITCHED,
            userId: session.user.id,
            getCookie: (name) => jar.get(name)?.value,
            meta: { sku: item.sku, from_sku: result.fromSku, entry_source: entrySourceForSwitch ?? "unknown", cancelled: result.cancelledSubscriptionIds.length },
          })
        } catch {
          // Never costs the switch.
        }
        const returnTo = resolveSafeReturnPath(body?.returnPath, "/pricing")
        const sep = returnTo.includes("?") ? "&" : "?"
        // Same success landing a checkout uses; the rows already say Supreme, so the sync banner settles at once.
        return NextResponse.json({ url: `${returnTo}${sep}checkout=success&switched=1`, sku: item.sku, purchaseType: "subscription", switched: true })
      }
    }

    // ── Coupon validation (server-side, client discount never trusted) ──────
    let resolvedCouponCode: string | null = null
    let couponDiscountPercent = 0
    let discountInfo: { discountAmountCents: number; totalCents: number } | null = null
    const rawCouponCode = String(body?.couponCode ?? "").trim()
    if (rawCouponCode) {
      const validation = await validateCouponForUser({
        userId: session.user.id,
        rawCode: rawCouponCode,
        productType: "subscription",
      })
      if (validation.valid) {
        resolvedCouponCode = validation.normalizedCode
        couponDiscountPercent = validation.discountPercent
        const subtotalCents = Math.round(item.amountUsd * 100)
        discountInfo = calculateDiscountedAmounts(subtotalCents, couponDiscountPercent)

        const coupon = findSponsorCoupon(validation.normalizedCode)
        if (coupon) {
          await createPendingRedemption({
            userId: session.user.id,
            normalizedCode: coupon.normalizedCode,
            displayCode: coupon.displayCode,
            sponsorName: coupon.sponsorName,
            campaignName: coupon.campaignName,
            discountPercent: coupon.discountPercent,
            appliesTo: "subscription",
            productKey: item.sku,
            amountSubtotalCents: Math.round(item.amountUsd * 100),
            discountAmountCents: discountInfo.discountAmountCents,
            amountTotalCents: discountInfo.totalCents,
          }).catch((err) =>
            console.error("[checkout/subscription] createPendingRedemption failed:", err)
          )
        }
      }
    }

    const returnPath = resolveSafeReturnPath(body?.returnPath, "/pricing")
    const entrySource = normalizeEntrySource(body?.entrySource)
    /*
     * The AF Pro free trial (lib/monetization/freeTrial.ts), decided HERE on the server: AF Pro only,
     * and only for an account that has never had a subscription. The iOS shell never gets this far
     * (refused at the top of this handler), so a store build is never offered it.
     */
    const trialDays = await trialDaysForCheckout(session.user.id, item.sku)
    /*
     * Founding-member pricing (lib/monetization/foundingMember.ts): an account created before
     * the paywall start gets STRIPE_FOUNDING_COUPON_ID on its subscription. Not looked up when a
     * sponsor code was validated — that code is what the buyer was shown and it wins — and
     * `isFoundingMemberUser` reads nothing at all while the env var is unset.
     */
    const foundingMember = resolvedCouponCode ? false : await isFoundingMemberUser(session.user.id)
    /*
     * Commissioner Partner Codes (lib/partner-codes): a typed code that is not a sponsor code may be a
     * commissioner's, and a buyer who arrived through /join/CODE carries it in a cookie. Either attaches
     * them to that commissioner; their FIRST subscription gets the friend discount. Off unless
     * PARTNER_CODES_ENABLED=1 (resolvePartnerCheckout returns `none`).
     */
    const partner = await resolvePartnerCheckout({
      userId: session.user.id,
      email: session.user.email ?? null,
      typedCode: resolvedCouponCode ? null : rawCouponCode || null,
      cookieCode: readCookie(req, PARTNER_CODE_COOKIE),
      ip: clientIpFromHeaders(req.headers),
      item,
    })
    if (partner.kind === "refused") {
      return NextResponse.json({ error: partner.message, code: "partner_code_refused" }, { status: 400 })
    }
    // The New Year sale is for accounts that never subscribed. Read only while such a sale is running.
    const sale = getHolidaySale()
    const pastSubscriber =
      sale && saleIsForNewSubscribers(sale) ? !(await hasNeverSubscribed(session.user.id)) : false
    // Canonical checkout: charge is derived from the catalog price id
    // (STRIPE_PRICE_AF_*), guaranteeing charged == displayed catalog price.
    const checkout = await buildStripeCheckoutSessionForSku({
      sku: item.sku,
      userId: session.user.id,
      userEmail: session.user.email ?? null,
      stripeCustomerId: await findStripeCustomerIdForUser(session.user.id),
      returnPath,
      couponCode: resolvedCouponCode,
      couponPercentOff: resolvedCouponCode ? couponDiscountPercent : null,
      foundingMember,
      pastSubscriber,
      entrySource,
      trialDays,
      partnerCouponId: partner.kind === "discount" ? partner.couponId : null,
      partnerCodeId: partner.kind === "discount" ? partner.partnerCodeId : null,
    })
    if (!checkout || checkout.purchaseType !== "subscription") {
      return NextResponse.json(
        {
          error:
            "Checkout is temporarily unavailable for this subscription plan. Please try again shortly.",
        },
        { status: 503 }
      )
    }

    const metaEvent = buildSubscriptionMetaEvent("InitiateCheckout", item, {
      sourceId: `subscription:${session.user.id}:${item.sku}`,
    })
    await trackMetaServerEvent({
      eventName: metaEvent.eventName,
      eventId: metaEvent.eventId,
      customData: metaEvent.customData,
      email: session.user.email ?? null,
      userId: session.user.id,
      request: req,
      source: "subscription_checkout_start",
    }).catch((metaError) => {
      console.warn("[monetization checkout] Meta InitiateCheckout failed:", metaError)
      return null
    })

    /*
     * The funnel's `monetization.checkout_started` (2026-11-15), with the surface that sent the buyer.
     * Best-effort: recordFunnelEvent never throws, and the cookie read is guarded for the same reason.
     */
    try {
      const jar = await cookies()
      await recordFunnelEvent({
        event: MONETIZATION.CHECKOUT_STARTED,
        userId: session.user.id,
        getCookie: (name) => jar.get(name)?.value,
        meta: { sku: item.sku, plan_family: item.planFamily, entry_source: entrySource ?? "unknown", trial_days: trialDays },
      })
    } catch {
      // Never costs the checkout.
    }

    return NextResponse.json({
      url: checkout.url,
      sku: item.sku,
      purchaseType: "subscription",
      metaEvent,
      foundingDiscountApplied: checkout.foundingDiscountApplied,
      trialDays,
      ...(resolvedCouponCode
        ? {
            couponApplied: true,
            couponCode: resolvedCouponCode,
            discountPercent: couponDiscountPercent,
            discountAmountCents: discountInfo?.discountAmountCents ?? null,
          }
        : { couponApplied: false }),
    })
  } catch (error) {
    if (isMonetizationComplianceError(error)) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode }
      )
    }
    console.error("POST /api/monetization/checkout/subscription error:", error)
    return NextResponse.json({ error: "Checkout failed" }, { status: 500 })
  }
}

/** One cookie from the request header (not `cookies()`: tests call this route outside a request scope). */
function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const eq = part.indexOf("=")
    if (eq > 0 && part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim()) || null
      } catch {
        return null
      }
    }
  }
  return null
}
