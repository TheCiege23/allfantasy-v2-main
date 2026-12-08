import type { Prisma, PrismaClient } from '@prisma/client'
import { buildWeekKickoffMap } from '@/lib/redraft/lineupLock'
import { seasonSportToLeagueSport } from '@/lib/season-week/standardSeasonScope'

type PeriodDb = Prisma.TransactionClient

export async function pirateLockAt(sportValue: string, season: number, week: number, db: PeriodDb): Promise<Date | null> {
  const sport = seasonSportToLeagueSport(sportValue)
  // The standard weekly runtime resolves date-windowed and college schedules; their provider
  // week numbers are not necessarily the league's scoring periods.
  if (sport !== 'NFL') {
    const { firstKickoff } = await buildWeekKickoffMap(db as PrismaClient, { sport, season, week })
    return firstKickoff
  }

  const [game, fantasy] = await Promise.all([
    db.gameSchedule.findFirst({
      where: { sportType: sport, season, weekOrRound: week, startTime: { not: null } },
      orderBy: { startTime: 'asc' },
      select: { startTime: true },
    }),
    db.fantasyScheduleGame.findFirst({
      where: { sport, season: String(season), week, kickoffTime: { not: null } },
      orderBy: { kickoffTime: 'asc' },
      select: { kickoffTime: true },
    }),
  ])
  const dates = [game?.startTime, fantasy?.kickoffTime].filter((date): date is Date => date instanceof Date)
  return dates.length ? new Date(Math.min(...dates.map((date) => date.getTime()))) : null
}

export async function pirateScoringPeriod(
  league: { sport: string },
  season: { id: string; currentWeek: number; totalWeeks: number; season: number },
  db: PeriodDb,
) {
  const currentWeek = Math.max(1, season.currentWeek)
  const matchups = await db.redraftMatchup.findMany({
    where: { seasonId: season.id, week: currentWeek, isMedianMatchup: false },
    select: { status: true },
  })
  const finished = matchups.length > 0 && matchups.every((matchup) => matchup.status === 'final')
  const week = finished && currentWeek < season.totalWeeks ? currentWeek + 1 : currentWeek
  return { week, lockAt: await pirateLockAt(league.sport, season.season, week, db) }
}
