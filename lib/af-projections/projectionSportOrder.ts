/**
 * The order the nightly projection run (`/api/cron/compute-projections`) takes its sports in.
 *
 * The sports share one time budget, and a sport the budget runs out before waits for another night, so the
 * order decides who is missed. Production, 29 nights, 2026-12-02 to 12-31, under the old plain rotation:
 *
 *                  NFL    NBA    NHL    MLB   SOCCER   NCAAB   NCAAF
 *     median       62 s    6 s   10 s   19 s   18 s     61 s    122 s
 *     missed        0     12      9      6     16       10       1
 *
 * A six-second sport was missed two nights in five because it stood behind a two-minute one. So:
 *
 *   1. NFL goes first in its season (owner's decision, 2026-10-27, after it was missed 3 nights in 14).
 *   2. Every sport but the college two comes next. The four take about a minute together. They keep their
 *      rotation, so a very slow night does not always cost the same one. Out of season NFL joins them.
 *   3. The two college sports go last. Basketball leads the pair: the budget is only checked before a sport
 *      starts, so football behind it still gets its start, while basketball behind football often does not.
 *      Football leads every fourth night, so a run of slow nights cannot keep missing it.
 *   4. In each of those two groups the sports being played go ahead of the ones that are not.
 *
 * It stays one run because the cron registry is at its ceiling (`scripts/cron-budget-check.mjs`).
 */
import { rotateForFairness } from '@/lib/cron/runBudget'
import { isInSeason, resolveSeasonState } from '@/lib/import-os/season'

const PRIORITY_IN_SEASON_SPORT = 'NFL'

const COLLEGE_SPORTS: readonly string[] = ['NCAAB', 'NCAAF']

/** Basketball leads the college pair three nights in four, football the fourth. */
const COLLEGE_LEAD_SHARE: ReadonlyMap<string, number> = new Map([['NCAAB', 3]])

/** Whether this sport is being played now, from its preseason to its last game. */
export function projectionSportInSeason(sport: string, now: Date): boolean {
  return isInSeason(resolveSeasonState({ sport, now }).state)
}

export function projectionSportOrder(sports: readonly string[], now: Date = new Date()): string[] {
  const clock = () => now.getTime()
  const inSeason = (sport: string) => projectionSportInSeason(sport, now)
  const inSeasonFirst = (group: string[]) => [...group.filter(inSeason), ...group.filter((s) => !inSeason(s))]

  const first = sports.filter((s) => s === PRIORITY_IN_SEASON_SPORT && inSeason(s))
  const quick = sports.filter((s) => !first.includes(s) && !COLLEGE_SPORTS.includes(s))
  const college = rotateForFairness(
    COLLEGE_SPORTS.filter((s) => sports.includes(s)),
    undefined,
    clock,
    COLLEGE_LEAD_SHARE,
  )
  return [...first, ...inSeasonFirst(rotateForFairness(quick, undefined, clock)), ...inSeasonFirst(college)]
}
