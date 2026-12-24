/**
 * The season length and playoff start of an imported Fantrax NBA, NHL or MLB league.
 *
 * 🛑 THESE SEASONS WERE BUILT FROM A COLUMN DEFAULT. Fantrax never fills `League.playoffStartWeek`, so it
 * holds the database default, 14, and the season was created with 13 weeks. Measured 2026-12-24: every
 * imported Fantrax NBA and MLB season in production said "13 weeks, playoffs in week 14" while Fantrax's
 * own calendar, already stored on the league, ran 21 to 26 periods with playoffs in period 20 or none.
 * The War Room printed the 13, rest-of-season projections stopped there, and Chimmy called every week
 * from 14 on a playoff week.
 *
 * Two parts: the pure rule, and the correction for seasons that already exist. The correction reads only
 * what the import stored and never calls Fantrax, so it works while Fantrax's API refuses us.
 *
 * ⚠ THE STORED WEEK IS NOT TOUCHED. An imported season's `currentWeek` is resolved at read time
 * (`lib/season-week/effectiveRedraftWeek.ts`, and `storedFantraxPeriod` below), so nothing here maintains it.
 */
import { prisma } from '@/lib/prisma'
import { resolveFantraxSeasonPosition, type FantraxLeagueInfo } from '@/lib/league-import/fantrax/fantraxApi'
import { dailySportWeekForInstant } from '@/lib/season-week/dailySportSeasonStarts'
import { DAILY_SPORT_SEASON_SHAPE, playoffStartWeekFor, type DailySeasonSport } from '@/lib/sportConfig/dailySportSeasonShape'

/** `League.playoffStartWeek`'s `@default` in prisma/schema.prisma. On a Fantrax import it means "nobody said". */
const PLAYOFF_START_COLUMN_DEFAULT = 14

interface FantraxSeasonCalendar {
  /** Every period, playoffs included. */
  totalWeeks: number
  /** One past `totalWeeks` when the league plays no playoffs. */
  playoffStartWeek: number
}

interface FantraxSeasonCalendarInput {
  sport: string
  /** `settings.fantrax_settings.lastPeriod` */
  lastPeriod: unknown
  /** `settings.fantrax_settings.firstPlayoffPeriod`, stored only when Fantrax says playoffs are used. */
  firstPlayoffPeriod: unknown
  /** The `League.playoffStartWeek` column. */
  leaguePlayoffStartWeek: number | null | undefined
}

