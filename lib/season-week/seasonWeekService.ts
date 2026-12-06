/**
 * DB-backed entry points for week resolution.
 *
 * Reads Postgres only — `SportsGame` is the schedule table the import crons
 * already keep current (`/api/cron/import-schedules`), so this stays on the
 * DB-first side of `scripts/check-db-first-api-boundary.mjs` with no provider
 * call of its own.
 */

import type { PrismaClient } from '@prisma/client'
import { prisma as defaultPrisma } from '@/lib/prisma'
import { sharedRead } from '@/lib/af-projections/sharedReadCache'
import { normalizeSeasonType } from '@/lib/scores/gameScoreProviders'
import { readScoringScheduleWindow } from '@/lib/sports-data/riScheduleCache'
import { easternCalendarDay } from '@/lib/sports-data/easternGameDay'
import { normalizeGameStatus } from '@/lib/sports/gameStatus'
import { RI_SCHEDULE_SLATE_SPORTS } from '@/lib/redraft/weekGames'
import { ncaafWeekOneStart } from './ncaafWeekOneStart'
import { mapSportWeekToLeagueWeek } from './leagueSeasonWeek'
import {
  relabelDailySportWeeks,
  resolveSportWeekFromSchedule,
  sportHasWeekSignal,
  toScheduleSportKey,
} from './sportWeekSignal'
import { dailySportWeekForInstant, resolveDailySportSeasonStart } from './dailySportSeasonStarts'
import { ensureDailySportSeasonStart } from './deriveDailySportSeasonStart'
import { CHAMPIONSHIP_ROUND_WHERE, lastWeekOfPlayoffRound, readChampionshipLength } from '@/lib/playoff-runtime/playoffRoundWeeks'
import { readPlayoffSeriesLengths } from '@/lib/playoff-runtime/playoffSeries'
import type {
  LeagueSeasonWeekResolution,
  ScheduleRow,
  SportWeekResolution,
} from './types'

/**
 * Whether a sport's feed labels its season types, and therefore whether an
 * unlabelled row can be trusted as regular season.
 *
 * ⚠ MEASURED, AND THE TWO CASES ARE GENUINELY DIFFERENT. NFL 2026 carries 288
 * rows explicitly marked `regular` alongside 488 with a NULL `seasonType` that
 * span 2026-08-07 to 2027-02-14 — preseason, regular and postseason mixed, with
 * nothing to separate them. Filing those as regular would put preseason week 1
 * and regular week 1 in the same bucket, which is the exact collision the
 * `seasonType` column was added to prevent.
 *
 * Soccer is the opposite: 408 rows for 2026, every `seasonType` NULL, weeks
 * 1-38. There is no preseason to confuse them with — a matchweek series IS the
 * season — so a null there means regular and dropping it would leave the sport
 * unresolvable.
 */
function requiresExplicitSeasonType(scheduleSport: string): boolean {
  return scheduleSport !== 'SOCCER'
}

/** How far ahead of `now` to read. One week of lookahead names the next slate. */
const LOOKAHEAD_MS = 21 * 24 * 60 * 60 * 1000
/** How far back to read. Enough to keep the whole played season in view. */
const LOOKBACK_MS = 200 * 24 * 60 * 60 * 1000
/**
 * How long one process reuses a sport's schedule window (2026-12-01).
 *
 * This read ran ~1.35M times returning ~1,280 rows each — the largest single source of
 * Neon egress, which billed $443 in November. Every league and every request asked the
 * same question about the same sport. The answer moves when a game starts or a week
 * rolls, so two minutes is well inside the precision callers already accept; the
 * window edges (200 days back, 21 ahead) shifting by two minutes changes nothing.
 */
const SCHEDULE_ROWS_TTL_MS = 2 * 60 * 1000

export type SeasonWeekDeps = {
  prisma?: PrismaClient
  now?: Date
}

/**
 * What week the SPORT is on, from the committed schedule.
 *
 * Returns `{ ok: false }` rather than a number whenever the feed cannot support
 * an answer — an unsupported sport, an empty schedule, or week values that are
 * not weeks. Callers must handle that; there is no fallback week on purpose.
 */
