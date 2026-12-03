/**
 * Chimmy bid rounds on ONE open lot, repeated until the lot settles. PURE orchestration: no database,
 * no clock of its own (the caller passes `now`), no model call.
 *
 * WHY. With nobody in the draft room the automation tick runs from the cron, about once a minute, and
 * each tick used to run ONE Chimmy bid round per lot. A round is finite (each team bids at most once,
 * lowest ceiling first), so an unattended lot closed after one or two rounds with the price wherever
 * that round left it, far below what the Chimmy teams were willing to pay. A live room keeps raising
 * until only one team is still willing; this does the same within a tick: rounds repeat until no Chimmy
 * team raises (each stops at its own ceiling), so the lot ends with the team whose ceiling is highest
 * holding it at about one raise over the runner-up's ceiling.
 *
 * Every round re-reads the room (`read`), so a manager's bid placed between rounds is what the next
 * round answers, and a lot that closed or changed stops the loop. Each bid still goes through the
 * engine's own `placeBid`, which sets the clock exactly as any bid does: nothing here extends it. The
 * loop stops before the lot's clock would run out, and is bounded in rounds and wall time.
 */

export const SETTLE_MAX_ROUNDS = 20
export const SETTLE_BUDGET_MS = 5_000
/** A round is not started with less than this left on the lot's clock: its bids would arrive after it. */
export const SETTLE_CLOCK_MARGIN_MS = 1_000

export type SettleLotView = {
  /** Identifies the lot (player + nominator), so a lot that closed and reopened is not mistaken for this one. */
  key: string
  /** The bid clock, epoch ms. Null: no clock (the caller closes the lot itself). */
  timerEndAt: number | null
}

export type SettleStop = 'settled' | 'lot_closed' | 'clock' | 'max_rounds' | 'time_budget'

export async function settleChimmyBidding<T extends SettleLotView>(args: {
  /** The open lot as the room has it now; null when no lot is open. */
  read: () => Promise<T | null>
  /** One round of Chimmy bids against that view. Returns how many bids the engine accepted. */
  round: (view: T) => Promise<number>
  now: () => number
  maxRounds?: number
  budgetMs?: number
  clockMarginMs?: number
}): Promise<{ rounds: number; bids: number; stopped: SettleStop }> {
  const maxRounds = Math.max(1, Math.floor(args.maxRounds ?? SETTLE_MAX_ROUNDS))
  const budgetMs = Math.max(0, args.budgetMs ?? SETTLE_BUDGET_MS)
  const margin = Math.max(0, args.clockMarginMs ?? SETTLE_CLOCK_MARGIN_MS)
  const startedAt = args.now()
  let lotKey: string | null = null
  let rounds = 0
  let bids = 0
  for (;;) {
    if (rounds >= maxRounds) return { rounds, bids, stopped: 'max_rounds' }
    if (rounds > 0 && args.now() - startedAt >= budgetMs) return { rounds, bids, stopped: 'time_budget' }
    const view = await args.read()
    if (!view || (lotKey !== null && view.key !== lotKey)) return { rounds, bids, stopped: 'lot_closed' }
    lotKey = view.key
    if (view.timerEndAt !== null && view.timerEndAt - args.now() <= margin) return { rounds, bids, stopped: 'clock' }
    const placed = await args.round(view)
    rounds += 1
    bids += placed
    if (placed === 0) return { rounds, bids, stopped: 'settled' }
  }
}
