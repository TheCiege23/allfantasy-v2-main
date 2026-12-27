/**
 * WHO PICKS AT AN OVERALL PICK — the one rule (owner, 2026-11-29, step 4b part 1).
 *
 * This was re-implemented in ~20 places (board grid, keeper locks, canonical runtime, the draft room's board, Chimmy's
 * planning, the draft helper…). Several agreed, some ignored third-round reversal, and some reversed every round
 * after the 2nd. Every place that needs the order now asks this module, so a draft cannot show one order and pick in
 * another. Pure and dependency-free: the server, the draft room and tests all import it.
 *
 * The order:
 * - linear (or auction, or anything not snake): every round 1 → N.
 * - snake: odd rounds 1 → N, even rounds N → 1.
 * - snake with REVERSAL AT ROUND R (3RR is R = 3): round R runs the SAME way as round R-1 — the one skipped flip —
 *   and the snake carries on alternating from there. With R = 3: 1 →, 2 ←, 3 ←, 4 →, 5 ←, …
 */

export type PickOrderSpec = {
  /** True for a snake draft; anything else is linear. */
  snake: boolean
  /** Reversal round (3 = 3RR). Null, undefined or < 2 = no reversal. Only meaningful for a snake. */
  reversalRound?: number | null
}

/** The reversal round a stored config means: an explicit round wins, else the 3RR flag means 3. */
export function reversalRoundFrom(input: { reversalRound?: number | null; thirdRoundReversal?: boolean | null }): number | null {
  const r = Number(input.reversalRound)
  if (Number.isInteger(r) && r >= 2) return r
  return input.thirdRoundReversal ? 3 : null
}

/** Whether `round` (1-based) runs from the last slot to the first. */
export function isRoundReversed(round: number, spec: PickOrderSpec): boolean {
  if (!spec.snake || !Number.isFinite(round) || round < 1) return false
  const r = Number(spec.reversalRound)
  const reversal = Number.isInteger(r) && r >= 2 ? r : null
  if (reversal == null || round < reversal) return round % 2 === 0
  // Round R repeats round R-1's direction; alternate from there.
  const directionAtR = (reversal - 1) % 2 === 0
  return (round - reversal) % 2 === 0 ? directionAtR : !directionAtR
}

/** 1-based slot that picks at a 1-based overall pick. */
export function slotForOverall(overall: number, teamCount: number, spec: PickOrderSpec): number {
  const teams = Math.max(1, Math.floor(teamCount))
  const round = Math.ceil(overall / teams)
  const inRound = ((overall - 1) % teams) + 1
  return isRoundReversed(round, spec) ? teams - inRound + 1 : inRound
}

/** 1-based slot for the `pickInRound`-th pick (1-based) of `round`. */
export function slotForRoundPick(round: number, pickInRound: number, teamCount: number, spec: PickOrderSpec): number {
  const teams = Math.max(1, Math.floor(teamCount))
  return isRoundReversed(round, spec) ? teams - pickInRound + 1 : pickInRound
}

/** What a draft (its session, or a snapshot of it) says about its own order. */
export type DraftOrderRules = {
  teamCount: number
  draftType?: string | null
  thirdRoundReversal?: boolean | null
  reversalRound?: number | null
}

/**
 * A pick the way people say it: round, then its place in THAT round — "4.04" is the fourth pick of round 4.
 *
 * Offers store a pick as round + draft SLOT (the team's column on the board). The two are the same number only in a
 * round that runs 1 → N; in every reversed round they differ, so naming an offer's pick by its slot called the pick
 * the board and the clock call 4.04 "4.07". Everything that names a pick from a round and a slot asks this.
 */
export function pickName(pick: { round: number; slot: number }, draft: DraftOrderRules): string {
  const teams = Math.max(1, Math.floor(draft.teamCount))
  const spec = { snake: (draft.draftType ?? 'snake') === 'snake', reversalRound: reversalRoundFrom(draft) }
  // The reflection is its own inverse, so the slot goes in where the place in the round usually does.
  const place = slotForRoundPick(pick.round, pick.slot, teams, spec)
  return `${pick.round}.${String(place >= 1 ? place : pick.slot).padStart(2, '0')}`
}

/** How many picks from `currentOverall` (inclusive) until `slot` is on the clock; 0 = it is now. */
export function picksUntilSlot(currentOverall: number, slot: number, teamCount: number, spec: PickOrderSpec): number {
  const teams = Math.max(1, Math.floor(teamCount))
  for (let k = 0; k <= 2 * teams; k += 1) {
    if (slotForOverall(currentOverall + k, teams, spec) === slot) return k
  }
  return teams
}
