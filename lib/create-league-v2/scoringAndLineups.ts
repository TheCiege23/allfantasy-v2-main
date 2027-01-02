import { findScoringPresetRule } from '@/lib/league-creation-preset/scoring-presets'
import {
  LINEUP_MODE_CREATE_LEAGUE_TYPES,
  defaultsToDailyLineups,
  lineupModesForSport,
  type LineupMode,
} from '@/lib/redraft/lineupModeSwitch'
import { getEffectiveLeagueType, isKingOfTheHillSelected, type CreateLeagueV2State } from './state'

/**
 * Two create-screen choices for the sports played every day (owner, 2027-01-02):
 *
 *   - the KIND of scoring (points, head-to-head categories, rotisserie), so roto is a choice a commissioner can see
 *     and not the fifth line of one long list;
 *   - how LINEUPS work (daily, weekly, Lock-In), which used to be fixed at creation and only changeable in settings.
 */

export type ScoringKind = 'points' | 'categories' | 'roto'

const SCORING_KINDS: readonly ScoringKind[] = ['points', 'categories', 'roto']

export function scoringModeOfPreset(presetId: string | null | undefined): 'points' | 'h2h_category' | 'roto' {
  const rule = presetId ? findScoringPresetRule(presetId) : undefined
  const mode = rule?.build({ leagueType: 'redraft', sport: 'NFL', idpSelected: false }).scoringSettings.scoringMode
  return mode === 'h2h_category' || mode === 'roto' ? mode : 'points'
}

export function scoringKindOf(presetId: string | null | undefined): ScoringKind {
  const mode = scoringModeOfPreset(presetId)
  return mode === 'h2h_category' ? 'categories' : mode
}

/** The kinds this sport and format offer, in a fixed order. One kind = nothing to choose. */
export function scoringKindsOf(presets: ReadonlyArray<{ id: string }>): ScoringKind[] {
  const found = new Set(presets.map((preset) => scoringKindOf(preset.id)))
  return SCORING_KINDS.filter((kind) => found.has(kind))
}

export type LineupChoice = {
  modes: readonly LineupMode[]
  /** What the league will be created with: the commissioner's pick, else the default the server applies. */
  mode: LineupMode
  /** True when `mode` is the commissioner's own pick, which is the only time it is sent. */
  picked: boolean
}

/**
 * The lineup choice for what is on screen, or null when there is none: a once-a-week sport, a format that keeps its
 * own default (Guilly, Survivor, King of the Hill…), or a league whose lineups set themselves.
 * The default is `defaultsToDailyLineups`, the function the server uses, so the screen never promises another one.
 */
export function lineupChoiceForWizard(state: CreateLeagueV2State): LineupChoice | null {
  const leagueType = getEffectiveLeagueType(state) ?? 'redraft'
  if (!LINEUP_MODE_CREATE_LEAGUE_TYPES.has(leagueType) || state.idpSelected || isKingOfTheHillSelected(state)) return null
  if (leagueType === 'dynasty' && state.dynastyBestBall === true) return null
  const modes = lineupModesForSport(state.sport)
  if (!modes.length) return null
  if (state.lineupMode && modes.includes(state.lineupMode)) return { modes, mode: state.lineupMode, picked: true }
  const daily = defaultsToDailyLineups({ sport: state.sport, leagueType, scoringMode: scoringModeOfPreset(state.scoringPresetId) })
  return { modes, mode: daily ? 'daily' : 'weekly', picked: false }
}
