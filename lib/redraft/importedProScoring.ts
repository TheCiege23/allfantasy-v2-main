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
 * Sleeper is not covered: its basketball rules use Sleeper's stat names, which nothing here reads yet.
 */
import { weeklyFormat } from '@/lib/core-app/weeklyCapabilities'
import { readImportedPointsWeights } from '@/lib/decision-os/trade/importedPointsScoring'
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
