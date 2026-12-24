import { weeklyFormat } from '@/lib/core-app/weeklyCapabilities'
import { readImportedPointsWeights } from '@/lib/decision-os/trade/importedPointsScoring'
import { isOfficialOnAllFantasy } from '@/lib/league/switching/switchingLeague'
import type { ScoringCategory } from '@/lib/sportConfig/types'

/**
 * An imported pro league's own points rules as the scorer's categories (2026-12-24). A Sleeper NBA league keeps its rules in
 * `settings.scoring_settings`, which nothing here read, so 17 leagues were scored on AllFantasy's default points.
 *
 * The host's list is the whole rulebook: a stat it does not name scores zero, never AllFantasy's default.
 * Pure: the scoring runtime reaches this through `leagueScoringRules.ts`.
 */

const extra = (key: string, label: string, group: string): ScoringCategory =>
  ({ key, label, defaultPoints: 0, isToggleable: true, group, sport: 'NBA' })

/**
 * Stats only imported leagues score. Kept out of `NBA_CONFIG` on purpose: that list is what an AllFantasy league's settings
 * screen shows and what its sealed results are fingerprinted on.
 */
export const IMPORTED_NBA_CATEGORIES: readonly ScoringCategory[] = [
  extra('oreb', 'Offensive Rebounds', 'boards'),
  extra('dreb', 'Defensive Rebounds', 'boards'),
  extra('pts_40', '40+ Points Bonus', 'bonus'),
  extra('pts_50', '50+ Points Bonus', 'bonus'),
  extra('ast_15', '15+ Assists Bonus', 'bonus'),
  extra('reb_20', '20+ Rebounds Bonus', 'bonus'),
]

/** Stats earned by one game's line, with the words a left-out note uses. An average line cannot show them. */
export const NBA_GAME_BONUSES: Readonly<Record<string, string>> = {
  dbl_dbl: 'double-doubles',
  trpl_dbl: 'triple-doubles',
  quad_dbl: 'quadruple-doubles',
  pts_40: '40+ point games',
  pts_50: '50+ point games',
  ast_15: '15+ assist games',
  reb_20: '20+ rebound games',
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** `platform` wins when the caller has it; many hold only the settings, where the import stamps its source. */
function hostOf(settings: Record<string, unknown>, platform: string | null | undefined): string {
  return String(platform ?? record(settings.source_tracking).source_provider ?? '').trim().toLowerCase()
}

export function importedProScoring(
  sport: string, rawSettings: unknown, allCategories: readonly ScoringCategory[], platform?: string | null,
): { categories: ScoringCategory[]; overrides: Record<string, number>; leftOut: string[] } | null {
  const settings = record(rawSettings)
  if (sport !== 'NBA' || hostOf(settings, platform) !== 'sleeper') return null
  // A league that moved onto AllFantasy keeps its import stamp but is scored by AllFantasy's rules from then on.
  if (settings.nativeConversion || isOfficialOnAllFantasy(settings)) return null
  if (['categories', 'roto'].includes(weeklyFormat({ settings }))) return null
  const { weights, leftOut } = readImportedPointsWeights({ sport, platform: 'sleeper', settings })
  if (!weights) return null
  const categories = [...allCategories, ...IMPORTED_NBA_CATEGORIES].filter(({ key }) => weights[key] !== undefined)
  return { categories, overrides: weights, leftOut: leftOut ?? [] }
}
