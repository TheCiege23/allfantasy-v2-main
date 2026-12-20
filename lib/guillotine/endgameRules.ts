export type GuillotineEndgameFormat = 'last_team_standing' | 'final_four' | 'final_three' | 'final_two'
const thresholds = { last_team_standing: 1, final_two: 2, final_three: 3, final_four: 4 } as const
export function resolveGuillotineEndgame(league: { settings?: unknown; guillotineEndgame?: string | null }) {
  const settings = league.settings as Record<string, unknown> | null
  const nested = (settings?.eliminationSettings ?? settings?.elimination_settings) as Record<string, unknown> | undefined
  const setup = (settings?.conceptSetup ?? settings?.concept_setup) as Record<string, unknown> | undefined
  const guillotine = (setup?.guillotine ?? setup) as Record<string, unknown> | undefined
  const raw = settings?.guillotineEndgame ?? guillotine?.endgame ?? nested?.endgame ?? settings?.endgame ?? league.guillotineEndgame
  const format: GuillotineEndgameFormat = typeof raw === 'string' && Object.hasOwn(thresholds, raw) ? raw as GuillotineEndgameFormat : 'last_team_standing'
  return { format, threshold: thresholds[format], cumulativePeriods: format === 'last_team_standing' ? 0 : 3 }
}

/**
 * The champion of a cumulative final, once every final period is scored.
 *
 * ⚠ A TIED FINAL USED TO WAIT FOR A COMMISSIONER WHO HAD NO WAY TO ANSWER: nothing in the app could
 * settle it, so the season sat in its final stage forever. Given `seasonTotals` (each finalist's
 * points for the whole season), a tie goes to the higher season total — the same measure the chop
 * tiebreak uses, a real result rather than an invented one.
 *
 * 🛑 A TIE ON THE SEASON TOTAL TOO STILL RETURNED NOBODY, FOR GOOD. The season then sat in its final stage with no
 * champion and no way to settle it. Two more real measures follow, in order: the best single period of the final,
 * then the final's last period. Level on every one of those (the same score in every period of the final and the
 * same season total) the lower roster id wins, so the answer is the same on every run. A finalist whose season
 * total cannot be read still returns nobody: that is missing data, not a tie.
 */
export function resolveCumulativeFinalWinner(
  rosterIds: string[], start: number, completedPeriod: number, periods: number,
  scores: Array<{ rosterId: string; weekOrPeriod: number; periodPoints: number }>,
  seasonTotals?: ReadonlyMap<string, number>,
  /**
   * Weeks per period (./eliminationPeriods.ts). Periods are keyed by their last week, so a two-week
   * league's final periods are `start`, `start + 2`, `start + 4`. Default 1: unchanged.
   */
  periodWeeks = 1,
): string | null {
  const stride = Math.max(1, periodWeeks)
  if (!rosterIds.length || completedPeriod < start + (periods - 1) * stride) return null
  const totals = rosterIds.map(rosterId => {
    const rows = scores.filter(row => row.rosterId === rosterId && row.weekOrPeriod >= start && row.weekOrPeriod < start + periods * stride)
    if (new Set(rows.map(row => row.weekOrPeriod)).size !== periods || rows.some(row => !Number.isFinite(row.periodPoints))) return null
    return { rosterId, points: rows.reduce((sum, row) => sum + row.periodPoints, 0) }
  })
  if (totals.some(row => row === null)) return null
  const ordered = totals.filter(row => row !== null).sort((a, b) => b.points - a.points)
  if (ordered.length === 1 || ordered[0]!.points > ordered[1]!.points) return ordered[0]!.rosterId
  if (!seasonTotals) return null
  const tied = ordered.filter(row => row.points === ordered[0]!.points)
    .map(row => ({ rosterId: row.rosterId, season: seasonTotals.get(row.rosterId) }))
  if (tied.some(row => typeof row.season !== 'number' || !Number.isFinite(row.season))) return null
  tied.sort((a, b) => b.season! - a.season!)
  if (tied[0]!.season! > tied[1]!.season!) return tied[0]!.rosterId
  const lastPeriod = start + (periods - 1) * stride
  const level = tied.filter(row => row.season === tied[0]!.season).map(row => {
    const rows = scores.filter(score => score.rosterId === row.rosterId && score.weekOrPeriod >= start && score.weekOrPeriod < start + periods * stride)
    return {
      rosterId: row.rosterId,
      best: Math.max(...rows.map(score => score.periodPoints)),
      last: rows.find(score => score.weekOrPeriod === lastPeriod)?.periodPoints ?? 0,
    }
  })
  level.sort((a, b) => b.best - a.best || b.last - a.last || a.rosterId.localeCompare(b.rosterId))
  return level[0]!.rosterId
}
