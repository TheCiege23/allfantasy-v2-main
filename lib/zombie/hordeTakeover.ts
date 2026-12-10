export function hasHordeTakenOver(statuses: readonly string[]): boolean {
  return statuses.includes('Zombie') && statuses.every(status => status === 'Zombie' || status === 'Whisperer')
}

export function isAfterHordeTakeover(takeoverWeek: number | null | undefined, week: number): boolean {
  return takeoverWeek != null && week > takeoverWeek
}

/** Serums needed for a zombie to turn back into a Survivor. */
export const SERUMS_TO_REVIVE = 2

/**
 * Revival is never immediate: a zombie holding two ready serums turns back into a Survivor only when
 * the week is resolved, and never in the same week it was infected.
 */
export function shouldReviveAtWeekEnd(
  team: { status: string; weekBecameZombie?: number | null; killedAtWeek?: number | null },
  readySerums: number,
  week: number,
  required = SERUMS_TO_REVIVE,
): boolean {
  return team.status === 'Zombie' && team.weekBecameZombie !== week && team.killedAtWeek !== week && readySerums >= required
}

/**
 * Horde victory: once every Survivor has been turned, the league keeps playing but no serum can be
 * won again — no weekly-high-score serum, no bash/maul serum and no serum loot. That holds from the
 * week the takeover happens onward. A zombie that will revive at this week's end with serums it
 * already holds keeps a Survivor alive, so awards stay open in that case.
 */
export function serumAwardsOpen(input: {
  takeoverWeek: number | null | undefined
  week: number
  statuses: readonly string[]
  pendingRevivals?: number
}): boolean {
  if (input.takeoverWeek != null && input.week >= input.takeoverWeek) return false
  return !(hasHordeTakenOver(input.statuses) && !(input.pendingRevivals ?? 0))
}
