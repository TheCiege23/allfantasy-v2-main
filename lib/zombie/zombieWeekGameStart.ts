import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { easternCalendarDay } from '@/lib/sports-data/easternGameDay'
import { ensureDailySportSeasonStart } from '@/lib/season-week/deriveDailySportSeasonStart'
import { resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'
import { readScoringScheduleWindow } from '@/lib/sports-data/riScheduleCache'
import { ncaafWeekOneStart } from '@/lib/season-week/ncaafWeekOneStart'
import { toScheduleSportKey } from '@/lib/season-week/sportWeekSignal'

type ScheduleDb = Pick<Prisma.TransactionClient, 'sportsGame'> & Partial<Pick<Prisma.TransactionClient, 'sportsDataCache'>>
const DAY_MS = 86_400_000

function earliest(starts: Date[]): Date | null {
  return starts.length ? new Date(Math.min(...starts.map(start => start.getTime()))) : null
}

/**
 * One lock clock for Chimmy powers, read from a complete stored provider schedule.
 * NFL and college football use week-labeled regular-season feeds. Daily sports use
 * the stored scoring calendar and NBA/NHL/MLB can fall back to TheSportsDB.
 */
export async function trustedZombieWeekStart(
  sport: string,
  season: number,
  week: number,
  db: ScheduleDb = prisma,
): Promise<Date | null> {
  const key = toScheduleSportKey(sport)
  if (!Number.isInteger(week) || week < 1 || !['NFL', 'NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER'].includes(key)) return null

  if (key === 'NFL' || key === 'NCAAF') {
    const opener = key === 'NCAAF' ? ncaafWeekOneStart(season) : null
    const rows = await db.sportsGame?.findMany({
      where: { sport: key, source: key === 'NFL' ? 'api_sports' : 'cfbd', season, seasonType: 'regular', week },
      select: { startTime: true },
    })
    if (rows?.length) {
      if (rows.some(row => !row.startTime)) return null
      return earliest(rows.flatMap(row => row.startTime && (!opener || row.startTime >= opener) ? [row.startTime] : []))
    }
  } else {
    await ensureDailySportSeasonStart(key, season, { db: prisma }).catch(() => null)
    const window = resolveDailySportWeekWindow(key, season, week)
    if (!window) return null
    if (db.sportsDataCache) {
      const schedule = await readScoringScheduleWindow({ sportsDataCache: db.sportsDataCache }, { sport: key, season, window })
      if (schedule) {
        const games = schedule.games.filter(game => !game.replacedBy && (key === 'SOCCER' || game.seasonType === 'regular'))
        if (games.some(game => !game.startTime || !Number.isFinite(Date.parse(game.startTime)))) return null
        const first = earliest(games.map(game => new Date(game.startTime!)))
        if (first || key === 'NCAAB' || key === 'SOCCER') return first
      }
    }
    if (key === 'NCAAB' || key === 'SOCCER') return null
    const missingTimes = await db.sportsGame?.count({
      where: { sport: key, source: 'thesportsdb', season, startTime: null },
    })
    if (missingTimes) return null
    const rows = await db.sportsGame?.findMany({
      where: {
        sport: key,
        source: 'thesportsdb',
        season,
        startTime: {
          gte: new Date(window.start.getTime() - DAY_MS),
          lt: new Date(window.end.getTime() + DAY_MS),
        },
      },
      select: { startTime: true },
    })
    const starts = (rows ?? []).flatMap(row => {
      if (!row.startTime) return []
      const day = easternCalendarDay(row.startTime)
      return day && day >= window.start && day < window.end ? [row.startTime] : []
    })
    if (starts.length) return earliest(starts)
  }

  // A missing trusted schedule cannot establish a fair first-game deadline.
  return null
}
