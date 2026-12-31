import { isEligibleForSlot } from './rosterSlots'
import { isFootball } from './slotEligibility'
import { canFillSlotForSport, canFillSlotFromList, knowsSlotForSport } from './sportSlotEligibility'

/** No 'server-only' and no prisma: the My Team screens are client components and ask this too. */

export type SeatPlayer = {
  position: string | null | undefined
  /** The seats his own platform lists for him, when the import stored them. */
  eligibleSlots?: readonly string[] | null
}

/**
 * May this player start in this seat? The one rule for the bench check, the best lineup, the swap list and the
 * out-of-position warning.
 *
 * 🛑 THOSE FOUR ASKED FOOTBALL'S TABLE, WHICH KNOWS BASKETBALL'S SEATS AND NO OTHER SPORT'S. Every hockey and baseball
 * starter was called out of position in his own seat, and no swap was ever offered. Football is unchanged here;
 * every other sport asks its own table, or the list the platform keeps for the player, which knows that this point
 * guard also plays shooting guard.
 */
export function canStartIn(slotLabel: string | null | undefined, player: SeatPlayer, sport?: string | null): boolean {
  const slot = (slotLabel ?? '').trim()
  if (!slot) return false
  if (isFootball(sport)) return isEligibleForSlot(slot, player.position, sport)
  if (player.eligibleSlots?.length) return canFillSlotFromList(sport, slot, player.eligibleSlots)
  return canFillSlotForSport(sport, slot, player.position ?? null)
}

/** Is he in a seat he may not fill? Never claimed for a seat, a sport or a player we have no rule for. */
export function isOutOfPosition(slotLabel: string | null | undefined, player: SeatPlayer, sport?: string | null): boolean {
  if (canStartIn(slotLabel, player, sport)) return false
  return isFootball(sport) || (Boolean(player.position?.trim()) && knowsSlotForSport(sport, slotLabel ?? ''))
}
