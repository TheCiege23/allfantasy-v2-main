/**
 * Sport-specific defaults for a NEW Guilly league (owner's list, 2026-12-02).
 *
 *   MLB   two-week elimination periods (./eliminationPeriods.ts) and roto chops (./rotoChop.ts). A baseball week
 *         is a handful of games, so one chop a week decided by points is mostly weather and off-days; two weeks
 *         of categories is the format baseball managers expect.
 *
 * ⚠ ONLY WHEN THE CREATOR DID NOT CHOOSE. The wizard sends `guillotinePeriodWeeks: 1` and
 * `guillotineChopScoring: 'points'` when its boxes are unticked, so an explicit choice always wins and only an
 * absent field takes the sport's default. Every other sport's default is unchanged: one week, points.
 *
 * Pure.
 */
import { supportsTwoWeekPeriods } from './eliminationPeriods'
import { supportsRotoChops, type ChopScoring } from './rotoChop'

export type GuillotineCreationChoices = {
  guillotinePeriodWeeks?: unknown
  guillotineChopScoring?: unknown
}

/** Sports whose new Guilly leagues start on two-week periods and roto chops. */
const TWO_WEEK_ROTO_DEFAULT_SPORTS: ReadonlySet<string> = new Set(['MLB'])

export function guillotineSportDefaultsApply(sport: string | null | undefined): boolean {
  return TWO_WEEK_ROTO_DEFAULT_SPORTS.has(String(sport ?? '').toUpperCase())
}

export type PeriodWeeks = 1 | 2 | 3 | 4

function chosenPeriodWeeks(v: unknown): PeriodWeeks | null {
  return v === 1 || v === 2 || v === 3 || v === 4 ? v : null
}

export function guillotineCreationDefaults(
  sport: string | null | undefined,
  choices: GuillotineCreationChoices | null | undefined,
): { periodWeeks: PeriodWeeks; chopScoring: ChopScoring } {
  const c = choices ?? {}
  const sportDefault = guillotineSportDefaultsApply(sport)
  // One to four weeks since 2026-12-02 (./eliminationPeriods.ts); an explicit choice always wins.
  const periodWeeks: PeriodWeeks = !supportsTwoWeekPeriods(sport) ? 1 : chosenPeriodWeeks(c.guillotinePeriodWeeks) ?? (sportDefault ? 2 : 1)
  const roto = supportsRotoChops(sport)
  const chopScoring: ChopScoring =
    !roto ? 'points' : c.guillotineChopScoring === 'roto' ? 'roto' : c.guillotineChopScoring === 'points' ? 'points' : sportDefault ? 'roto' : 'points'
  return { periodWeeks, chopScoring }
}

type WizardGuillyState = { guillotinePeriodWeeks?: PeriodWeeks; guillotineTwoWeekPeriods?: boolean; guillotineRotoChops?: boolean }

/**
 * The wizard's Guilly choices: as the creator left them, else the sport's default. `periodWeeks` is the 1-4 week
 * picker; the older two-week box (`guillotineTwoWeekPeriods`) still reads as 2 when ticked and 1 when unticked.
 */
export function guillotineWizardTicks(
  sport: string | null | undefined,
  state: WizardGuillyState,
): { periodWeeks: PeriodWeeks; twoWeekPeriods: boolean; rotoChops: boolean; rotoOffered: boolean } {
  const sportDefault = guillotineSportDefaultsApply(sport)
  const rotoOffered = supportsRotoChops(sport)
  const periodWeeks: PeriodWeeks =
    chosenPeriodWeeks(state.guillotinePeriodWeeks) ??
    (state.guillotineTwoWeekPeriods === true ? 2 : state.guillotineTwoWeekPeriods === false ? 1 : sportDefault ? 2 : 1)
  return {
    periodWeeks,
    twoWeekPeriods: periodWeeks === 2,
    rotoChops: rotoOffered && (state.guillotineRotoChops ?? sportDefault),
    rotoOffered,
  }
}

/**
 * What the wizard sends for those boxes. A ticked box is always sent; an unticked one is sent only where the sport
 * defaults it on (MLB), as the explicit opt-out the server needs — so every other sport's body is unchanged.
 */
export function guillotineWizardConceptSetup(
  sport: string | null | undefined,
  state: WizardGuillyState,
): { guillotinePeriodWeeks?: PeriodWeeks; guillotineChopScoring?: ChopScoring } {
  const ticks = guillotineWizardTicks(sport, state)
  const sportDefault = guillotineSportDefaultsApply(sport)
  const out: { guillotinePeriodWeeks?: PeriodWeeks; guillotineChopScoring?: ChopScoring } = {}
  if (ticks.periodWeeks > 1) out.guillotinePeriodWeeks = ticks.periodWeeks
  else if (sportDefault) out.guillotinePeriodWeeks = 1
  if (ticks.rotoOffered) {
    if (ticks.rotoChops) out.guillotineChopScoring = 'roto'
    else if (sportDefault) out.guillotineChopScoring = 'points'
  }
  return out
}
