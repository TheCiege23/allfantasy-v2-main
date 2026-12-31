import 'server-only'

import { prisma } from '@/lib/prisma'
import { isoDay, readRiScheduleWindow } from '@/lib/sports-data/riScheduleCache'
import { DAILY_LOOKAHEAD_DAYS, type DailyGameRow } from './dailyNextGames'
import { readDailySlateRows } from './dailySlateRows'
import {
  NO_CLUB_REASON,
  NO_DATED_GAME_REASON,
  selectFinderNextGames,
  type FinderNextGames,
} from './finderNextGames'
import type { SectionState } from './leagueHome'
import { createSwrCache } from './staleWhileRevalidate'

/**
 * The rows behind Player Finder's next games (finderNextGames.ts), read once a minute per sport for everyone:
 * two people opening two basketball players ask about the same slate.
 */
const SLATE_TTL_MS = 60_000
const slates = createSwrCache<DailyGameRow[]>({ ttlMs: SLATE_TTL_MS, cap: 8 })

/** Tests: drop the slates. */
export function clearFinderNextGamesCache(): void {
  slates.clear()
}

const DAY_MS = 86_400_000

/**
 * College basketball reads the season schedule we keep from Rolling Insights, not `SportsGame`: it spells
 * every school exactly as the player pool does ("University of Nebraska-Lincoln"), so a game is matched to a
 * player by equal names. `SportsGame` says "Nebraska", which would need guessing between schools.
 */
async function collegeBasketballRows(now: Date): Promise<DailyGameRow[]> {
  // The season is named for the year it starts in, and runs November to April.
  const season = now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1
  const games = await readRiScheduleWindow(prisma, {
    sport: 'NCAAB',
    season,
    window: {
      start: new Date(`${isoDay(new Date(now.getTime() - DAY_MS))}T00:00:00.000Z`),
      end: new Date(now.getTime() + DAILY_LOOKAHEAD_DAYS * DAY_MS),
    },
  })
  return (games ?? []).flatMap((g) => {
    if (g.replacedBy || !g.homeTeam || !g.awayTeam || !g.startTime) return []
    return [{
      homeTeam: g.homeTeam,
      awayTeam: g.awayTeam,
      startTime: new Date(g.startTime),
      status: g.status,
      source: 'rolling_insights',
      fetchedAt: now,
      season,
    }]
  })
}

/** His club's game now and its next ones, for a sport `isDatedGamesSport` accepts. */
export async function loadFinderNextGames(
  sport: string,
  team: string | null,
  now: Date = new Date(),
): Promise<SectionState<FinderNextGames>> {
  const key = sport.trim().toUpperCase()
  if (!team?.trim()) return { available: false, reason: NO_CLUB_REASON }
  const rows = await slates
    .get(key, () => (key === 'NCAAB' ? collegeBasketballRows(now) : readDailySlateRows(key, now)))
    .catch(() => [] as DailyGameRow[])
  const next = selectFinderNextGames(rows, { sport: key, team, now })
  if (!next || (!next.live && next.games.length === 0)) return { available: false, reason: NO_DATED_GAME_REASON }
  return { available: true, data: next }
}
