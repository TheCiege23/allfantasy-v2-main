import { NextResponse } from "next/server"
import { getMonetizationCatalogItemBySku, type MonetizationSku } from "@/lib/monetization/catalog"
import {
  ApplePurchaseError,
  applyApplePurchase,
  expireAppleSubscription,
  markAppleBillingRetry,
  recordAppleAutoRenew,
} from "@/lib/monetization/applePurchases"
import { onPartnerAppleNotification } from "@/lib/partner-codes/storeLedger"
import {
  appleIapConfigured,
  getCurrentAppleTransaction,
  verifyAppleNotification,
  verifyAppleRenewalInfo,
  verifyAppleTransaction,
} from "@/lib/monetization/appleStore"
import { TokenSpendService } from "@/lib/tokens/TokenSpendService"
import { notifySupportOfSubscription, planNameForSku, type SubscriptionAlertKind } from "@/lib/notifications/supportAlerts"

const EXPIRY_REASON: Record<string, string> = {
  VOLUNTARY: "Canceled by the customer",
  BILLING_RETRY: "Payment could not be collected",
  PRICE_INCREASE: "Did not accept a price increase",
  PRODUCT_NOT_FOR_SALE: "Plan no longer sold",
}

/** Which support@ email an Apple notification earns, if any (subscriptions only). */
function appleAlertKind(type: string | undefined, subtype: string | undefined): SubscriptionAlertKind | null {
  if (type === "SUBSCRIBED") return "started"
  if (type === "DID_CHANGE_RENEWAL_STATUS") {
    return subtype === "AUTO_RENEW_DISABLED" ? "cancel_requested" : subtype === "AUTO_RENEW_ENABLED" ? "resumed" : null
  }
  if (type === "EXPIRED" || type === "GRACE_PERIOD_EXPIRED") return "ended"
  if (type === "REFUND" || type === "REVOKE") return "refunded"
  return null
}

/** Apple prices are in milliunits of the currency. */
function applePrice(transaction: unknown): string | null {
  const t = transaction as { price?: number; currency?: string }
  if (typeof t.price !== "number") return null
  const amount = (t.price / 1000).toFixed(2)
  return t.currency === "USD" || !t.currency ? `$${amount}` : `${amount} ${t.currency}`
}

export const runtime = "nodejs"

