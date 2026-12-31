/**
 * The calendar a planned Survivor season runs on: which week an instant falls in, and the
 * `[start, end)` window of a week. NBA, NHL and MLB use the daily-sport calendar; NFL uses its own
 * Tuesday-to-Monday scoring weeks.
 *
 * ── 🛑 THE NFL DATES ARE MEASURED, NOT ASSUMED ─────────────────────────────────────────────────
 *
 * `nflWeekForDate` in lib/import-os/season.ts counts calendar weeks off September 4 and says so
 * itself: it is an estimate. A Survivor plan advances weeks and opens councils off this calendar,
 * so an estimate would open a vote on the wrong week. The 2026 dates below come from production
 * `SportsGame` (icy-field-51189449), regular-season rows only (`seasonType <> 'pre'`, from
 * 2026-09-01), measured 2026-10-22:
 *
 *   week  1  first kickoff 2026-09-10T00:20Z (Wed Sep 9, 8:20pm ET)   last 2026-09-15T00:15Z (Mon night)
 *   week  2  first kickoff 2026-09-18T00:15Z (Thu night)              last 2026-09-22T00:15Z (Mon night)
 *   …every week Thursday-night to Monday-night Eastern…
 *   week 18  first kickoff 2027-01-10T00:00Z (Sat Jan 9)               last 2027-01-11T02:00Z (Sun night)
 *
 * Preseason rows share week numbers 1–4 in that table (kickoffs from 2026-08-13), which is why
 * the measurement filters them out. Weeks are therefore Tuesday 06:00 Eastern to the next Tuesday
 * 06:00, anchored on Tuesday 2026-09-08, before week 1's Wednesday opener.
 *
 * Add a season only with the same two-source check: the published schedule AND production rows.
 *
 * ── 2027 FOOTBALL IS IN BEFORE ITS GAMES ARE (2026-12-30) ──────────────────────────────────────
 *
 * New football leagues already join 2027 (NFL since December 1, college since November 1), and no 2027 game is
 * published until about May, so the second source does not exist yet. The WEEKS are fixed without it:
 *
 *   NFL    18 weeks, 17 games, starting the week after Labor Day (September 6) and ending January 9, 2028:
 *          https://en.wikipedia.org/wiki/2027_NFL_season. Super Bowl LXII is set for February 13, 2028, five weeks
 *          after that. The opener is stored as Wednesday the 8th, the earliest it can be; Thursday is the same week.
 *   NCAAF  the Division I Cabinet made the old Week Zero the first official week from 2027: a 14-week season,
 *          August 28 to November 27, numbered 1 to 14 on https://www.secsports.com/fbsched27composite.
 *          ⚠ Do not carry 2026's pattern forward: its week 1 was Labor Day weekend and it had 13 weeks.
 *
 * ⚠ When the 2027 games load, check them against these weeks as 2026 was. A plan stores its season's last day and
 * is refused if this file later disagrees (`readSurvivorFullSeasonPlan`), so a correction must replan those leagues.
 */