function period(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

/**
 * Fantrax's stored periods, or the sport's own season when none are stored: leagues imported before
 * periods were kept, and scoring types they are not kept for.
 *
 * Null for any other sport, and for a league with no stored periods whose column holds a week somebody
 * chose. The caller keeps what it had.
 */
export function fantraxDailySeasonCalendar(input: FantraxSeasonCalendarInput): FantraxSeasonCalendar | null {
  if (!Object.prototype.hasOwnProperty.call(DAILY_SPORT_SEASON_SHAPE, input.sport)) return null
  const sport = input.sport as DailySeasonSport
  const last = period(input.lastPeriod)
  const playoffStart = period(input.firstPlayoffPeriod)

  if (last == null && playoffStart == null) {
    const column = input.leaguePlayoffStartWeek ?? PLAYOFF_START_COLUMN_DEFAULT
    if (column !== PLAYOFF_START_COLUMN_DEFAULT) return null
    return { totalWeeks: DAILY_SPORT_SEASON_SHAPE[sport].totalWeeks, playoffStartWeek: playoffStartWeekFor(sport) }
  }

  const totalWeeks = Math.max(last ?? DAILY_SPORT_SEASON_SHAPE[sport].totalWeeks, playoffStart ?? 1)
  return { totalWeeks, playoffStartWeek: playoffStart ?? totalWeeks + 1 }
}

interface StoredFantraxLeague {
  platform: string | null
  season: number | null
  settings: unknown
}

interface StoredFantraxSettings {
  scoringPeriods?: unknown
  firstPlayoffPeriod?: unknown
  playoffs?: { used?: unknown } | null
}

/** Null when the league is not Fantrax, is official on AllFantasy, or its settings belong to another season. */
function storedFantraxSettings(league: StoredFantraxLeague | null | undefined, season: number): StoredFantraxSettings | null {
  if (league?.platform?.toLowerCase() !== 'fantrax' || league.season !== season) return null
  const settings = league.settings as {
    fantrax_settings?: StoredFantraxSettings | null
    switching?: { official?: unknown } | null
  } | null
  if (settings?.switching?.official != null) return null
  return settings?.fantrax_settings ?? null
}

/**
 * The period an imported Fantrax league's playoffs start in. Null means Fantrax says it plays none.
 *
 * Undefined means Fantrax said nothing, and the caller keeps what it had. ⚠ That is often the
 * `League.playoffStartWeek` column, which Fantrax never fills: it reads 14 for every one of these leagues.
 */
export function storedFantraxPlayoffStart(
  league: StoredFantraxLeague | null | undefined,
  season: number,
): number | null | undefined {
  const stored = storedFantraxSettings(league, season)
  return period(stored?.firstPlayoffPeriod) ?? (stored?.playoffs?.used === false ? null : undefined)
}

/**
 * The scoring period an imported Fantrax league is in, from the period dates stored on the league.
 *
 * ⚠ THIS IS NOT THE SPORT'S WEEK. Sport weeks count from the sport's opening night, and a Fantrax league
 * can start later. Measured 2026-12-24, in NBA week 10: one league was in its period 9 and another in its
 * period 8. Show this week and compare it with the league's own playoff start; keep the sport's week for
 * looking up player projections, which are stored by it.
 *
 * Null when the league is not Fantrax or is official on AllFantasy, `settings` belongs to another season, or
 * no dates are stored. The caller keeps the sport's week.
 */
export function storedFantraxPeriod(
  league: StoredFantraxLeague | null | undefined,
  season: number,
  now: Date = new Date(),
): number | null {
  return resolveFantraxSeasonPosition({ scoringPeriods: datedPeriods(league, season) }, now)?.period ?? null
}

/** The stored periods that carry both dates. Undated ones would all read as "live" and answer 1 all season. */
function datedPeriods(league: StoredFantraxLeague | null | undefined, season: number) {
  const scoringPeriods = storedFantraxSettings(league, season)?.scoringPeriods
  if (!Array.isArray(scoringPeriods)) return []
  return (scoringPeriods as NonNullable<FantraxLeagueInfo['scoringPeriods']>).filter(
    (p) => Number.isFinite(Date.parse(p?.startDate ?? '')) && Number.isFinite(Date.parse(p?.endDate ?? '')),
  )
}

/**
 * The SPORT's week that covers one of the league's periods: the week to look up real games and player
 * projections by. In a league that started late, period 8 is played in NBA week 10.
 *
 * Read at the middle of the period, because the two turn over a day apart: Fantrax on Monday, the sport's
 * week on the weekday of its opener. Null under the same conditions as `storedFantraxPeriod`, for a period
 * with no dates, and for a sport whose opener is not known.
 */
export function storedFantraxSportWeek(
  league: (StoredFantraxLeague & { sport: string | null }) | null | undefined,
  season: number,
  period: number,
): number | null {
  const found = datedPeriods(league, season).find((p) => Number(p.number) === period)
  if (!found) return null
  const middle = (Date.parse(found.startDate ?? '') + Date.parse(found.endDate ?? '')) / 2
  return dailySportWeekForInstant(league?.sport, season, new Date(middle))
}

interface StoredSeasonRow {
  id: string
  sport: string
  status: string
  totalWeeks: number
  playoffStartWeek: number
  leaguePlayoffStartWeek: number | null
  lastPeriod: unknown
  firstPlayoffPeriod: unknown
}

/**
 * Bring existing imported seasons in line with the rule above: one league, or all of them.
 *
 * Idempotent: a season that already agrees is not written, and each write is conditional on the values
 * it read. Left alone, because the calendar there belongs to AllFantasy and not to Fantrax:
 *   - a league official on AllFantasy;
 *   - a season with matchups of its own. A zombie or schedule takeover writes both the matchups and the
 *     season length, and moving the length under them would contradict the schedule being played.
 * A league converted to AllFantasy no longer has the `fantrax` platform, so it is never read.
 */
export async function alignFantraxSeasonCalendars(leagueId?: string): Promise<{ checked: number; corrected: number }> {
  const sports = Object.keys(DAILY_SPORT_SEASON_SHAPE)
  // Raw so only the two stored numbers travel: `settings` carries the league's whole Fantrax payload.
  const rows = await prisma.$queryRaw<StoredSeasonRow[]>`
    SELECT s.id, s.sport, s.status, s."totalWeeks", s."playoffStartWeek",
           l."playoffStartWeek" AS "leaguePlayoffStartWeek",
           l.settings::jsonb #> '{fantrax_settings,lastPeriod}' AS "lastPeriod",
           l.settings::jsonb #> '{fantrax_settings,firstPlayoffPeriod}' AS "firstPlayoffPeriod"
    FROM redraft_seasons s JOIN leagues l ON l.id = s."leagueId"
    WHERE lower(l.platform) = 'fantrax'
      AND s.season = l.season
      AND s.sport = ANY(${sports}::text[])
      AND (${leagueId ?? null}::text IS NULL OR l.id = ${leagueId ?? null}::text)
      AND l.settings::jsonb #> '{switching,official}' IS NULL
      AND NOT EXISTS (SELECT 1 FROM redraft_matchups m WHERE m."seasonId" = s.id)
  `
  let corrected = 0
  for (const row of rows) {
    const calendar = fantraxDailySeasonCalendar(row)
    if (!calendar) continue
    if (calendar.totalWeeks === row.totalWeeks && calendar.playoffStartWeek === row.playoffStartWeek) continue
    const result = await prisma.redraftSeason.updateMany({
      where: { id: row.id, totalWeeks: row.totalWeeks, playoffStartWeek: row.playoffStartWeek },
      // A finished season is stored on its last week, as it is when it is created.
      data: { ...calendar, ...(row.status === 'complete' ? { currentWeek: calendar.totalWeeks } : {}) },
    })
    corrected += result.count
  }
  return { checked: rows.length, corrected }
}