export async function resolveSportWeek(
  sport: string,
  seasonYear: number,
  deps: SeasonWeekDeps = {},
): Promise<SportWeekResolution> {
  const db = deps.prisma ?? defaultPrisma
  const now = deps.now ?? new Date()
  const scheduleSport = toScheduleSportKey(sport)

  // The finalizer already uses the complete provider cache for these sports. Use the same
  // slate for period resolution when it is available, including Soccer's three competitions.
  if (RI_SCHEDULE_SLATE_SPORTS.includes(scheduleSport) && db.sportsDataCache) {
    await ensureDailySportSeasonStart(scheduleSport, seasonYear, { db: db as never, now })
    const start = resolveDailySportSeasonStart(scheduleSport, seasonYear)
    if (start) {
      const schedule = await readScoringScheduleWindow(db as never, {
        sport: scheduleSport,
        season: seasonYear,
        window: {
          start: easternCalendarDay(new Date(now.getTime() - LOOKBACK_MS))!,
          end: easternCalendarDay(new Date(now.getTime() + LOOKAHEAD_MS))!,
        },
      })
      if (schedule) {
        const rows = schedule.games.filter((game) => game.seasonType === 'regular' && !game.replacedBy &&
          game.startTime && !['cancelled', 'postponed'].includes(normalizeGameStatus(game.status)))
          .map((game) => ({
            week: null, seasonType: game.seasonType, startTime: new Date(game.startTime!),
            status: game.status, source: schedule.source, fetchedAt: null,
          }))
        return resolveSportWeekFromSchedule(relabelDailySportWeeks(rows, new Date(start), (kickoff) =>
          dailySportWeekForInstant(scheduleSport, seasonYear, kickoff)), now)
      }
    }
  }

  /**
   * A daily sport has no usable week in its feed, but it does have a calendar.
   * Anchored on the recorded regular-season opener, the week is arithmetic —
   * and the rows go through the SAME slate/state machinery as everyone else.
   *
   * Without this the scheduled reconciliation in `/api/redraft/score-sync`
   * skips every NBA and NHL season at `skippedUnresolvedWeek`, so their stats
   * are never summed into `PlayerWeeklyScore`, matchups never recalculate and
   * standings never update — the league sits at week 1 with nothing red.
   */
  // A season past the curated table (a dynasty league's year 2) gets its opener from the labelled
  // schedule; priming here is what lets the week roller activate it at all. Curated years skip the read.
  const opener = sportHasWeekSignal(scheduleSport)
    ? null
    : await ensureDailySportSeasonStart(scheduleSport, seasonYear, { db: db as never, now })
  const dailyAnchor = sportHasWeekSignal(scheduleSport)
    ? null
    : resolveDailySportSeasonStart(scheduleSport, seasonYear)

  // A season past the curated table whose opener is only ESTIMATED is not "this sport has no
  // calendar": it is a missing date a human can supply. Say so, rather than the generic decline.
  if (!dailyAnchor && opener?.source === 'estimate') {
    return { ok: false, reason: 'SEASON_OPENER_UNRECORDED' }
  }

  if (!sportHasWeekSignal(scheduleSport) && !dailyAnchor) {
    // Neither a feed week nor a recorded anchor: still genuinely unknown.
    return { ok: false, reason: 'NO_WEEK_SIGNAL' }
  }

  const readRows = async (): Promise<ScheduleRow[]> =>
    (await db.sportsGame.findMany({
      where: {
        sport: scheduleSport,
        season: seasonYear,
        startTime: {
          gte: new Date(now.getTime() - LOOKBACK_MS),
          lte: new Date(now.getTime() + LOOKAHEAD_MS),
        },
      },
      select: {
        week: true,
        seasonType: true,
        startTime: true,
        status: true,
        source: true,
        fetchedAt: true,
      },
    })) as ScheduleRow[]

  // Only the production path is cached: a caller that injects its own prisma or clock
  // (tests, replays) must see exactly the rows its own window selects.
  const rows =
    deps.prisma || deps.now
      ? await readRows()
      : await sharedRead('sport-week-schedule', `${scheduleSport}:${seasonYear}`, SCHEDULE_ROWS_TTL_MS, readRows)

  // The daily path derives its own weeks and its own season type from the
  // anchor, so it bypasses the feed's `week` and `seasonType` entirely — both
  // of which are unusable for these sports (week 0 / 500, seasonType NULL).
  if (dailyAnchor) {
    // Through the shared week resolver, so a gameweek sport (soccer) skips its international breaks
    // here exactly as the stat sync and the finalizer do.
    const relabelled = relabelDailySportWeeks(rows, new Date(dailyAnchor), (kickoff) =>
      dailySportWeekForInstant(scheduleSport, seasonYear, kickoff),
    )
    return resolveSportWeekFromSchedule(relabelled, now)
  }

  const strict = requiresExplicitSeasonType(scheduleSport)
  const ncaafOpener = scheduleSport === 'NCAAF' ? ncaafWeekOneStart(seasonYear) : null
  const regularOnly = rows.filter((row) => {
    // College Week Zero can carry either week 0 or the provider's week 1 label.
    if (scheduleSport === 'NCAAF' && (row.week === 0 || (ncaafOpener && row.startTime && row.startTime < ncaafOpener))) return false
    const type = normalizeSeasonType(row.seasonType)
    if (type === 'regular') return true
    return type == null && !strict
  })

  // Distinguish "no schedule at all" from "a schedule with no regular-season
  // rows we can trust": the first is a data outage, the second is a labelling
  // gap, and a caller chasing one should not be shown the other's reason.
  if (rows.length > 0 && regularOnly.length === 0) {
    return { ok: false, reason: 'NO_DATED_ROWS' }
  }

  return resolveSportWeekFromSchedule(regularOnly, now)
}

