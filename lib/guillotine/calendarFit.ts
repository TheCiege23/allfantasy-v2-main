/**
 * CAN THIS GUILLY CALENDAR REACH A CHAMPION?
 *
 * 🛑 NOTHING CHECKED. Creation wrote one chop a week from week 1 to the sport's last regular-season week
 * (NFL 18, NBA/NHL 24, MLB 26) whatever the team count, and the chop-schedule and rules editors checked
 * only syntax. The team-count limits allow 27 teams on single chops and 35 "with double-elimination
 * weeks" — but nothing set those weeks up. An NFL Guilly with 20+ teams reached its end week with
 * several teams alive, and `finishGuillotineSeason` crowned the points leader instead of the last team
 * standing.
 *
 * The rule mirrors the engine (GuillotineEliminationEngine):
 *   - each week from `startWeek` chops `scheduledChops(advanced, week, baseChops)`, capped so the field
 *     never drops below the endgame's size (1 for last team standing, N for a Final N);
 *   - a Final N then plays `finalPeriods` more weeks, starting the week after the last chop;
 *   - everything has to finish by `endWeek`.
 *
 * Two-week periods (MLB, ./eliminationPeriods.ts): only a period's LAST week can chop, and a Final N's
 * periods are two weeks each.
 *
 * Redemption (./redemption.ts, 2026-12-16): the teams that come back are in the field again from the redemption
 * week's own period, so each one needs another chop. They were not counted, and a league with exactly enough chops
 * could save a comeback that left several teams alive at the end.
 *
 * Pure: no database, so creation, both editors and tests share one answer.
 */
import { DEFAULT_FAAB_AFTER_CHOP, MAX_CHOPS_PER_WEEK, scheduledChops, type GuillotineAdvanced } from './chopSchedule'

export type CalendarFitInput = {
  teamCount: number
  startWeek: number
  endWeek: number
  baseChops: number
  advanced: GuillotineAdvanced
  /** Teams left when eliminations stop: 1, or N for a Final N. */
  threshold: number
  /** Periods the final plays after the last chop: 0 for last team standing, 3 for a Final N. */
  finalPeriods: number
  /** Weeks per elimination period (./eliminationPeriods.ts). Absent = 1. */
  periodWeeks?: number
  /** Redemption: up to `teams` chopped teams are back in the field for the period that plays `week`. Absent = off. */
  returning?: { week: number; teams: number } | null
}

/** What Redemption adds to the calendar: null when it is off. */
export function calendarReturning(r: { enabled: boolean; week: number | null; returningTeams: number } | null | undefined): CalendarFitInput['returning'] {
  return r?.enabled && r.week != null && r.returningTeams > 0 ? { week: r.week, teams: r.returningTeams } : null
}

/** Teams that come back for the period ending at `week`: never more than have been chopped by then. */
function comebacksFor(input: CalendarFitInput, week: number, periodWeeks: number, chopped: number): number {
  const r = input.returning
  if (!r || r.week > week || r.week <= week - periodWeeks) return 0
  return Math.min(Math.max(0, Math.floor(r.teams)), Math.max(0, chopped))
}

export type CalendarFit = {
  fits: boolean
  /** Teams still alive at `endWeek` if the schedule runs out first; `threshold` when it fits. */
  survivorsAtEnd: number
  lastChopWeek: number | null
  /** The week the season's final result is known. */
  finishWeek: number | null
}

export function guillotineCalendarFit(input: CalendarFitInput): CalendarFit {
  let alive = Math.max(0, Math.floor(input.teamCount))
  let chopped = 0
  let lastChopWeek: number | null = null
  const periodWeeks = Math.max(1, Math.floor(input.periodWeeks ?? 1))
  // A period's chop lands on its last week, so a period that ends after `endWeek` never chops.
  for (let week = input.startWeek + periodWeeks - 1; week <= input.endWeek && alive > input.threshold; week += periodWeeks) {
    const back = comebacksFor(input, week, periodWeeks, chopped)
    alive += back
    chopped -= back
    const chops = Math.min(scheduledChops(input.advanced, week, input.baseChops, alive), alive - input.threshold)
    if (chops > 0) {
      alive -= chops
      chopped += chops
      lastChopWeek = week
    }
  }
  if (alive > input.threshold) return { fits: false, survivorsAtEnd: alive, lastChopWeek, finishWeek: null }
  const finishWeek = (lastChopWeek ?? input.startWeek - 1) + input.finalPeriods * periodWeeks
  return { fits: finishWeek <= input.endWeek, survivorsAtEnd: alive, lastChopWeek, finishWeek }
}

