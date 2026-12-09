/**
 * The NFL scoring a new league is seeded with, from the wizard's choices.
 *
 * Seeding is what the live scorer reads (`settings.nfl_scoring_config`, bridged to engine keys),
 * so this is where a scoring choice becomes points. Pure, so the exact store creation writes can
 * be fed straight into `buildLeagueStatScorer` in a test.
 */
import { receptionPointsForScoringPresetId } from '@/lib/league-creation-preset/scoring-presets'
import { buildFullNflScoringConfig, nflScoringPresetKeyForReceptionPoints, type NflScoringPresetKey } from './NflScoringPresets'

/** Wizard presets that stand for a site's own default league scoring → that site's NFL preset. */
const PLATFORM_PRESET_FOR_SCORING_ID: Readonly<Record<string, NflScoringPresetKey>> = {
  fb_espn_ppr: 'espn_ppr',
  fb_sleeper_ppr: 'sleeper_default',
}

/** The TE-premium amounts offered as one-tap choices: extra points per tight-end catch. */
export const TE_PREMIUM_POINT_OPTIONS = [0.25, 0.5, 0.75, 1, 1.5, 2] as const

/**
 * The sports a new league can choose TE premium for: the two football sports. NCAAF scoring has its
 * own TE reception bonus rule (lib/ncaaf-scoring, `te_premium`), which lib/redraft/leagueScoringRules.ts
 * scores for NCAAF; until 2026-11-28 the create form offered TE premium to NFL only.
 */
export function sportOffersTePremium(sport: string | null | undefined): boolean {
  const s = String(sport ?? '').toUpperCase()
  return s === 'NFL' || s === 'NCAAF'
}

/** A custom amount can be any decimal above 0, up to this cap. */
export const TE_PREMIUM_MAX_POINTS = 5

/** Two decimal places is the finest a per-catch bonus is ever displayed or scored at. */
export function normalizeTePremiumPoints(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const rounded = Math.round(value * 100) / 100
  return rounded > 0 && rounded <= TE_PREMIUM_MAX_POINTS ? rounded : null
}

export function isValidTePremiumPoints(value: unknown): value is number {
  return normalizeTePremiumPoints(value) === value
}

export type NflScoringSeed = {
  presetKey: NflScoringPresetKey
  rules: Record<string, number>
  /** Turns on the engine's TE_PREMIUM toggle — without it a `te_premium` rule is never scored. */
  enableTEPremium: boolean
}

export function nflScoringSeedForCreate(input: {
  scoringPresetId: string | null | undefined
  tePremiumPoints?: unknown
  zombieBetaDefaults?: boolean
}): NflScoringSeed {
  const platform = input.scoringPresetId ? PLATFORM_PRESET_FOR_SCORING_ID[input.scoringPresetId] : undefined
  const presetKey = platform ?? nflScoringPresetKeyForReceptionPoints(receptionPointsForScoringPresetId(input.scoringPresetId))
  const rules = buildFullNflScoringConfig(presetKey)
  const beta = input.zombieBetaDefaults && (!input.scoringPresetId || input.scoringPresetId === 'fb_half_ppr')
  if (beta) Object.assign(rules, {
    passing_td: 4, passing_2pt: 2, passing_yards: 0.04, interception_thrown: -2,
    rushing_td: 6, rushing_2pt: 2, rushing_yards: 0.1,
    reception: 0.5, receiving_td: 6, receiving_2pt: 2, receiving_yards: 0.1,
    fumble: -1, fumble_lost: -1,
  })
  const tePremium = isValidTePremiumPoints(input.tePremiumPoints) ? input.tePremiumPoints : beta ? 0.5 : null
  if (tePremium !== null) rules.te_premium = tePremium
  return { presetKey, rules, enableTEPremium: tePremium !== null }
}
