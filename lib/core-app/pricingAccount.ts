import type { BillingLine } from '@/lib/subscription/billingSummary'

/** The end of the viewer's plan, and whether it renews then: null means the store has not told us. */
export type PlanEnd = { date: string; renews: boolean | null }

/**
 * The signed-in viewer's standing on /pricing (the Plans board's "You're on …" banner and the YOUR PLAN
 * chip). Read on the server from the same entitlement resolver the /core shell uses; null for a
 * signed-out visitor or a failed read, in which case the page renders exactly as it did before.
 */
export type PricingAccount = {
  /** Plans actually held (not bundle-expanded), e.g. ['supreme']. Empty on the free tier. */
  planIds: string[]
  /** Display name of the first held plan; null on the free tier. */
  planName: string | null
  /** When the plan named above ends; null when there is no date we can stand behind (`planEndOf`). */
  planEnd: PlanEnd | null
  /** Spendable tokens; null when the read did not return one. */
  tokenBalance: number | null
  /**
   * SKUs of the live subscriptions (e.g. `af_pro_monthly`), any store. The card for exactly that SKU
   * reads "Current plan" instead of offering it again. Absent/empty when unread.
   */
  heldSkus?: string[]
  /** Tokens spent per week, net of refunds, oldest first (lib/tokens/weeklyTokenSpend.ts); null when unread. */
  weeklySpend?: { weekStart: string; spent: number }[] | null
}

/**
 * When the plan the page names ends, and whether it renews.
 *
 * ⚠ NOT THE ENTITLEMENT'S `currentPeriodEnd`. That is the latest date across every plan and grant, and it says
 * nothing about renewing: the page printed "Renews" from it for cancelled plans too. It is only used when
 * there is no subscription row to read (a granted plan, or `lines` null because the read failed), and then
 * without a claim either way.
 */
export function planEndOf(
  planId: string | undefined,
  lines: readonly BillingLine[] | null,
  entitlementEnd: string | null,
  now: Date = new Date()
): PlanEnd | null {
  if (!planId) return null
  const own: Pick<BillingLine, 'periodEnd' | 'renews'>[] = lines?.length
    ? // Not `grace`: its payment failed, so the period's end is no promise. Billing explains it.
      lines.filter((l) => l.state === 'active' && l.planFamily?.replace(/^af_/, '') === planId)
    : [{ periodEnd: entitlementEnd, renews: null }]
  const ends = own.flatMap((l) =>
    l.periodEnd && Date.parse(l.periodEnd) > now.getTime() ? [{ date: l.periodEnd, renews: l.renews }] : []
  )
  // Held twice (monthly and yearly): the one that goes on decides, then the later date.
  const certainty = (e: PlanEnd) => (e.renews === true ? 0 : e.renews === null ? 1 : 2)
  return ends.sort((a, b) => certainty(a) - certainty(b) || Date.parse(b.date) - Date.parse(a.date))[0] ?? null
}

const FAMILY_BY_PLAN: Record<string, string> = {
  pro: 'af_pro',
  commissioner: 'af_commissioner',
  supreme: 'af_supreme',
}

/** AF Supreme bundles these three (SUPREME_INCLUDED_PLAN_IDS; AF Legacy again since 2026-11-27). */
const SUPREME_INCLUDES = new Set(['af_pro', 'af_commissioner', 'af_war_room'])

/**
 * `yours` — the viewer holds this plan; `included` — they hold Supreme and this lane is inside it;
 * null — neither (or no account). The Free card is `yours` only for a signed-in viewer with no plan.
 */
export function pricingCardStatus(family: string, account: PricingAccount | null): 'yours' | 'included' | null {
  if (!account) return null
  if (family === 'free') return account.planIds.length === 0 ? 'yours' : null
  const held = account.planIds.map((id) => FAMILY_BY_PLAN[id]).filter(Boolean)
  if (held.includes(family)) return 'yours'
  if (account.planIds.includes('supreme') && SUPREME_INCLUDES.has(family)) return 'included'
  return null
}