import { dailySportWeekForInstant, resolveDailySportSeasonStart, resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'
import { ncaafWeekOneStart } from '@/lib/season-week/ncaafWeekOneStart'

export const SURVIVOR_PLAN_SPORTS = ['NBA', 'NHL', 'NFL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER'] as const
export type SurvivorPlanSport = (typeof SURVIVOR_PLAN_SPORTS)[number]

export function isSurvivorPlanSport(sport: unknown): sport is SurvivorPlanSport {
  return typeof sport === 'string' && (SURVIVOR_PLAN_SPORTS as readonly string[]).includes(sport)
}

const DAY_MS = 86_400_000
const WEEK_MS = 7 * DAY_MS

/** Tuesday 06:00 Eastern before week 1. Year is the season's starting year. */
const NFL_WEEK_ONE_START_UTC: Readonly<Record<number, string>> = {
  2026: '2026-09-08T10:00:00.000Z',
  2027: '2027-09-07T10:00:00.000Z',
}
/** The Eastern calendar day of the first regular-season kickoff, as a UTC-midnight date key. */
const NFL_OPENER_DAY_UTC: Readonly<Record<number, string>> = {
  2026: '2026-09-09T00:00:00.000Z',
  2027: '2027-09-08T00:00:00.000Z',
}
const NFL_REGULAR_SEASON_WEEKS = 18
// ACC Week 1 ran September 3–7. Redraft's last full college slate is Week 13.
// 2027's first listed games are Thursday, August 26.
const NCAAF_OPENER_DAY_UTC: Readonly<Record<number, string>> = { 2026: '2026-09-03T00:00:00.000Z', 2027: '2027-08-26T00:00:00.000Z' }
const NCAAF_REGULAR_SEASON_WEEKS: Readonly<Record<number, number>> = { 2026: 13, 2027: 14 }

/** Published regular-season last days (Eastern). Year is the year the season BEGINS. */
const LAST_DAY: Readonly<Record<SurvivorPlanSport, Readonly<Record<number, string>>>> = {
  // https://pr.nba.com/2026-27-nba-regular-season-schedule/
  NBA: { 2026: '2027-04-11' },
  // https://www.nhl.com/news/nhl-announces-2026-27-regular-season-schedule
  NHL: { 2026: '2027-04-10' },
  // Week 18's Sunday-night game, 2027-01-11T02:00Z, is Sunday January 10 Eastern.
  NFL: { 2026: '2027-01-10', 2027: '2028-01-09' },
  // MLB's season is keyed by its own calendar year. The same published dates as
  // MLB_REGULAR_SEASON_END in lib/season-week/leagueCreationSeason.ts.
  MLB: { 2026: '2026-09-27', 2027: '2027-09-26' },
  NCAAF: { 2026: '2026-11-28', 2027: '2027-11-27' },
  NCAAB: { 2026: '2027-03-07' },
  SOCCER: { 2026: '2027-05-30' },
}

/** The regular season's last day, or null for a season not yet verified. */
export function planRegularSeasonLastDay(sport: SurvivorPlanSport, season: number): string | null {
  return LAST_DAY[sport]?.[season] ?? null
}

/** The opener as a UTC-midnight Eastern date key, or null for a season not yet verified. */
export function planSeasonOpener(sport: SurvivorPlanSport, season: number): string | null {
  if (sport === 'NFL') return NFL_OPENER_DAY_UTC[season] ?? null
  if (sport === 'NCAAF') return NCAAF_OPENER_DAY_UTC[season] ?? null
  return resolveDailySportSeasonStart(sport, season)
}

/** The week `instant` falls in, or null before week 1. Past the last week it keeps counting. */
export function planWeekForInstant(sport: SurvivorPlanSport, season: number, instant: Date): number | null {
  if (sport === 'SOCCER') {
    const week = dailySportWeekForInstant(sport, season, instant)
    if (week !== null) return week
    // Finish processing the previous gameweek during an international break.
    const cutoff = planRegularSeasonLastDay(sport, season)
    if (!cutoff || !Number.isFinite(instant.getTime())) return null
    const last = dailySportWeekForInstant(sport, season, new Date(cutoff + 'T12:00:00Z')) ?? 0
    for (let period = last; period > 0; period--) {
      const window = resolveDailySportWeekWindow(sport, season, period)
      if (window && instant >= window.start) return period
    }
    return null
  }
  if (sport !== 'NFL' && sport !== 'NCAAF') return dailySportWeekForInstant(sport, season, instant)
  const anchor = sport === 'NFL' ? Date.parse(NFL_WEEK_ONE_START_UTC[season] ?? '') : ncaafWeekOneStart(season)?.getTime()
  const t = instant.getTime()
  if (anchor == null || !Number.isFinite(anchor) || Number.isNaN(t)) return null
  const start = anchor
  if (t < start) return null
  return Math.floor((t - start) / WEEK_MS) + 1
}

/**
 * When `week`'s games are over: the moment after which a vote about an earlier week is late. The daily
 * sports' windows are UTC date keys, so the last night's games run past them (an NBA week ends on Monday
 * night, and its window at 7 PM Eastern that day); an NCAAF window runs to Tuesday although its slate
 * ends on Saturday night. Null when the calendar cannot tell.
 */
export function planWeekGamesOver(sport: SurvivorPlanSport, season: number, week: number): Date | null {
  const window = planWeekWindow(sport, season, week)
  if (!window) return null
  const offsetHours = sport === 'NFL' ? 0 : sport === 'NCAAF' ? -48 : 6
  return new Date(window.end.getTime() + offsetHours * 3_600_000)
}

/** The `[start, end)` window of `week`, or null when the calendar cannot tell. */
export function planWeekWindow(sport: SurvivorPlanSport, season: number, week: number): { start: Date; end: Date } | null {
  if (sport !== 'NFL' && sport !== 'NCAAF') return resolveDailySportWeekWindow(sport, season, week)
  const anchor = sport === 'NFL' ? Date.parse(NFL_WEEK_ONE_START_UTC[season] ?? '') : ncaafWeekOneStart(season)?.getTime()
  const maxWeek = sport === 'NFL' ? NFL_REGULAR_SEASON_WEEKS : NCAAF_REGULAR_SEASON_WEEKS[season] ?? 0
  if (anchor == null || !Number.isFinite(anchor) || !Number.isInteger(week) || week < 1 || week > maxWeek) return null
  const start = new Date(anchor + (week - 1) * WEEK_MS)
  return { start, end: new Date(start.getTime() + WEEK_MS) }
}
