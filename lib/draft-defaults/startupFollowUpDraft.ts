/**
 * The draft that follows another one, opened inside the transaction that completes the first.
 *
 *   Devy / C2C startup   the pro draft opens the college draft (./startupCollegeDraft.ts)
 *   split dynasty        the veteran draft opens the rookie draft (./startupRookieDraft.ts)
 *   Devy / C2C, yearly   the rookie draft opens the year's devy or college draft (./yearlyCollegeDraft.ts)
 *
 * Every completer calls this. An auction completes its own session with its final sale (auction/AuctionEngine.ts), and
 * until 2026-12-25 it did not: the league's second draft never opened and its season started without those players.
 */
import type { DraftSession, Prisma } from '@prisma/client'
import { openStartupCollegeDraftInTransaction } from './startupCollegeDraft'
import { openStartupRookieDraftInTransaction } from './startupRookieDraft'
import { openYearlyCollegeDraftInTransaction } from './yearlyCollegeDraft'

/** True when a second draft opened: the caller puts the finished board on the rosters and leaves the season to it. */
export async function openStartupFollowUpDraftInTransaction(tx: Prisma.TransactionClient, leagueId: string, completed: DraftSession): Promise<boolean> {
  const opened = await openStartupCollegeDraftInTransaction(tx as never, leagueId, completed as never)
    ?? await openStartupRookieDraftInTransaction(tx as never, leagueId, completed as never)
    ?? await openYearlyCollegeDraftInTransaction(tx, leagueId, completed)
  if (!opened) return false
  // The second board owns season activation. Keep the first board out of recovery.
  await tx.draftFinalization.deleteMany({ where: { sessionId: completed.id } })
  return true
}
