import 'server-only'

/**
 * WHAT A CHIMMY TEAM SENDS BACK WHEN AN OFFER IS CLOSE.
 *
 * The ideas come from the one counter planner every trade screen uses (lib/league-trade-engine/offerChanges.ts), so
 * a manager sees the same advice Chimmy acts on. Chimmy sends real offers, so it is held to more than a person is:
 *
 *   - only for an offer that is close (`COUNTER_GAP_LIMIT`); anything further away is simply declined;
 *   - it asks only for bench players, picks or FAAB, never a starter, and never has to drop anybody;
 *   - it wants its own manager's margin, not just an even deal;
 *   - the whole changed deal must pass the same yes-or-no Chimmy gives any offer (`accepts`).
 *
 * The weekly limit and the send itself belong to the caller. Any doubt, error or timeout is null: a plain decline.
 */
import { planOfferChanges } from '@/lib/league-trade-engine/offerChanges'
import type { TradeCounterIdea } from '@/lib/decision-os/trade/tradeAdvice'
import type { TradeAssetInput } from '@/lib/league-trade-engine/types'
import { withTimeout } from '@/lib/async-utils'

/** The furthest an offer may be from enough, as a share of what Chimmy would give up. */
export const COUNTER_GAP_LIMIT = 0.35
/** Planning reads and grades the whole league's deal. Longer than this and Chimmy declines instead. */
export const COUNTER_PLAN_MS = 20_000

/** How far short an offer is, both sides weighed as Chimmy weighs them. */
export function isCloseOffer(verdict: { give: number; get: number }, margin: number): boolean {
  const need = verdict.give * (1 + margin) - verdict.get
  return verdict.give > 0 && verdict.get > 0 && need > 0 && need <= verdict.give * COUNTER_GAP_LIMIT
}

/** One plain line the other manager reads. */
export function chimmyCounterReason(idea: Pick<TradeCounterIdea, 'added' | 'removed' | 'move'>): string {
  const named = (name: string | null) => (name && /^\d{4} /.test(name) ? `the ${name}` : name ?? 'one more player')
  if (!idea.added) return `Chimmy would do this deal if it keeps ${named(idea.removed)}.`
  if (!idea.removed) return `Chimmy would do this deal with ${named(idea.added)} added.`
  return `Chimmy would do this deal with ${named(idea.added)} instead of ${named(idea.removed)}.`
}

export async function planChimmyCounter(args: {
  leagueId: string
  /** The commissioner who handed the team over. Read for access only: nothing of theirs is graded. */
  actorUserId: string
  rosterId: string
  otherRosterId: string
  season: number | null
  items: readonly TradeAssetInput[]
  margin: number
  /** Chimmy's own answer to a whole deal. */
  accepts: (items: TradeAssetInput[]) => Promise<boolean>
}): Promise<{ items: TradeAssetInput[]; reason: string } | null> {
  const find = async () => {
    const planned = await planOfferChanges({
      leagueId: args.leagueId, userId: args.actorUserId, rosterId: args.rosterId, otherRosterId: args.otherRosterId,
      season: args.season, items: args.items, mode: 'answer', chimmy: { margin: args.margin },
    })
    // In the planner's own order. The first one Chimmy would say yes to is the one it sends.
    for (const { idea, items } of planned?.changes ?? []) {
      if (await args.accepts(items)) return { items, reason: chimmyCounterReason(idea) }
    }
    return null
  }
  const found = await withTimeout(find(), COUNTER_PLAN_MS)
  return found.ok ? found.value : null
}
