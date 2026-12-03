/**
 * Safe lineup — "play it safe" for a Guilly league (2026-12-03). In a chopped league one team goes each week: the
 * lowest score. Avoiding last place matters more than the most points, so the lineup worth starting is the one with
 * the highest FLOOR, not the highest projection. A boom-or-bust player who might put up 30 or 3 is the wrong start
 * for a team sitting one bad week from the chop.
 *
 * DETERMINISTIC, NO LLM. `lib/guillotine/ai/lineupFloorOptimizer.ts` was a stub ("pending projection wiring") and is
 * left alone; this is the real thing, and it is plain arithmetic a manager can check.
 *
 * THE FLOOR SCORE, per player: projection × position floor ratio × availability.
 *  - projection: the number the lineup screen already shows (`projectedPoints`); missing = 0.
 *  - position floor ratio: the projection engine's own table (lib/redraft/projectionEngine.ts `positionFloorRatio`:
 *    QB 0.76, RB 0.62, WR 0.58, TE 0.52, K/DST 0.50; every other position 0.58). It is how far below his
 *    projection a player's bad week usually lands — a QB's bad week is closer to his projection than a TE's.
 *  - availability: the engine's injury multiplier (`injuryWeeklyMultiplier`: questionable 0.78, doubtful 0.35, out 0).
 *    The projection may already carry an injury discount; this is applied on top ON PURPOSE. A questionable player is
 *    the textbook floor risk: if he sits, his score is zero.
 *  So the volatility penalty is projection − floor = projection × (1 − ratio × availability).
 *
 * ⚠ THIS IS A PROXY, AND IT SAYS SO. No player-level variance reaches the lineup screen today (the wire carries one
 * projection per player, no floor or spread), so the volatility is by position and health, not by the player's own
 * game log. In a sport whose positions the table does not list (NBA, NHL, MLB, soccer) every position shares 0.58,
 * so the Safe lineup there differs from Optimize only by injury risk and by the day's games. A per-player spread from
 * the stored stat tables would make it sharper; that needs the roster read to carry it, which is a server change.
 *
 * THE RULES ARE THE OPTIMIZER'S, because it IS the optimizer: `optimalLineupListsRespectingLocks` (the same function
 * behind "Optimize lineup", lib/league/native/nativeScreenModels.ts) run on floor scores instead of projections. So:
 *  - a player whose game has started never moves (locked starters keep their slot, locked bench players stay put);
 *  - slot eligibility is each slot's `allowedPositions` from the server's expanded template — the same eligibility
 *    every lineup move on that screen uses — and the save route validates the result again on the server;
 *  - in a daily-lineup league the screen only edits today and saves today-and-later (lib/redraft/dailyLineups.ts),
 *    and a player with no game today (`offDay`) has a floor of 0, so he is never started over one who plays.
 * IR, taxi and devy players are never considered — that is a roster decision, not a lineup one.
 *
 * Ties on floor go to the higher projection (a tiny weight), so the plan never reshuffles two equal floors at random.
 * And a starter the plan keeps stays in HIS slot where he is eligible for it (`keepSlots`): the optimiser seats
 * players in whatever slot order solves it, so two RBs could trade the RB and FLEX slots — a "swap" that changes
 * nothing and would only confuse the preview.
 *
 * Pure.
 */
import type { ExpandedStarterSlot } from '@/lib/league/lineup-expand-template'
import type { RosterLineupLists } from '@/lib/league/lineup-swap'
import { optimalLineupListsRespectingLocks } from '@/lib/league/native/nativeScreenModels'
import { normalizePositionForStarterEligibility } from '@/lib/roster/LineupTemplateValidation'
import { injuryWeeklyMultiplier, positionFloorRatio } from '@/lib/redraft/projectionEngine'

export type SafeLineupPlayer = { position?: string | null; projectedPoints?: number | null; injuryStatus?: string | null }

/** How much a point of projection breaks a tie between equal floors: far below any real floor difference. */
const PROJECTION_TIEBREAK = 1e-6

/** A player's floor score. Pure. */
export function floorScore(p: SafeLineupPlayer | undefined, opts: { offDay?: boolean } = {}): number {
  if (!p || opts.offDay) return 0
  const proj = typeof p.projectedPoints === 'number' && Number.isFinite(p.projectedPoints) ? Math.max(0, p.projectedPoints) : 0
  return proj * positionFloorRatio(p.position) * injuryWeeklyMultiplier(p.injuryStatus)
}