/** One week of the season as the schedule would run it, for the rules page's preview strip. */
export type SeasonPreviewWeek = {
  week: number
  /**
   * chop      teams are chopped this week (`chops` of them)
   * no_chop   a week the schedule skips (a holiday week set to "no chop")
   * waiting   the first week of a two-week period: scored, chopped next week
   * final     a week of a Final N: no chop, the best total wins
   */
  kind: 'chop' | 'no_chop' | 'waiting' | 'final'
  chops: number
  /** Teams still alive once this week is done. */
  aliveAfter: number
  /** Teams that came back for this week through Redemption. Absent when none did. */
  returned?: number
}

/**
 * The season week by week, by the SAME walk as `guillotineCalendarFit` (it returns that function's answer too, so
 * the strip and the save's refusal cannot disagree). Stops at the week the result is known, or at `endWeek` when
 * the schedule runs out first.
 */
export function guillotineSeasonPreview(input: CalendarFitInput): { weeks: SeasonPreviewWeek[]; fit: CalendarFit } {
  const fit = guillotineCalendarFit(input)
  const periodWeeks = Math.max(1, Math.floor(input.periodWeeks ?? 1))
  const weeks: SeasonPreviewWeek[] = []
  let alive = Math.max(0, Math.floor(input.teamCount))
  let chopped = 0
  let week = input.startWeek
  for (; week <= input.endWeek && alive > input.threshold; week += 1) {
    // A period's chop lands on its last week (see guillotineCalendarFit).
    const offset = (week - input.startWeek) % periodWeeks
    // The comeback is for the whole period, so it shows on the period's first week.
    const back = offset === 0 ? comebacksFor(input, week + periodWeeks - 1, periodWeeks, chopped) : 0
    alive += back
    chopped -= back
    const returned = back > 0 ? { returned: back } : {}
    if (offset !== periodWeeks - 1) {
      weeks.push({ week, kind: 'waiting', chops: 0, aliveAfter: alive, ...returned })
      continue
    }
    const chops = Math.max(0, Math.min(scheduledChops(input.advanced, week, input.baseChops, alive), alive - input.threshold))
    alive -= chops
    chopped += chops
    weeks.push({ week, kind: chops > 0 ? 'chop' : 'no_chop', chops, aliveAfter: alive, ...returned })
  }
  if (alive <= input.threshold) {
    for (let i = 0; i < input.finalPeriods * periodWeeks && week <= input.endWeek; i += 1, week += 1) {
      weeks.push({ week, kind: 'final', chops: 0, aliveAfter: alive })
    }
  }
  return { weeks, fit }
}

/** The sentence an editor shows when a calendar cannot finish. */
export function calendarFitMessage(input: CalendarFitInput, fit: CalendarFit): string {
  if (fit.survivorsAtEnd > input.threshold) {
    const back = input.returning ? `, and ${input.returning.teams} coming back in week ${input.returning.week},` : ''
    return `With ${input.teamCount} teams${back} this chop schedule still has ${fit.survivorsAtEnd} alive after week ${input.endWeek}. Add double-chop weeks or move the last chop week later.`
  }
  return `The final needs ${input.finalPeriods * Math.max(1, input.periodWeeks ?? 1)} weeks after the last chop (week ${fit.lastChopWeek}), which runs past week ${input.endWeek}. Chop faster or move the last week later.`
}

