import { categoryStatValue, computeCategoryValue } from './CategoryMatchupResolver'
import type { CategoryDefinition, TeamStatTotals } from './types'

/**
 * A stat line in a category league's own words: "24 PTS · 8 REB · 2 STL · .529 FG%".
 *
 * A category league has no fantasy points, so a screen that prints "31.5 pts" beside a game there is printing a
 * number the league does not use. The day-by-day lineup view and the Lock-In panel print this instead. Values come
 * from `computeCategoryValue`, the same function the matchup and the roto standings use.
 */

type LineCategory = Pick<CategoryDefinition, 'id' | 'label' | 'direction' | 'computation'>

/** One category's value as people write it: whole counts, ".283" for an average, "3.21" for ERA, WHIP or GAA. */
export function categoryValueText(value: number | null, category: LineCategory): string {
  if (value == null || !Number.isFinite(value)) return '—'
  if (category.computation.kind === 'sum') return String(Math.round(value * 10) / 10)
  if (category.computation.multiplier) return value.toFixed(2)
  const text = value.toFixed(3)
  return value < 1 ? text.replace(/^0/, '') : text
}

function hasAttempts(stats: TeamStatTotals, category: LineCategory): boolean {
  return category.computation.kind === 'sum' || categoryStatValue(stats, category.computation.denominatorStatKey) > 0
}

/**
 * The categories this line did something in, in the league's order. A zero count and a rate with no attempts are
 * left out: a hitter has no ERA, and "0 SV" on every line says nothing. Empty when the line moved no category.
 */
export function categoryStatLine(stats: TeamStatTotals, categories: readonly LineCategory[]): string {
  return categories
    .flatMap((category) => {
      if (!hasAttempts(stats, category)) return []
      const value = computeCategoryValue(stats, category as CategoryDefinition)
      if (value == null || (category.computation.kind === 'sum' && value === 0)) return []
      return [`${categoryValueText(value, category)} ${category.label}`]
    })
    .join(' · ')
}

/** The same line for a narrow screen: a value and its label never split across two rows (".529" / "FG%"). */
export function keepStatsTogether(line: string): string {
  return line.replace(/ (?!·)(?<!· )/g, '\u00a0')
}

/** Every category with its value from these totals; a rate nobody has attempted yet reads "—". */
export function categoryTotalsText(
  totals: TeamStatTotals,
  categories: readonly LineCategory[],
): Array<{ id: string; label: string; value: string }> {
  return categories.map((category) => ({
    id: category.id,
    label: category.label,
    value: hasAttempts(totals, category) ? categoryValueText(computeCategoryValue(totals, category as CategoryDefinition), category) : '—',
  }))
}
