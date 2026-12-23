import { prisma } from "@/lib/prisma"
import { resolveSubscriptionStatus } from "@/lib/subscription/SubscriptionStatusResolver"

/**
 * What Settings › Billing needs to describe each subscription truthfully.
 *
 * ⚠ THE ENTITLEMENT SNAPSHOT IS BUILT FOR GATING, AND BILLING WAS READING IT AS IF IT WERE AN
 * ACCOUNT STATEMENT. It is one merged answer — which plans unlock features right now, one status, the
 * latest date across every row — and that is exactly right for a paywall and wrong for this tab:
 *
 *  - A plan whose payment failed grants nothing, so the snapshot drops it. Billing then had no name
 *    to show and read "AF Free" beside a red "past due" chip, with no way to fix the card, to
 *    someone still being charged.
 *  - "Renews <date>" was printed for anything active — including a cancelled plan running out its
 *    paid period, and a reward that never bills.
 *  - "Manage billing" was offered to every plan holder, and sent the ones with no card on file
 *    (a referral reward, a grant) round a redirect loop.
 *
 * So this is the per-subscription view, from the same rows, with nothing merged away.
 */

export type BillingStore = "stripe" | "apple" | "google_play" | "reward" | "other"
export type BillingLineState = "active" | "grace" | "past_due"

export type BillingLine = {
  /** Catalog SKU (`af_pro_monthly`), when the row has one. */
  sku: string | null
  /** Plan family (`af_pro`), from the SKU or else the plan's code. */
  planFamily: string | null
  interval: "month" | "year" | null
  store: BillingStore
  state: BillingLineState
  /** End of the paid period, ISO. */
  periodEnd: string | null
  /** End of the extra days after a failed payment, ISO. */
  graceEnd: string | null
  /**
   * `true`: the store said it renews (`cancelAtPeriodEnd` is explicitly false) and nothing is wrong.
   * `false`: known NOT to renew — cancelled, set to stop at the period's end, or a reward.
   * `null`: the store has not told us. ⚠ An "active" row may already be cancelled, so the tab must not
   * print "Renews" for this one.
   */
  renews: boolean | null
}

export type BillingSummary = {
  lines: BillingLine[]
  /** A Stripe customer exists, so /api/subscription/billing-portal can open a portal. */
  hasStripeCustomer: boolean
}

export type BillingRow = {
  sku: string | null
  status: string | null
  source: string | null
  stripeCustomerId: string | null
  currentPeriodEnd: Date | null
  gracePeriodEnd: Date | null
  expiresAt: Date | null
  cancelAtPeriodEnd: boolean | null
  plan?: { code: string | null } | null
}

const REWARD_SOURCES = new Set(["partner_reward", "referral_reward"])
const STATE_ORDER: Record<BillingLineState, number> = { active: 0, grace: 1, past_due: 2 }

function storeOf(source: string | null): BillingStore {
  const s = (source ?? "").trim().toLowerCase()
  if (s === "stripe" || s === "apple" || s === "google_play") return s
  return REWARD_SOURCES.has(s) ? "reward" : "other"
}

function isCancelledStatus(status: string | null): boolean {
  const s = (status ?? "").trim().toLowerCase()
  return s === "canceled" || s === "cancelled"
}

function renewsOf(row: BillingRow, store: BillingStore, state: BillingLineState): boolean | null {
  if (isCancelledStatus(row.status) || store === "reward" || row.cancelAtPeriodEnd === true) return false
  // `expiresAt` is a hard stop, and a failing payment may yet end the plan: promise nothing for either.
  const canSay = state === "active" && row.expiresAt === null && row.currentPeriodEnd !== null
  return canSay && row.cancelAtPeriodEnd === false ? true : null
}

/** Pure: rows in, lines out. Expired rows are history and are left out. */
export function summarizeBillingRows(rows: readonly BillingRow[], now: Date = new Date()): BillingSummary {
  const lines: BillingLine[] = []
  for (const row of rows) {
    const state = resolveSubscriptionStatus(
      {
        status: row.status,
        currentPeriodEnd: row.currentPeriodEnd,
        gracePeriodEnd: row.gracePeriodEnd,
        expiresAt: row.expiresAt,
      },
      now
    )
    if (state !== "active" && state !== "grace" && state !== "past_due") continue
    const sku = row.sku?.trim().toLowerCase() || null
    const interval = sku?.endsWith("_monthly") ? "month" : sku?.endsWith("_yearly") ? "year" : null
    const planFamily = sku?.replace(/_(monthly|yearly)$/, "") ?? row.plan?.code?.trim().toLowerCase() ?? null
    const store = storeOf(row.source)
    const end = row.expiresAt ?? row.currentPeriodEnd
    lines.push({
      sku,
      planFamily,
      interval,
      store,
      state,
      periodEnd: end ? end.toISOString() : null,
      graceEnd: row.gracePeriodEnd ? row.gracePeriodEnd.toISOString() : null,
      renews: renewsOf(row, store, state),
    })
  }

  // A plan that is live on one row is not also "past due" because an older row for it failed.
  const live = new Set(lines.filter((l) => l.state !== "past_due").map((l) => l.planFamily))
  const kept = lines.filter((l) => l.state !== "past_due" || !live.has(l.planFamily))
  kept.sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state])

  return { lines: kept, hasStripeCustomer: rows.some((row) => Boolean(row.stripeCustomerId)) }
}

/** The live SKUs in a summary — what /pricing marks "Current plan". */
export function heldSkusOf(summary: BillingSummary | null): string[] {
  if (!summary) return []
  const skus = new Set<string>()
  for (const line of summary.lines) if (line.sku && line.state !== "past_due") skus.add(line.sku)
  return Array.from(skus)
}

/**
 * One read of the viewer's subscription rows. `null` means the read FAILED — "unknown", which the
 * tab must not render as "no subscriptions".
 */
export async function readBillingSummary(userId: string, now: Date = new Date()): Promise<BillingSummary | null> {
  try {
    const rows = (await prisma.userSubscription.findMany({
      where: { userId },
      select: {
        sku: true,
        status: true,
        source: true,
        stripeCustomerId: true,
        currentPeriodEnd: true,
        gracePeriodEnd: true,
        expiresAt: true,
        cancelAtPeriodEnd: true,
        plan: { select: { code: true } },
      },
      orderBy: [{ currentPeriodEnd: "desc" }, { createdAt: "desc" }],
    })) as BillingRow[]
    return summarizeBillingRows(rows, now)
  } catch {
    return null
  }
}
