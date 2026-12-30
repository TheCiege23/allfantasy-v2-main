import { DEFAULT_FANTASY_FINAL_WEEK } from '@/lib/af-projections/restOfSeason'
import { planWeekForInstant } from '@/lib/survivor/survivorPlanCalendar'

/**
 * Is this the week most fantasy football titles are decided (NFL week 17, Tuesday to Tuesday)?
 *
 * By the calendar, not by the brackets: hosts post the last semifinal winners a day or more after the games, so on
 * the Tuesday of championship week almost no stored final had both its teams (21 of 1,053, 2026-12-29).
 * False for a season whose week 1 is not recorded, which only leaves the plain "Playoffs" heading.
 */
export function inNflChampionshipWeek(now: Date): boolean {
  const year = now.getUTCFullYear()
  return planWeekForInstant('NFL', now.getUTCMonth() <= 1 ? year - 1 : year, now) === DEFAULT_FANTASY_FINAL_WEEK
}
