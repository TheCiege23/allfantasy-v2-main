/**
 * Roto chops: a Guilly league in a many-games-a-week sport (NBA, MLB, NHL) can decide each chop by
 * ROTISSERIE over the period instead of fantasy points (owner, 2026-12-02).
 *
 * Each period, the surviving teams' category totals for that period are ranked category by category
 * (`rankRotisserieTeams`: best gets N points, worst 1, ties share), and the team with the LOWEST roto total
 * is chopped. That total is what the chop stores as `periodPoints`, so the engine, the tiebreak and every
 * screen keep working on one number per team. A two-week period adds both weeks' stats before ranking,
 * which is what makes roto fair in MLB: a rainout week is diluted, not decisive.
 *
 * ⚠ IT IS A CHOP RULE, NOT THE LEAGUE'S SCORING TYPE. `settings.scoring_mode = 'roto'` switches a league
 * to the season-long roto pipeline (lib/redraft/scoringEngine.ts recalculateMatchupsForSeasonWeek), which
 * writes zero points and ranks standings by season roto — the wrong thing for a league that eliminates.
 * So the league keeps scoring fantasy points (bench points and the danger meter still read them) and only
 * the chop reads categories. Stored as `settings.guillotine_chop_scoring = 'roto'` (absent = points) and
 * `settings.guillotine_roto_preset` (absent = the sport's standard roto set). Fixed once a chop has happened.
 *
 * Pure.
 */
import { rankRotisserieTeams, type CategoryDefinition, type TeamStatTotals } from '@/lib/category-scoring'
import { scoringTypesForSport } from '@/lib/category-scoring/leagueScoringType'

export const CHOP_SCORING_KEY = 'guillotine_chop_scoring'
export const ROTO_PRESET_KEY = 'guillotine_roto_preset'

export type ChopScoring = 'points' | 'roto'

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

/** The category sets roto chops may use in this sport, in display order. Empty = roto chops unavailable. */
export function rotoChopPresetsForSport(sport: string | null | undefined): string[] {
  const types = scoringTypesForSport(sport)
  if (!types.modes.includes('roto')) return []
  const all = Object.keys(types.presets)
  return types.rotoPresets ? all.filter((p) => types.rotoPresets!.includes(p)) : all
}

export function supportsRotoChops(sport: string | null | undefined): boolean {
  return rotoChopPresetsForSport(sport).length > 0
}

export function readChopScoring(settings: unknown): ChopScoring {
  return asRecord(settings)[CHOP_SCORING_KEY] === 'roto' ? 'roto' : 'points'
}

/** The preset id roto chops rank by: the stored one when the sport allows it, else the sport's first. */
export function readRotoChopPreset(settings: unknown, sport: string | null | undefined): string | null {
  const allowed = rotoChopPresetsForSport(sport)
  const stored = asRecord(settings)[ROTO_PRESET_KEY]
  if (typeof stored === 'string' && allowed.includes(stored)) return stored
  return allowed[0] ?? null
}

/**
 * The categories this league's chops rank by, or null when its chops are decided by points. A league set to
 * roto in a sport with no category engine falls back to points rather than chop on nothing.
 */
export function rotoChopCategories(settings: unknown, sport: string | null | undefined): readonly CategoryDefinition[] | null {
  if (readChopScoring(settings) !== 'roto') return null
  const preset = readRotoChopPreset(settings, sport)
  if (!preset) return null
  return scoringTypesForSport(sport).presets[preset] ?? null
}

/** The categories' short labels, for the rules page and the chop screen ("PTS · REB · AST …"). */
export function rotoChopCategoryLabels(settings: unknown, sport: string | null | undefined): string[] {
  return (rotoChopCategories(settings, sport) ?? []).map((c) => c.label)
}

export type RotoChopRow = { total: number; categories: Record<string, { value: number | null; points: number }> }

/**
 * Each surviving team's roto total for the period. Only the teams passed in are ranked: a chopped team's
 * stats never move anyone's points. Totals are rounded to two places, like every period score.
 */
export function rotoPeriodTotals(
  statsByRoster: ReadonlyMap<string, TeamStatTotals>,
  categories: readonly CategoryDefinition[],
): Map<string, RotoChopRow> {
  const ranked = rankRotisserieTeams(
    [...statsByRoster.entries()].map(([id, stats]) => ({ id, stats })),
    categories,
  )
  const out = new Map<string, RotoChopRow>()
  for (const [id, row] of ranked) out.set(id, { total: Math.round(row.total * 100) / 100, categories: row.categories })
  return out
}
