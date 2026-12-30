import { estimateDailySportSeasonStart, resolveDailySportSeasonStart } from './dailySportSeasonStarts'
import { seasonSportToLeagueSport } from './standardSeasonScope'

/** Month (0-based) and day a sport's season has never started before. Only gates an alert; never a week anchor. */
const EARLIEST_SEASON_START: Record<string, [number, number]> = {
  MLB: [2, 15],
  SOCCER: [7, 1],
  NCAAF: [7, 20],
  NFL: [8, 1],
  NHL: [8, 25],
  NBA: [9, 10],
  NCAAB: [10, 1],
}

/**
 * Pure. Whether `now` is late enough that this season's games could be under way: its recorded opener when there is
 * one, else the rough opener for a later season, else the sport's earliest usual start in the season's year. An
 * unknown sport or year answers yes, so an alert is never lost to a value this cannot read.
 */
export function seasonCouldHaveStarted(sportRaw: string | null | undefined, seasonYear: number | null | undefined, now: Date): boolean {
  const sport = seasonSportToLeagueSport(String(sportRaw ?? '')) || String(sportRaw ?? '').toUpperCase()
  const year = Number(seasonYear)
  if (!Number.isInteger(year)) return true
  const recorded = resolveDailySportSeasonStart(sport, year) ?? estimateDailySportSeasonStart(sport, year)
  if (recorded && Number.isFinite(Date.parse(recorded))) return now.getTime() >= Date.parse(recorded)
  const usual = EARLIEST_SEASON_START[sport]
  return usual ? now.getTime() >= Date.UTC(year, usual[0], usual[1]) : true
}

const WEEK_MS = 7 * 86_400_000
const SPLIT_SEASON = new Set(['NBA', 'NHL', 'NCAAB', 'NCAABB', 'SOCCER'])

/**
 * Does this league have a lineup worth checking yet? From a week before its season's first games.
 *
 * A league drafted early reads `in_season` months ahead: a 2027 football league sat second on a December 2026 home
 * as "1 starter out", with its first game nine months away.
 *
 * ⚠ ESPN STORES 2026-27 AS 2027 and everyone else as 2026 (lib/chimmy-alerts/gameDayScope.ts), so ESPN's split
 * seasons are read a year back. Without that, every ESPN basketball and hockey league would go quiet mid-season.
 */
export function lineupSeasonOpen(
  league: { sport?: string | null; season?: number | string | null; platform?: string | null },
  now: Date,
): boolean {
  if (league.season == null || league.season === '') return true
  const sport = String(league.sport ?? 'NFL').trim().toUpperCase()
  const endYear = String(league.platform ?? '').trim().toLowerCase() === 'espn' && SPLIT_SEASON.has(sport)
  return seasonCouldHaveStarted(sport, Number(league.season) - (endYear ? 1 : 0), new Date(now.getTime() + WEEK_MS))
}
