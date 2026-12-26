/**
 * Position limits on the create form (lib/league/positionLimits.ts). Off unless the commissioner sets one. The choices
 * come from the roster the new league will save, so they are the ones League Settings offers once it exists.
 */
import { normalizeConceptToFormat } from '@/lib/league-creation/canonical/normalizeConcept'
import { newLeagueRosterSettings } from '@/lib/league-creation/newLeagueRoster'
import { parsePositionLimits, type PositionLimits } from '@/lib/league/positionLimits'
import {
  positionLimitChoices,
  positionLimitDrafts,
  positionLimitsProblem,
  positionLimitsProblemMessage,
  type PositionLimitChoice,
  type PositionLimitDrafts,
} from '@/lib/league/positionLimitsFit'
import { getEffectiveLeagueType, type CreateLeagueV2State } from './state'

export type CreatePositionLimits = {
  choices: PositionLimitChoice[]
  spots: number
  /** What the league starts with: the limits picked, minus any for a position this lineup does not use. */
  limits: PositionLimits
  drafts: PositionLimitDrafts
  /** Why a team could not be built inside them, or null. */
  problem: string | null
}

/** Null when the form offers none: no format picked yet, or a tournament, which is made on its own screen. */
export function createPositionLimits(state: CreateLeagueV2State): CreatePositionLimits | null {
  const formatId = normalizeConceptToFormat(getEffectiveLeagueType(state))?.formatId
  if (!formatId || formatId === 'tournament') return null
  const { benchCount, irCount, taxiSlotCount: taxiSlots, devyRoundsEnabled } = state.dynasty ?? {}
  // The same choices submit.ts sends; only a dynasty roster reads them.
  const conceptSetup = { benchCount, irCount, taxiSlots, pirate: { baseFormat: state.pirateBaseFormat ?? 'redraft' } }
  const settings = newLeagueRosterSettings({ sport: state.sport, formatId, idp: state.idpSelected, conceptSetup, scoringPreset: state.scoringPresetId })
  if (!settings) return null
  const { choices, spots } = positionLimitChoices(state.sport, settings)
  const offered = new Set(choices.map((choice) => choice.position))
  const picked = parsePositionLimits(state.sport, state.positionLimits) ?? {}
  const limits = Object.fromEntries(Object.entries(picked).filter(([position]) => offered.has(position)))
  const problem = positionLimitsProblem(state.sport, settings, limits)
  return {
    choices,
    spots,
    limits,
    drafts: positionLimitDrafts(formatId, { devyRoundsEnabled: state.sport === 'NFL' && devyRoundsEnabled }),
    problem: problem ? positionLimitsProblemMessage(problem) : null,
  }
}
