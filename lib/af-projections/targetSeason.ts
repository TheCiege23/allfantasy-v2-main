/**
 * Which season a projection run may name, for the sports played by date and for soccer. PURE.
 *
 * A season is named by the year it BEGINS: 2026-27 is 2026, on stat lines and on projections alike.
 *
 * ── WHAT NAMED IT A YEAR AHEAD ──────────────────────────────────────────────────────────────
 * With no season given, the writer takes the newest stat lines' season plus one, then lowers it to the
 * newest season that still has a game to play. That second step read the season number stored on the game,
 * and one feed (`espn_live`) numbers a winter season by the year it ENDS. While a coming game carried
 * ESPN's 2027, the check agreed with 2027 and stopped nothing. On 2026-10-18 the hockey run, and on
 * 2026-12-27 the college basketball run, wrote every player under 2027; the next run went back to 2026 and
 * the 2027 rows stayed: 1,050 and 7,983 of them, refreshed by nothing (measured 2026-12-30).
 *
 * ── WHY IT CANNOT HAPPEN AGAIN ──────────────────────────────────────────────────────────────
 * Two separate ceilings, and a run takes the lower:
 *   1. the newest game still to play, by its DATE (`seasonOfGameDate`), so no feed's numbering counts;
 *   2. the calendar (`latestSeasonOnCalendar`), which holds when no coming game is on file at all.
 *
 * ── SOCCER USES THE CALENDAR TOO ────────────────────────────────────────────────────────────
 * Its first ceiling still reads the stored season, and one game is enough to lift it. On 2027-01-01 a single
 * MLS game (2027-02-20, season 2027) sat beside 199 Premier League games left in 2026, and the next run would
 * have filed every soccer player under 2027. All of them play in the Premier League, La Liga or Serie A, the
 * only leagues the match feed covers, and those run August to June. MLS plays a calendar year: if its players
 * are ever projected, they need a season of their own.
 */

import { resolveSeasonState } from '@/lib/import-os/season'

import { playsByDate } from './dateSports'

/** From July on, a game belongs to the season beginning that year. */
const NEW_SEASON_MONTH = 7

function easternYearMonth(at: Date): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: 'numeric',
  }).formatToParts(at)
  const value = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return { year: value('year'), month: value('month') }
}

/** The season a game on this date belongs to, for a sport played by date. Baseball's is its calendar year; the others span New Year. */
export function seasonOfGameDate(sport: string, at: Date): number {
  const { year, month } = easternYearMonth(at)
  return sport.trim().toUpperCase() === 'MLB' || month >= NEW_SEASON_MONTH ? year : year - 1
}

/**
 * The newest season a projection made at `now` can be for, from the calendar alone, or null for football, which
 * has its own authority (Sleeper's season state). While a season is played it is that season; between seasons it
 * is the next one.
 */
export function latestSeasonOnCalendar(sport: string, now: Date): number | null {
  const key = sport.trim().toUpperCase()
  if (!playsByDate(key) && key !== 'SOCCER') return null
  const { state } = resolveSeasonState({ sport: key, now })
  if (state === 'unknown') return null
  if (state === 'regular_season' || state === 'postseason') return seasonOfGameDate(key, now)
  const { year, month } = easternYearMonth(now)
  // Baseball's next season is next year's once this year's World Series is over.
  return key === 'MLB' && month >= 11 ? year + 1 : year
}
