import 'server-only'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { storedFantraxPeriod, storedFantraxSportWeek } from '@/lib/league-import/fantrax/fantraxSeasonCalendar'

export type LeagueWeekMetadata = {
  id: string
  platformLeagueId: string | null
  season: number | null
  status: string | null
  /** The league's sport — the schedule's "week is played" fact is NFL-only (see leagueWeekProgress). */
  sport: string | null
  /** ESPN names a season that runs over New Year by its second year; every other platform by its first. */
  platform?: string | null
  settings: { leg?: string | null }
  /** The platform sets the lineup itself, after the games (`isBestBallLeagueRow`, read without the settings blob). */
  bestBall?: boolean
  /**
   * Fantrax only: the period the league is in by its own stored dates. `settings.leg` is the week of the last sync
   * and stands still when that does. Show this one; which weeks are FINISHED is still `leg`'s to say.
   */
  calendarWeek?: number | null
  /** The sport's week that covers `calendarWeek`: what its players are priced on. */
  calendarSportWeek?: number | null
}

/** The row as read: `fantrax` holds only the settings the period dates need, and does not leave this file. */
type StoredRow = Omit<LeagueWeekMetadata, 'calendarWeek' | 'calendarSportWeek'> & { fantrax?: unknown }

function withCalendarWeek({ fantrax, ...row }: StoredRow): LeagueWeekMetadata {
  if (!fantrax || row.season == null) return row
  const league = { platform: 'fantrax', season: row.season, sport: row.sport, settings: fantrax }
  const calendarWeek = storedFantraxPeriod(league, row.season)
  if (calendarWeek == null) return row
  return { ...row, calendarWeek, calendarSportWeek: storedFantraxSportWeek(league, row.season, calendarWeek) }
}

/** Read the period marker once per league, without copying large settings blobs per team. */
export async function readLeagueWeekMetadata(ids: string[], idSpace: 'internal' | 'platform' = 'internal', onError?: () => void): Promise<LeagueWeekMetadata[]> {
  if (!ids.length) return []
  try {
    const rows = await prisma.$queryRaw<StoredRow[]>(Prisma.sql`
      SELECT id, "platformLeagueId", season, status, sport::text AS sport, platform,
        jsonb_build_object('leg', COALESCE(
          settings->>'current_week', settings->>'currentWeek', settings->>'leg',
          settings#>>'{sleeper,leg}', settings#>>'{sleeper,current_week}', settings#>>'{sleeper,currentWeek}',
          settings#>>'{sleeperLeague,leg}', settings#>>'{sleeperLeague,current_week}', settings#>>'{sleeperLeague,currentWeek}',
          settings#>>'{league,leg}', settings#>>'{league,current_week}', settings#>>'{league,currentWeek}'
        )) AS settings,
        (COALESCE("bestBallMode", false) OR COALESCE(settings->>'best_ball', '') IN ('1', 'true')) AS "bestBall",
        CASE WHEN lower(platform) = 'fantrax' THEN jsonb_build_object(
          'switching', settings#>'{switching}',
          'fantrax_settings', jsonb_build_object('scoringPeriods', settings#>'{fantrax_settings,scoringPeriods}')
        ) END AS fantrax
      FROM leagues WHERE ${idSpace === 'platform' ? Prisma.sql`"platformLeagueId"` : Prisma.sql`id`} IN (${Prisma.join(ids)})
    `)
    return Array.isArray(rows) ? rows.map(withCalendarWeek) : []
  } catch {
    onError?.()
    return []
  }
}