/**
 * What week a specific redraft season is on.
 *
 * This is the function the week roller, the guillotine week signal and
 * `processAllActiveLeaguesForWeek` all need and none of them has: a per-league
 * answer derived from that league's own sport, season and shape, rather than one
 * global week applied to every league at once.
 */
export async function resolveSeasonWeekForRedraftSeason(
  seasonId: string,
  deps: SeasonWeekDeps = {},
): Promise<LeagueSeasonWeekResolution | { ok: false; reason: 'SEASON_NOT_FOUND' }> {
  const db = deps.prisma ?? defaultPrisma

  const season = await db.redraftSeason.findUnique({
    where: { id: seasonId },
    select: {
      leagueId: true,
      sport: true,
      season: true,
      totalWeeks: true,
      playoffStartWeek: true,
    },
  })
  if (!season) return { ok: false, reason: 'SEASON_NOT_FOUND' }

  const lastPlayoffWeek = await resolveLastPlayoffWeek(db, seasonId, season.playoffStartWeek, season.leagueId)

  const sportWeek = await resolveSportWeek(season.sport, season.season, deps)
  return mapSportWeekToLeagueWeek(sportWeek, {
    sport: season.sport,
    seasonYear: season.season,
    totalWeeks: season.totalWeeks,
    playoffStartWeek: season.playoffStartWeek,
    lastPlayoffWeek: lastPlayoffWeek ?? undefined,
  })
}

/**
 * The league's final playoff week, read from the bracket rather than assumed.
 *
 * ⚠ `RedraftPlayoffRound` HAS NO `week` COLUMN — it stores a 1-based
 * `roundNumber`, and the week is derived by `playoffRoundWeeks`, the one rule the
 * bracket scorer also uses. It was inline here as `playoffStartWeek + roundNumber - 1`,
 * which ignored `League.playoffWeeksPerRound` and — ordering by `roundNumber desc`
 * over a table that stores consolation rounds at `100 + n` — returned a "last playoff
 * week" about a hundred weeks late for any league with a consolation bracket, so its
 * season could never read as complete.
 *
 * Returns null when no bracket has been generated — the normal case before the
 * regular season ends, and why `mapSportWeekToLeagueWeek` will not emit
 * `season_complete` without it.
 */
export async function resolveLastPlayoffWeek(
  db: PrismaClient,
  seasonId: string,
  playoffStartWeek: number,
  leagueId: string,
): Promise<number | null> {
  const round = await db.redraftPlayoffRound.findFirst({
    where: { seasonId, roundNumber: CHAMPIONSHIP_ROUND_WHERE },
    orderBy: { roundNumber: 'desc' },
    select: { roundNumber: true },
  })
  if (round == null) return null
  const league = await db.league.findUnique({
    where: { id: leagueId },
    select: { playoffWeeksPerRound: true, settings: true },
  })
  // The round read above is the final, which runs `championship_length` weeks when that is longer.
  return lastWeekOfPlayoffRound({
    playoffStartWeek,
    roundNumber: round.roundNumber,
    weeksPerRound: league?.playoffWeeksPerRound,
    finalRoundNumber: round.roundNumber,
    championshipLength: readChampionshipLength(league?.settings),
    seriesLengths: readPlayoffSeriesLengths(league?.settings),
  })
}
