import 'server-only'

import { prisma } from '@/lib/prisma'
import { LIVE_SCORE_SOURCES } from '@/lib/scores/liveSourceSelection'
import { DAILY_LOOKAHEAD_DAYS, DAILY_LOOKBACK_DAYS, type DailyGameRow } from './dailyNextGames'

const DAY_MS = 86_400_000

/** A preseason game counts for nothing in a fantasy league, so it is not one of "his next games". */
const PRESEASON_TYPES = ['pre', 'PRE', 'preseason', 'Preseason', 'PRESEASON']

/**
 * One sport's games around `now`, every feed's rows: the read behind the league player card's "next games"
 * (playerCard.ts `loadDailySchedule`) and Player Finder's (finderNextGamesLoad.ts). It lived in the first and
 * moved here unchanged when the second needed it, so both cards ask the same question of the same rows.
 *
 * One indexed read (`SportsGame [sport, startTime]`), no provider call. It throws when the database does; each
 * caller decides what a failed read says.
 */
export function readDailySlateRows(sport: string, now: Date): Promise<DailyGameRow[]> {
  return prisma.sportsGame.findMany({
    where: {
      sport,
      startTime: {
        gte: new Date(now.getTime() - DAILY_LOOKBACK_DAYS * DAY_MS),
        lt: new Date(now.getTime() + DAILY_LOOKAHEAD_DAYS * DAY_MS),
      },
      // Only ranked feeds, as every live-score and week read does (liveSourceSelection.ts).
      source: { in: [...LIVE_SCORE_SOURCES] },
      OR: [{ seasonType: null }, { seasonType: { notIn: PRESEASON_TYPES } }],
    },
    select: { homeTeam: true, awayTeam: true, startTime: true, status: true, source: true, fetchedAt: true, season: true },
    orderBy: { startTime: 'asc' },
  })
}
