/**
 * The scoring of a basketball, baseball or hockey league that Yahoo, ESPN or Fantrax hosts.
 *
 * 🛑 `{ sport, settings }` CANNOT SAY WHOSE SCORING IT IS. An import keeps the host's rules under the host's own key
 * (`yahoo_settings`, `espn_settings`, `fantrax_settings`), which the AllFantasy scoring stores never hold. A reader
 * that resolved scoring from the settings alone therefore got the sport's default points, and showed them as the
 * league's own — in a categories league, where nobody has a points total at all.
 *
 * So a reader that shows a member a number passes the league's `platform` as well. The native engine does not, and
 * is untouched: it scores leagues played here, whose rules are AllFantasy's.
 *
 * Sleeper basketball is the second half of this file: it names a rule it cannot count instead of refusing the league.
 */
import { weeklyFormat } from '@/lib/core-app/weeklyCapabilities'
import { readImportedPointsWeights } from '@/lib/decision-os/trade/importedPointsScoring'
import { isOfficialOnAllFantasy } from '@/lib/league/switching/switchingLeague'
import type { ScoringCategory } from '@/lib/sportConfig/types'

const HOSTS: ReadonlySet<string> = new Set(['yahoo', 'espn', 'fantrax'])
const SPORTS: ReadonlySet<string> = new Set(['NBA', 'NHL', 'MLB'])

export type HostedLeague = {
  sport: string | null
  platform?: string | null
  leagueType?: string | null
  leagueVariant?: string | null
  settings: unknown
}

const key = (value: string | null | undefined) => String(value ?? '').trim()

/** Is this a basketball, baseball or hockey league scored by the site it came from? */
export function isHostScoredProLeague(league: Pick<HostedLeague, 'sport' | 'platform'>): boolean {
  return SPORTS.has(key(league.sport).toUpperCase()) && HOSTS.has(key(league.platform).toLowerCase())
}

/** That host scores categories or rotisserie, so no player has a fantasy-points number in this league. */
export function isHostCategoryLeague(league: HostedLeague): boolean {
  return isHostScoredProLeague(league) && ['categories', 'roto'].includes(weeklyFormat(league))
}

/**
 * The host's points rules, in the scorer's own categories. Null when the league scores categories, and when it
 * weighs anything our game lines do not carry: a rule left out would price everyone who earns it too low, and
 * nothing on the screen would say so.
 */
export function hostProScoring(
  league: HostedLeague,
  known: readonly ScoringCategory[],
): { categories: ScoringCategory[]; overrides: Record<string, number> } | null {
  if (!isHostScoredProLeague(league) || isHostCategoryLeague(league)) return null
  const { weights } = readImportedPointsWeights({
    sport: key(league.sport).toUpperCase(),
    platform: key(league.platform).toLowerCase(),
    settings: league.settings,
  })
  if (!weights) return null
  const byKey = new Map(known.map((category) => [category.key, category]))
  const categories = Object.keys(weights).flatMap((stat) => byKey.get(stat) ?? [])
  return categories.length === Object.keys(weights).length ? { categories, overrides: weights } : null
}

/*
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
  // Preserve the reviewed, complete weight vector across the host change.
  if (sport === 'NBA' && (settings.nativeConversion || settings.importCarryover) && settings.sleeperNbaConversionWeights) {
    const overrides = record(settings.sleeperNbaConversionWeights) as Record<string, number>
    const categories = [...allCategories, ...IMPORTED_NBA_CATEGORIES].filter(c => Number.isFinite(overrides[c.key]))
    if (categories.length) return { categories, overrides, leftOut: [] }
  }
  if (sport !== 'NBA' || hostOf(settings, platform) !== 'sleeper') return null
  // A league that moved onto AllFantasy keeps its import stamp but is scored by AllFantasy's rules from then on.
  if (settings.nativeConversion || isOfficialOnAllFantasy(settings)) return null
  if (['categories', 'roto'].includes(weeklyFormat({ settings }))) return null
  const { weights, leftOut } = readImportedPointsWeights({ sport, platform: 'sleeper', settings })
  if (!weights) return null
  const categories = [...allCategories, ...IMPORTED_NBA_CATEGORIES].filter(({ key }) => weights[key] !== undefined)
  return { categories, overrides: weights, leftOut: leftOut ?? [] }
}

/** Only carry a rulebook when every nonzero source key has a scorer. */
export function convertibleSleeperNba(settings: unknown, categories: readonly ScoringCategory[]) {
  const result = importedProScoring('NBA', settings, categories, 'sleeper')
  if (!result || result.leftOut.length || !result.categories.length) return null
  const keys = new Set(result.categories.map(c => c.key))
  return Object.entries(result.overrides).every(([key, points]) =>
    Number.isFinite(points) && (points === 0 || keys.has(key))) ? result.overrides : null
}