export type SafeSwap = {
  slotIndex: number
  slotLabel: string
  /** The player leaving the slot ('' = it was empty). */
  outId: string
  /** The player taking it ('' = it is left empty, which the optimiser never proposes for a fillable slot). */
  inId: string
  outFloor: number
  inFloor: number
}

export type SafeLineupPlan = {
  next: RosterLineupLists
  swaps: SafeSwap[]
  /** The starters' floor totals, now and after, rounded to one decimal. */
  floorBefore: number
  floorAfter: number
  /** The starters' projected totals, now and after — what playing it safe costs in projection. */
  projectedBefore: number
  projectedAfter: number
}

const round1 = (n: number) => Math.round(n * 10) / 10

/**
 * Put every starter the plan keeps back in the slot he started in, when he is eligible there and the player now in
 * that slot is eligible for his. Same players, same total; only the seating changes. Pure.
 */
export function keepSlots(
  slots: ExpandedStarterSlot[],
  before: readonly string[],
  after: readonly string[],
  positionOf: (id: string) => string | null | undefined,
): string[] {
  const out = [...after]
  const fits = (id: string, i: number) => {
    if (!id) return true
    const pos = normalizePositionForStarterEligibility(String(positionOf(id) ?? ''))
    return (slots[i]?.allowedPositions ?? []).some((p) => normalizePositionForStarterEligibility(String(p)) === pos)
  }
  for (let pass = 0; pass < slots.length; pass++) {
    let moved = false
    for (let i = 0; i < slots.length; i++) {
      const home = before[i] ?? ''
      if (!home || out[i] === home) continue
      const j = out.indexOf(home)
      if (j < 0 || before[j] === out[j]) continue
      if (fits(home, i) && fits(out[i] ?? '', j)) {
        ;[out[i], out[j]] = [out[j]!, out[i] ?? '']
        moved = true
      }
    }
    if (!moved) break
  }
  return out
}

/**
 * The safest legal lineup, or null when nothing would change (already the safest) or no slot can be filled.
 * `offDay`: players with no game in the day being edited (a daily-lineup league); absent in a weekly one.
 */
export function planSafeLineup(args: {
  slots: ExpandedStarterSlot[]
  lists: RosterLineupLists
  players: Record<string, SafeLineupPlayer | undefined>
  isLocked: (playerId: string) => boolean
  offDay?: ReadonlySet<string>
}): SafeLineupPlan | null {
  const { slots, lists, players } = args
  const floorOf = (id: string) => (id ? floorScore(players[id], { offDay: args.offDay?.has(id) }) : 0)
  const projOf = (id: string) => {
    const v = players[id]?.projectedPoints
    return id && typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : 0
  }
  // The optimiser maximises `projectedPoints`: hand it the floor (plus the tie-break) under that name.
  const scored: Record<string, { position?: string | null; projectedPoints: number }> = {}
  for (const id of [...lists.starters, ...lists.bench]) {
    if (id) scored[id] = { position: players[id]?.position, projectedPoints: floorOf(id) + projOf(id) * PROJECTION_TIEBREAK }
  }
  const solved = optimalLineupListsRespectingLocks(slots, lists, scored, args.isLocked)
  if (!solved) return null
  const next = { ...solved, starters: keepSlots(slots, lists.starters, solved.starters, (id) => players[id]?.position) }
  const swaps: SafeSwap[] = []
  slots.forEach((slot, i) => {
    const outId = lists.starters[i] ?? ''
    const inId = next.starters[i] ?? ''
    if (outId !== inId) swaps.push({ slotIndex: i, slotLabel: slot.label, outId, inId, outFloor: round1(floorOf(outId)), inFloor: round1(floorOf(inId)) })
  })
  if (swaps.length === 0) return null
  const sum = (ids: string[], f: (id: string) => number) => round1(ids.reduce((t, id) => t + f(id), 0))
  return {
    next,
    swaps,
    floorBefore: sum(lists.starters, floorOf),
    floorAfter: sum(next.starters, floorOf),
    projectedBefore: sum(lists.starters, projOf),
    projectedAfter: sum(next.starters, projOf),
  }
}
