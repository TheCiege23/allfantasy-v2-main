/**
 * When a completed trade's RESULT letter may be shown.
 *
 * 🛑 NO RESULT WHILE A PICK IN THE TRADE IS UNUSED (trade vision audit, 2026-12-30). A team that sent a player for two
 * future firsts read "F" the season after: the player had scored, and the picks counted as nothing because nobody had
 * been drafted with them yet. The points so far are a fact and stay on screen. The letter waits for the picks.
 *
 * ⚠ A PICK THAT WAS TRADED ON (`rerouted`) DOES NOT HOLD THE LETTER BACK. Its outcome belongs to the later trade, the
 * same rule as a player who is traded on, and it would never resolve here.
 *
 * Dependency-free, like `gradeScale.ts`, so a screen can read it without a server module.
 */
type PickHolder = { picksIn?: ReadonlyArray<{ pending?: boolean }> | null; picksOut?: ReadonlyArray<{ pending?: boolean }> | null }

/** True when any side sent or received a pick nobody has been drafted with yet. */
export function hasUnusedPick(trade: { sides: ReadonlyArray<PickHolder> }): boolean {
  return trade.sides.some((side) => [...(side.picksIn ?? []), ...(side.picksOut ?? [])].some((pick) => pick.pending === true))
}
