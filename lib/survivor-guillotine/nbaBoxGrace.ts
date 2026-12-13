/** How long after tipoff a box may still be uncertified before it counts as missing (work order 2026-12-12 section 2e). */
export const SG_NBA_LIVE_GRACE_MS = 8 * 3600_000
export const SG_NBA_FINAL_GRACE_MS = 5 * 3600_000

/** A started game whose box is not certified yet, inside its grace window: wait for it rather than fail. PURE. */
export function sgNbaBoxStillExpected(game: { status: string; startTime: Date }, now: Date): boolean {
  const since = now.getTime() - game.startTime.getTime()
  if (since < 0) return true
  return game.status === 'final' ? since <= SG_NBA_FINAL_GRACE_MS : since <= SG_NBA_LIVE_GRACE_MS
}
