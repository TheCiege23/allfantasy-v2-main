import { prisma } from '@/lib/prisma'
import { readSurvivorFullSeasonPlan } from './survivorFullSeasonPlan'
import { planWeekForInstant } from './survivorPlanCalendar'

/**
 * The week a planned Survivor league's lineups are locked against.
 *
 * 🛑 THE SEASON'S WEEK WAITS FOR THE COUNCIL (survivorSeasonWeek.ts), AND LINEUPS CANNOT. An NBA week ends on Monday
 * night, its scores are final around midday Tuesday, and by default the vote closes at 8 PM that evening, after the
 * new week's first games have tipped off. Locked against last week's finished games until then, no manager could change
 * a starter who played on Tuesday.
 *
 * So lineups open for the next week as soon as this week's scores are final. Those scores are never read again
 * (`syncWeeklyScores` skips a week with `weekScoringFinalAt`), so nothing saved now can change them.
 *
 * ⚠ ONLY WHEN THE NEXT WEEK IS THE ONE BEING PLAYED. A league that is behind has a next week that is already over and
 * not yet scored: opening it would let a manager start the players who did well. A paused season stays shut too.
 *
 * Any doubt, including a failed read, answers the season's own week.
 */
export async function survivorLineupWeek(input: {
  leagueId: string
  settings: unknown
  seasonWeek: number
  now: Date
}): Promise<number> {
  const { seasonWeek } = input
  try {
    const plan = readSurvivorFullSeasonPlan(input.settings)
    const next = seasonWeek + 1
    if (!plan || next > plan.endWeek || planWeekForInstant(plan.sport, plan.season, input.now) !== next) return seasonWeek
    const game = await prisma.survivorGameState.findUnique({
      where: { leagueId: input.leagueId },
      select: { currentWeek: true, weekScoringFinalAt: true, pausedSnapshot: true },
    })
    const scored = game != null && game.currentWeek === seasonWeek && game.weekScoringFinalAt != null && game.pausedSnapshot == null
    return scored ? next : seasonWeek
  } catch (error) {
    console.warn('[survivor] lineup week fell back to the season week', error instanceof Error ? error.message : String(error))
    return seasonWeek
  }
}
