import "server-only"

import type Stripe from "stripe"
import { prisma } from "@/lib/prisma"
import { getStripeClient } from "@/lib/stripe-client"
import { LIVE_STATUSES } from "./retention"

/**
 * Asks Stripe whether a plan renews, for the card plans we have no answer for yet.
 *
 * `cancelAtPeriodEnd` is written by the subscription webhook, so it is empty in two cases: plans bought
 * before the column existed (a yearly one could stay that way for a year), and a plan so new that Stripe
 * has sent no update about it since checkout. Settings › Billing says only "current period ends" until
 * it knows. This fills them in and then finds nothing to do.
 *
 * Read-only against Stripe. Rides /api/cron/reap-sync-runs with the other hourly billing passes.
 */

/** One Stripe read each, one after another; more waiting rows simply take another hour. */
const LIMIT = 40

export type RenewalFillResult = { ran: true; candidates: number; filled: number; failed: number }

type Deps = { db?: Pick<typeof prisma, "userSubscription">; stripe?: () => Pick<Stripe, "subscriptions"> }

export async function runRenewalFlagFillPass(deps: Deps = {}): Promise<RenewalFillResult> {
  const db = deps.db ?? prisma
  const stripe = deps.stripe ?? (() => getStripeClient())
  const rows = await db.userSubscription.findMany({
    where: {
      source: "stripe",
      cancelAtPeriodEnd: null,
      stripeSubscriptionId: { not: null },
      status: { in: [...LIVE_STATUSES] },
      currentPeriodEnd: { gt: new Date() },
    },
    select: { id: true, stripeSubscriptionId: true },
    // Newest first, so a row Stripe will not answer for cannot hold up the people who just subscribed.
    orderBy: { createdAt: "desc" },
    take: LIMIT,
  })
  const result: RenewalFillResult = { ran: true, candidates: rows.length, filled: 0, failed: 0 }
  for (const row of rows) {
    try {
      const sub = await stripe().subscriptions.retrieve(row.stripeSubscriptionId!)
      // Only while still unanswered: a webhook that arrived during the read is newer than this.
      const { count } = await db.userSubscription.updateMany({
        where: { id: row.id, cancelAtPeriodEnd: null },
        data: { cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end || sub.cancel_at) },
      })
      result.filled += count
    } catch {
      result.failed++
    }
  }
  return result
}
