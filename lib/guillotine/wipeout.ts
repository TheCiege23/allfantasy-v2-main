/**
 * WIPEOUT — the Guilly variant where a team is never removed, only its roster (owner, 2026-12-02: "B. yes build it",
 * from a commissioner's idea: "it is eliminating players off the rosters of the bottom team — but the team is not
 * actually removed from the league — they just lose all their players").
 *
 *   - Each chop period (same weeks, scoring, roto and tiebreaks as a chop) the lowest teams lose EVERY player to
 *     waivers instead of leaving the league. They stay, keep their FAAB, and rebuild from the waiver pool.
 *   - The count grows by one each period: the first period one team, the second two, the third three — capped one
 *     short of the whole league, so the period's top team always keeps its roster.
 *   - Nobody is eliminated, so the season runs to the last chop week and the team with the most points over the
 *     season wins (lib/guillotine/finishGuillotineSeason.ts ranks every survivor by its season total).
 *   - Waivers run every day (`DAILY_WAIVER_DAYS`): a wiped team must be able to rebuild before its next lineup lock.
 *
 * Stored as `League.settings.guillotine_mode = 'wipeout'`; absent means the ordinary chop. Fixed once the first chop
 * period has run, like the chop scoring and the period length.
 *
 * Pure.
 */

export const GUILLOTINE_MODE_KEY = 'guillotine_mode'

export type GuillotineMode = 'chop' | 'wipeout'

/** Waiver runs on every day of the week (LeagueWaiverSettings.processingDays, 0 = Sunday … 6 = Saturday). */
export const DAILY_WAIVER_DAYS: readonly number[] = [0, 1, 2, 3, 4, 5, 6]

export function readGuillotineMode(settings: unknown): GuillotineMode {
  const s = settings && typeof settings === 'object' && !Array.isArray(settings) ? (settings as Record<string, unknown>) : null
  return s?.[GUILLOTINE_MODE_KEY] === 'wipeout' ? 'wipeout' : 'chop'
}

/** 1 for the first chop period, 2 for the next, … `week` is a period's key (its last week). */
export function wipeoutPeriodIndex(week: number, startWeek: number, periodWeeks: number): number {
  const n = Math.max(1, periodWeeks)
  return Math.max(1, Math.floor((week - startWeek) / n) + 1)
}

/** How many teams lose their rosters this period: the period index, never the whole league. */
export function wipesForPeriod(periodIndex: number, teamCount: number): number {
  return Math.max(0, Math.min(Math.max(1, periodIndex), teamCount - 1))
}
