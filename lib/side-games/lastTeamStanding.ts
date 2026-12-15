/**
 * LAST TEAM STANDING — one rule, read by every screen that shows the game.
 *
 * Everyone starts in. Each scored week, oldest first, the lowest scorer among the teams still in goes
 * out, until one is left.
 *
 * ⚠ NOBODY GOES OUT ON A COIN FLIP OR A GAP IN THE DATA. A tie for the lowest score sends nobody out
 * that week, and so does a week in which a team still in has no score (a bye, or a week the sync has
 * not filled in): being unscored is not the same as scoring zero. Both are reported in `skipped`.
 *
 * Callers: the Standings side games (lib/core-app/standingsModel.ts `sideGamesThrough`) and the native
 * league's side contests (lib/side-contests/sideContests.ts `lastStandingFromMatchups`). Two copies of
 * this rule would drift, and two screens would then name different teams as out.
 *
 * Pure.
 */
export type LastTeamStanding = {
  /** Who went out, oldest first. */
  out: Array<{ week: number; rosterId: string; points: number }>
  /** Still in, in the order the ids were given. One id means a winner. */
  alive: string[]
  /** Weeks nobody went out: a tie for the lowest score, or a team still in had no score that week. */
  skipped: Array<{ week: number; reason: 'tie' | 'unscored' }>
}

export type ScoredWeek = { week: number; points: ReadonlyMap<string, number> }

/**
 * `weeks` oldest first; a week with no points at all is not a scored week and is passed over. `ids` is
 * the field: a score for a roster outside it is ignored.
 */
export function lastTeamStanding(weeks: readonly ScoredWeek[], ids: readonly string[]): LastTeamStanding {
  const alive = new Set(ids)
  const out: LastTeamStanding['out'] = []
  const skipped: LastTeamStanding['skipped'] = []
  for (const w of weeks) {
    if (w.points.size === 0) continue
    if (alive.size <= 1) continue
    const still = ids.filter((id) => alive.has(id))
    if (still.some((id) => !w.points.has(id))) {
      skipped.push({ week: w.week, reason: 'unscored' })
      continue
    }
    const low = Math.min(...still.map((id) => w.points.get(id)!))
    const lowest = still.filter((id) => w.points.get(id) === low)
    if (lowest.length > 1) {
      skipped.push({ week: w.week, reason: 'tie' })
      continue
    }
    alive.delete(lowest[0]!)
    out.push({ week: w.week, rosterId: lowest[0]!, points: low })
  }
  return { out, alive: ids.filter((id) => alive.has(id)), skipped }
}
