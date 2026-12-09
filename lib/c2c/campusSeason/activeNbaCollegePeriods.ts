import type { PrismaClient } from '@prisma/client'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { dailySportWeekForInstant } from '@/lib/season-week/dailySportSeasonStarts'
import { basketballCollegeOpeningWeek } from './basketballCollegeCalendar'

export type NbaCollegePeriodsDb = Parameters<typeof basketballCollegeOpeningWeek>[0] & Pick<PrismaClient, 'c2CCampusSeason'>

/** College keeps its own scoring and snapshot deadlines when the Pro calendar moves or finishes. */
export async function activeNbaCollegePeriods(db: NbaCollegePeriodsDb, now: Date) {
  const seasons = await db.c2CCampusSeason.findMany({
    where: { status: { not: 'complete' }, league: { sport: 'NBA' } },
    select: {
      leagueId: true, season: true, redraftSeasonId: true, regularSeasonWeeks: true, playoffTeams: true,
      league: { select: { platform: true } },
      matchups: { where: { status: { not: 'final' } }, select: { week: true }, distinct: ['week'] },
    },
  })
  const nativeSeasons = seasons.filter((season) => isNativePlatform(season.league.platform))
  const openings = new Map(await Promise.all([...new Set(nativeSeasons.map(({ season }) => season))].map(async (season) =>
    [season, await basketballCollegeOpeningWeek(db, season, now)] as const,
  )))
  return nativeSeasons.flatMap((row) => {
    const opening = openings.get(row.season)
    const current = dailySportWeekForInstant('NBA', row.season, now)
    if (opening == null || current == null || current < opening) return []
    const end = opening - 1 + row.regularSeasonWeeks + Math.ceil(Math.log2(Math.max(1, row.playoffTeams)))
    const snapshotWeek = current <= end ? current : null
    const scoringWeeks = [...new Set([
      ...row.matchups.map(({ week }) => opening - 1 + week),
      ...(snapshotWeek ? [snapshotWeek] : []),
    ])].filter((week) => week <= current)
    return [{ leagueId: row.leagueId, season: row.season, redraftSeasonId: row.redraftSeasonId, snapshotWeek, scoringWeeks }]
  })
}
