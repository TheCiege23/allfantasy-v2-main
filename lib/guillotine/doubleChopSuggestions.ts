/**
 * Sport-aware chop-week SUGGESTIONS for the Guilly rules page (owner's list, 2026-12-02). Nothing here is applied
 * by itself: the page shows a suggestion and the commissioner presses a button to write it into the schedule the
 * engine already runs (`advanced.overrides`, ./chopSchedule.ts). So these are fillers of existing fields, exactly
 * like ./chopPatterns.ts — no new rule the engine has to learn.
 *
 *   NFL      double chops during the bye-heavy middle of the season. NFL byes run weeks 5 to 14 of the 18-week
 *            schedule and most of them fall in weeks 6 to 12, when every manager is juggling lineup holes; a
 *            double chop there makes those weeks count. A calendar heuristic, not the year's real bye table:
 *            nothing in the app holds that table, and a suggestion does not need it to be exact.
 *   others   the middle third of the chop window (the "Fast & furious" preset uses this).
 *   college  a "chaos week" (NCAAF / NCAAB): one chosen week paused (no chop) or doubled — rivalry week, a bowl
 *            or tournament week. Written as an exact-week override.
 *
 * Every suggestion is checked against the season preview (./calendarFit.ts), the same walk the save checks: a
 * suggested week is kept only when the walk really chops two teams there (enough teams still alive), so a small
 * league is never told to double-chop a week that would not double.
 *
 * Pure.
 */
import { guillotineSeasonPreview, type CalendarFitInput } from './calendarFit'
import type { GuillotineAdvanced } from './chopSchedule'
import { isPeriodEndWeek } from './eliminationPeriods'

/** NFL weeks where most bye weeks fall (byes run weeks 5–14 of 18). */
export const NFL_BYE_HEAVY_WEEKS: readonly number[] = [6, 7, 8, 9, 10, 11, 12]

export type DoubleChopSuggestion = {
  weeks: number[]
  reason: 'nfl_byes' | 'mid_season'
  /** One sentence for the page. */
  text: string
}

const isNfl = (sport: string | null | undefined) => String(sport ?? '').toUpperCase() === 'NFL'

/** College sports get the "chaos week" shortcut. */
export function isCollegeSport(sport: string | null | undefined): boolean {
  const s = String(sport ?? '').toUpperCase()
  return s === 'NCAAF' || s === 'NCAAB'
}

function listWeeks(weeks: readonly number[]): string {
  if (weeks.length <= 1) return weeks.map(String).join('')
  return `${weeks.slice(0, -1).join(', ')} and ${weeks[weeks.length - 1]}`
}

/**
 * Up to `max` double-chop weeks to suggest for this league, oldest first. Empty when none would double (a small
 * league already down to its final, or every candidate week already set by the commissioner).
 */
export function suggestDoubleChopWeeks(sport: string | null | undefined, input: CalendarFitInput, max = 3): DoubleChopSuggestion {
  const reason: DoubleChopSuggestion['reason'] = isNfl(sport) ? 'nfl_byes' : 'mid_season'
  const periodWeeks = Math.max(1, Math.floor(input.periodWeeks ?? 1))
  let window: number[]
  if (reason === 'nfl_byes') {
    window = [...NFL_BYE_HEAVY_WEEKS]
  } else {
    const span = input.endWeek - input.startWeek + 1
    const from = input.startWeek + Math.floor(span / 3)
    const to = input.startWeek + Math.ceil((2 * span) / 3) - 1
    window = Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i)
  }
  const candidates = window.filter(
    (w) =>
      w >= input.startWeek &&
      w <= input.endWeek &&
      isPeriodEndWeek(w, input.startWeek, periodWeeks) &&
      !Object.prototype.hasOwnProperty.call(input.advanced.overrides, w),
  )
  // Spread out: every other candidate period, starting from the second, so the doubles are not back to back.
  const stride = 2
  const spaced = candidates.filter((_, i) => i % stride === 1)
  const ordered = [...spaced, ...candidates.filter((w) => !spaced.includes(w))]

  const kept: number[] = []
  let advanced: GuillotineAdvanced = input.advanced
  for (const week of ordered) {
    if (kept.length >= max) break
    const trial: GuillotineAdvanced = { ...advanced, overrides: { ...advanced.overrides, [week]: 2 } }
    const row = guillotineSeasonPreview({ ...input, advanced: trial }).weeks.find((w) => w.week === week)
    // Kept only when the season walk really chops two there.
    if (row && row.kind === 'chop' && row.chops >= 2) {
      kept.push(week)
      advanced = trial
    }
  }
  kept.sort((a, b) => a - b)
  const text =
    kept.length === 0
      ? 'No week in the middle of your season would double: too few teams would be left.'
      : reason === 'nfl_byes'
        ? `Most NFL bye weeks fall in weeks 6 to 12. Double chops in week${kept.length > 1 ? 's' : ''} ${listWeeks(kept)} make those weeks count.`
        : `Double chops in week${kept.length > 1 ? 's' : ''} ${listWeeks(kept)} speed up the middle of the season.`
  return { weeks: kept, reason, text }
}

/** Write the suggested weeks as double chops. Existing special weeks are kept. */
export function applyDoubleChopWeeks(advanced: GuillotineAdvanced, weeks: readonly number[]): GuillotineAdvanced {
  const overrides = { ...advanced.overrides }
  for (const w of weeks) overrides[w] = 2
  return { ...advanced, overrides }
}

export type ChaosWeekMode = 'pause' | 'double'

/** The college "chaos week": that week chops no one (pause) or two teams (double). */
export function applyChaosWeek(advanced: GuillotineAdvanced, week: number, mode: ChaosWeekMode): GuillotineAdvanced {
  return { ...advanced, overrides: { ...advanced.overrides, [week]: mode === 'pause' ? 0 : 2 } }
}
