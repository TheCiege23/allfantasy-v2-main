/**
 * The FAAB budget on the create form (owner, 2026-12-24: a box where the commissioner types any budget up to
 * $1,000,000, "for any league that allows FAAB").
 *
 * The form never had one, for any format: every league started on its format's default and the commissioner had to
 * find the budget in settings afterwards. The box is offered only where the new league will start on FAAB, which is
 * the server's own answer (`getWaiverDefaults` for the format it will create), so it is never shown for a league
 * whose budget nothing would read: an NBA Best Ball league starts on rolling waivers, a Zombie league on first come.
 *
 * The state holds what was TYPED, not a number, so a half-typed or oversized budget blocks the form beside the box
 * instead of quietly becoming the last number that happened to parse. Nothing typed = the format's default.
 */
import { getWaiverDefaults } from '@/lib/sport-defaults/SportDefaultsRegistry'
import { normalizeConceptToFormat } from '@/lib/league-creation/canonical/normalizeConcept'
import { SG_DEFAULT_FAAB_BUDGET } from '@/lib/survivor-guillotine/config'
import { DEFAULT_FAAB_BUDGET, readFaabBudget, type FaabBudgetProblem } from '@/lib/waiver-wire/faabBudgetLimit'
import {
  getEffectiveLeagueType,
  isKingOfTheHillSelected,
  resolveBestBallSetupForWizard,
  type CreateLeagueV2State,
} from './state'

/** A new league that bids starts with at least a dollar to bid; settings can still take it to $0 later. */
export const MIN_CREATE_FAAB_BUDGET = 1

function formatWaiverDefaults(state: CreateLeagueV2State) {
  const leagueType = getEffectiveLeagueType(state)
  const formatId = leagueType ? normalizeConceptToFormat(leagueType)?.formatId : null
  return formatId ? getWaiverDefaults(state.sport, formatId) : null
}

/** Will this league start on FAAB bidding? */
export function createLeagueStartsOnFaab(state: CreateLeagueV2State): boolean {
  const leagueType = getEffectiveLeagueType(state)
  // A tournament is made on its own screen, with its own budget per round.
  if (!leagueType || leagueType === 'tournament') return false
  // Both always bid: the crown's drops and the tribes' chops go to waivers for FAAB.
  if (isKingOfTheHillSelected(state) || leagueType === 'survivor_guillotine') return true
  if (leagueType === 'dynasty') return state.dynasty?.waiverType === 'faab'
  if (leagueType === 'best_ball' && state.bestBall && !resolveBestBallSetupForWizard(state).waiversEnabled) return false
  return formatWaiverDefaults(state)?.waiver_type === 'faab'
}

/** What the league starts with when nothing is typed. */
export function defaultCreateFaabBudget(state: CreateLeagueV2State): number {
  const leagueType = getEffectiveLeagueType(state)
  if (leagueType === 'survivor_guillotine') return SG_DEFAULT_FAAB_BUDGET
  // A rule template or an imported league can bring its own dynasty budget (lib/rule-templates/recipe.ts).
  if (leagueType === 'dynasty' && state.dynasty?.faabBudget > 0) return state.dynasty.faabBudget
  const budget = formatWaiverDefaults(state)?.FAAB_budget_default
  return typeof budget === 'number' && budget > 0 ? budget : DEFAULT_FAAB_BUDGET
}

/** The budget the league will be created with, or what is wrong with the one typed. Null = no FAAB, no box. */
export function createFaabBudget(state: CreateLeagueV2State): { ok: true; value: number } | { ok: false; problem: FaabBudgetProblem } | null {
  if (!createLeagueStartsOnFaab(state)) return null
  const typed = state.faabBudgetText?.trim()
  if (!typed) return { ok: true, value: defaultCreateFaabBudget(state) }
  return readFaabBudget(typed, MIN_CREATE_FAAB_BUDGET)
}