export async function POST(request: Request) {
  if (!appleIapConfigured()) {
    return NextResponse.json({ error: "Apple purchases are not configured" }, { status: 503 })
  }
  let body: { signedPayload?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }
  if (typeof body.signedPayload !== "string" || body.signedPayload.length > 100_000) {
    return NextResponse.json({ error: "Missing Apple signed payload" }, { status: 400 })
  }
  try {
    const { payload, environment } = await verifyAppleNotification(body.signedPayload)
    const signedTransaction = payload.data?.signedTransactionInfo
    if (!signedTransaction) return NextResponse.json({ ok: true }) // TEST or summary notification
    const transaction = await verifyAppleTransaction(signedTransaction)
    const item = getMonetizationCatalogItemBySku(transaction.productId as MonetizationSku)
    if (!item || !transaction.transactionId) return NextResponse.json({ ok: true })

    switch (payload.notificationType) {
      case "ONE_TIME_CHARGE":
        if (item.type === "token_pack" && transaction.appAccountToken) {
          const current = await getCurrentAppleTransaction(transaction.transactionId, environment)
          if (!current.revocationDate) {
            await applyApplePurchase(current, transaction.appAccountToken)
          }
        }
        break
      case "SUBSCRIBED":
      case "DID_RENEW":
      case "DID_RECOVER":
      case "DID_CHANGE_RENEWAL_PREF":
      case "OFFER_REDEEMED":
      case "RENEWAL_EXTENDED":
        if (item.type === "subscription" && transaction.appAccountToken) {
          // A delayed renewal notification cannot revive a subsequently refunded period.
          const current = await getCurrentAppleTransaction(transaction.transactionId, environment)
          if (current.revocationDate) {
            await expireAppleSubscription(current, "expired")
          } else if (current.expiresDate && current.expiresDate > Date.now()) {
            await applyApplePurchase(current, current.appAccountToken || transaction.appAccountToken)
          }
        }
        break
      case "DID_FAIL_TO_RENEW":
        // Billing retry (lib/monetization/applePurchases.ts markAppleBillingRetry). With a grace period,
        // its end date is only in the signed renewal info.
        if (item.type === "subscription") {
          let graceEnd: Date | null = null
          const signedRenewal = payload.data?.signedRenewalInfo
          if (payload.subtype === "GRACE_PERIOD" && signedRenewal) {
            const renewal = await verifyAppleRenewalInfo(signedRenewal, environment)
            graceEnd = typeof renewal.gracePeriodExpiresDate === "number" ? new Date(renewal.gracePeriodExpiresDate) : null
          }
          await markAppleBillingRetry(transaction, graceEnd)
        }
        break
      case "EXPIRED":
      case "GRACE_PERIOD_EXPIRED":
        if (item.type === "subscription") await expireAppleSubscription(transaction, "expired")
        break
      case "REFUND":
      case "REVOKE":
        if (item.type === "subscription") {
          await expireAppleSubscription(transaction, "expired")
        } else {
          await new TokenSpendService().reverseApplePackagePurchase(transaction.transactionId,
            transaction.appAccountToken ? { userId: transaction.appAccountToken, packageSku: item.sku } : undefined)
        }
        break
      default:
        // A cancellation turns off future renewals; access remains until the paid period ends.
        break
    }
    // Whether it will renew, for Settings › Billing. A label on the purchase, not a condition for it: info
    // that will not verify is skipped, while a failed write is retried by Apple like any other. A failed
    // payment is left out: it does not change the setting, and Billing shows the payment problem instead.
    if (
      item.type === "subscription" &&
      payload.data?.signedRenewalInfo &&
      payload.notificationType !== "DID_FAIL_TO_RENEW"
    ) {
      const renewal = await verifyAppleRenewalInfo(payload.data.signedRenewalInfo, environment).catch((error) => {
        console.error("[apple/notifications] Renewal info could not be verified", error)
        return null
      })
      await recordAppleAutoRenew(transaction, renewal?.autoRenewStatus)
    }
    // Commissioner Partner Codes (lib/partner-codes/storeLedger.ts): commission, refunds and churn for
    // a subscriber a commissioner brought. After the purchase is applied; never throws; off unless
    // PARTNER_CODES_ENABLED=1. The transaction id is its no-double-pay key, so Apple's retries are safe.
    await onPartnerAppleNotification(payload.notificationType ?? "", transaction)
    // Only reached once the notification is applied; a failed one is retried by Apple and mails then.
    const alertKind = item.type === "subscription" ? appleAlertKind(payload.notificationType, payload.subtype) : null
    if (alertKind) {
      void notifySupportOfSubscription({
        kind: alertKind,
        store: "apple",
        userId: transaction.appAccountToken || null,
        plan: planNameForSku(item.sku),
        amount: alertKind === "started" ? applePrice(transaction) : null,
        accessUntil: transaction.expiresDate ? new Date(transaction.expiresDate) : null,
        reason: alertKind === "ended" && payload.subtype ? EXPIRY_REASON[payload.subtype] ?? null : null,
        reference: transaction.originalTransactionId ?? transaction.transactionId,
      })
    }
    return NextResponse.json({ ok: true })
  } catch (error) {
    if (error instanceof ApplePurchaseError && error.status < 500) {
      console.error("[apple/notifications] Cannot apply verified notification", error)
    } else {
      console.error("[apple/notifications] Notification processing failed", error)
    }
    // Apple retries non-2xx notifications. Never acknowledge an unprocessed refund or renewal.
    return NextResponse.json({ error: "Apple notification processing failed" }, { status: 503 })
  }
}
