import type { PrismaClient } from '@prisma/client'
import { fromZonedTime } from 'date-fns-tz'
import { nbaCampusScheduleCoversWindow } from '@/lib/c2c/nbaCampusScheduleCoverage'
import { dailySportWeekForInstant, resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'
import { ensureDailySportSeasonStart } from '@/lib/season-week/deriveDailySportSeasonStart'
import { readRiScheduleWindow, scheduleKeyPrefix } from '@/lib/sports-data/riScheduleCache'
import { normalizeGameStatus } from '@/lib/sports/gameStatus'

const EASTERN = 'America/New_York'
const openingTime = (date: Date) => fromZonedTime(date.toISOString().slice(0, 10) + 'T00:00:00', EASTERN).getTime()

export async function basketballCollegeOpeningWeek(db: Parameters<typeof ensureDailySportSeasonStart>[2]['db'], season: number, now: Date) {
  const [nba, ncaab] = await Promise.all([
    ensureDailySportSeasonStart('NBA', season, { db, now }),
    ensureDailySportSeasonStart('NCAAB', season, { db, now }),
  ])
  if (!nba.opener || nba.estimated || !ncaab.opener || ncaab.estimated) return null
  return dailySportWeekForInstant('NBA', season, fromZonedTime(ncaab.opener + 'T00:00:00', EASTERN)) ?? 1
}

/**
 * College week one begins in the first NBA scoring window with a verified College season opener.
 * Keeping the underlying window intact lets independent College matchups use the existing frozen
 * Campus lineups and ESPN game evidence for exactly the dates on which those players were eligible.
 */
export async function loadBasketballCollegeCalendar(db: PrismaClient, season: number, lastWeek: number, now: Date) {
  const [openingWeek, meta] = await Promise.all([
    basketballCollegeOpeningWeek(db, season, now),
    db.sportsDataCache.findUnique({ where: { cacheKey: scheduleKeyPrefix('NCAAB', season) + 'meta' } }),
  ])
  const weeks = new Map<number, { week: number; firstStart: number; lastStart: number; proWeek: number; gamesFinal: boolean }>()
  if (openingWeek == null || !meta || meta.expiresAt <= now) return weeks
  const first = resolveDailySportWeekWindow('NBA', season, openingWeek)
  const last = resolveDailySportWeekWindow('NBA', season, openingWeek + lastWeek - 1)
  if (!first || !last) return weeks
  const schedule = await readRiScheduleWindow(db as never, { sport: 'NCAAB', season, window: { start: first.start, end: last.end } })
  if (!schedule) return weeks

  const gamesByWeek = new Map<number, typeof schedule>()
  for (const game of schedule) {
    if (game.seasonType === 'pre' || game.replacedBy) continue
    const start = new Date(game.startTime ?? game.day + 'T12:00:00Z')
    const proWeek = dailySportWeekForInstant('NBA', season, start)
    if (proWeek == null) continue
    const games = gamesByWeek.get(proWeek) ?? []
    games.push(game)
    gamesByWeek.set(proWeek, games)
  }
  for (let week = 1; week <= lastWeek; week++) {
    const proWeek = openingWeek + week - 1
    const window = resolveDailySportWeekWindow('NBA', season, proWeek)
    if (!window || !nbaCampusScheduleCoversWindow(meta.data, window)) continue
    const games = gamesByWeek.get(proWeek) ?? []
    const start = openingTime(window.start)
    const end = openingTime(window.end)
    const starts = games.flatMap((game) => {
      const kickoff = Date.parse(game.startTime ?? '')
      return Number.isFinite(kickoff) ? [kickoff] : []
    })
    weeks.set(week, {
      week,
      firstStart: starts.length ? Math.min(...starts) : start,
      lastStart: Math.max(end, ...starts),
      proWeek,
      gamesFinal: games.every((game) => ['final', 'cancelled'].includes(normalizeGameStatus(game.status))),
    })
  }
  return weeks
}