/**
 * The schedule creation should use: the default (no steps) when it fits; otherwise the fewest opening
 * weeks of 2 (then 3, then 4) chops that make it fit, then `baseChops` a week. Null when even
 * `MAX_CHOPS_PER_WEEK` every week cannot finish — the league cannot be created as asked.
 */
export function planGuillotineChopSchedule(input: Omit<CalendarFitInput, 'advanced'>): GuillotineAdvanced | null {
  const base: GuillotineAdvanced = { steps: [], overrides: {}, immunity: 'off', faab: DEFAULT_FAAB_AFTER_CHOP }
  if (guillotineCalendarFit({ ...input, advanced: base }).fits) return base
  const span = input.endWeek - input.startWeek + 1
  for (let chops = Math.max(2, input.baseChops + 1); chops <= MAX_CHOPS_PER_WEEK; chops += 1) {
    for (let weeks = 1; weeks <= span; weeks += 1) {
      const steps =
        weeks >= span
          ? [{ fromWeek: input.startWeek, chops }]
          : [{ fromWeek: input.startWeek, chops }, { fromWeek: input.startWeek + weeks, chops: input.baseChops }]
      const advanced: GuillotineAdvanced = { steps, overrides: {}, immunity: 'off', faab: DEFAULT_FAAB_AFTER_CHOP }
      if (guillotineCalendarFit({ ...input, advanced }).fits) return advanced
    }
  }
  return null
}

/**
 * The league's STANDARD schedule: one chop a week, or the opening double chops creation would plan when one a week
 * cannot finish. It is every league's own, so saving it never needs AF Commissioner (./guillotineAdvancedSettings.ts).
 * Null when even `MAX_CHOPS_PER_WEEK` every week cannot finish.
 */
export function standardChopSchedule(input: Omit<CalendarFitInput, 'advanced'>): GuillotineAdvanced | null {
  return planGuillotineChopSchedule(input)
}

/** Whether `advanced` is exactly the standard schedule for this calendar. */
export function isStandardChopSchedule(input: CalendarFitInput): boolean {
  const standard = standardChopSchedule(input)
  return standard != null && JSON.stringify(standard) === JSON.stringify(input.advanced)
}

/**
 * THE OPENING DOUBLE CHOPS MOVE WITH THE FIRST CHOP WEEK (2026-12-16).
 *
 * Creation plans a large league's extra chops for the first weeks of the season (`planGuillotineChopSchedule`), by
 * week number. A draft after week 1 moves the first chop week past them (./firstChopWeekFloor.ts), and so can the
 * commissioner; the doubles were then behind the season, and it could not reach a champion.
 *
 * `input.startWeek` is the NEW first chop week and `from` the one before it. The schedule is returned as it is
 * unless the season no longer fits AND it opens, on `from`, with a run of more chops than the base that then goes
 * back to the base (or never ends): that run keeps its length and starts on the new week. Any other schedule was
 * written by week on purpose and is left alone.
 */
export function scheduleForFirstChopWeek(input: CalendarFitInput, from: number): GuillotineAdvanced {
  const { advanced } = input
  if (input.startWeek === from || advanced.steps.length === 0 || advanced.steps.length > 2) return advanced
  const opening = advanced.steps[0]!
  const after = advanced.steps[1]
  if (opening.fromWeek !== from || opening.chops <= input.baseChops || (after && after.chops !== input.baseChops)) return advanced
  if (guillotineCalendarFit(input).fits) return advanced
  const shift = input.startWeek - from
  const steps = [{ ...opening, fromWeek: input.startWeek }]
  if (after && after.fromWeek + shift <= input.endWeek) steps.push({ ...after, fromWeek: after.fromWeek + shift })
  return { ...advanced, steps }
}

/** The latest first chop week this league can still finish from, its opening chops moving with it. Null when none. */
export function latestFirstChopWeek(input: CalendarFitInput, from: number): number | null {
  for (let week = input.endWeek; week >= 1; week -= 1) {
    const moved = { ...input, startWeek: week }
    if (guillotineCalendarFit({ ...moved, advanced: scheduleForFirstChopWeek(moved, from) }).fits) return week
  }
  return null
}
