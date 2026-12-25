import type { Prisma } from '@prisma/client'
import { RUNNING_SEASON_STATUSES } from '@/lib/redraft/seasonStatus'

/**
 * Brings a planned Survivor league's season up to the week its game is on.
 *
 * 🛑 NOTHING ELSE MOVES THIS WEEK. The hourly roller refuses a league saved as `survivor`
 * (`STANDARD_WEEKLY_SEASON_FORMATS`), so the season stayed on the game's first week for good. The seal
 * (`finalizeSurvivorWeek`), the score job, lineup locks and live scoring all read the season's week, so from
 * the second week on no week was sealed and lineups were locked against games already played.
 *
 * ⚠ PLANNED LEAGUES ONLY. A plan ties the game to the calendar: `advanceWeek` never enters a week that has
 * not started, so the season is never moved early. Without a plan the game's week can run ahead.
 *
 * Forward only, and only this plan's own running season: a finished season, another year's, or one already
 * further on is left alone. Returns how many seasons moved (0 or 1).
 */
export async function followSurvivorGameWeek(
  db: Pick<Prisma.TransactionClient, 'redraftSeason'>,
  input: { leagueId: string; season: number; week: number },
): Promise<number> {
  const moved = await db.redraftSeason.updateMany({
    where: {
      leagueId: input.leagueId,
      season: input.season,
      status: { in: [...RUNNING_SEASON_STATUSES] },
      currentWeek: { lt: input.week },
    },
    data: { currentWeek: input.week },
  })
  return moved.count
}
