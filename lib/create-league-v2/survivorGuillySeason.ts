import { isSGCreateSport, SG_CREATE_TRIBE_COUNTS, sgHandsOffFit, type SGHandsOffFit } from '@/lib/survivor-guillotine/createFit'
import { toUtc } from '@/lib/timezone'
import type { CreateLeagueV2State } from './state'

type SeasonState = Pick<CreateLeagueV2State, 'sport' | 'teamCount' | 'survivorGuillotineTribeCount' | 'survivorGuillotineRunBy' |
  'draftScheduleLater' | 'draftDate' | 'draftTime' | 'timezone'>

export type SurvivorGuillySeason = {
  /** Can AllFantasy run this season? Null reason = yes. */
  unavailable: SGHandsOffFit['reason']
  handsOff: boolean
  tribeOptions: readonly number[]
  tribeCount: number
}

/**
 * The Survivor Guilly season the create screen shows and sends, from one place so they cannot differ. AllFantasy runs
 * it unless the commissioner chose to, or the season cannot be planned (no dates yet, a size with no equal tribes, too
 * few weeks left).
 */
export function survivorGuillySeasonForWizard(state: SeasonState, now = new Date()): SurvivorGuillySeason {
  const wanted = state.survivorGuillotineTribeCount ?? 2
  const fit: SGHandsOffFit = isSGCreateSport(state.sport)
    ? sgHandsOffFit({ sport: state.sport, teamCount: state.teamCount, draftAt: draftInstant(state), now })
    : { tribeOptions: [], reason: 'no_dates' }
  const handsOff = fit.reason === null && state.survivorGuillotineRunBy !== 'commissioner'
  const tribeOptions: readonly number[] = handsOff ? fit.tribeOptions : SG_CREATE_TRIBE_COUNTS
  return { unavailable: fit.reason, handsOff, tribeOptions, tribeCount: tribeOptions.includes(wanted) ? wanted : tribeOptions[0]! }
}

/** The draft the wizard has scheduled, read as the server reads it, or undefined when it comes later. */
function draftInstant(state: SeasonState): Date | undefined {
  const date = state.draftDate?.trim()
  const time = state.draftTime?.trim()
  if (state.draftScheduleLater === true || !date || !time) return undefined
  const at = toUtc(date, time, state.timezone || 'America/New_York')
  return Number.isFinite(at?.getTime?.() ?? NaN) ? at : undefined
}
