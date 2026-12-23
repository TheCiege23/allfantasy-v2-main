import type { TradeConsolePlayerLine } from '@/lib/trade-value-console/types'

/**
 * A player in a saved NFL league with no AllFantasy trade price, priced at the league's own market chart.
 *
 * 🛑 NO ADJUSTMENT IS NOT NO PRICE (trade engine audit, 2026-12-21). An AllFantasy price IS this chart moved
 * by what managers paid, capped at ±12%, and it is published only after five recent completed trades. A player
 * below that bar had no price at all, so every trade holding one was "not graded": measured in production,
 * 65 of 189 players in superflex redraft and 129 of 398 in one-QB dynasty. The honest price for him is the
 * chart with no move. The two charts agree to within about 3% for most players at every league size from 10
 * to 16 teams (p10–p90, same day), so a chart-priced player and an AllFantasy-priced one can stand in one deal.
 *
 * Such a line says so: `dataSource` is `AF_BASE_CHART_SOURCE`, its value source stays the chart's, and the
 * grade's basis names him. It takes the same adjustments as an AllFantasy-priced line and no others — the
 * trade-market and lineup moves skip both — so two players in one deal are never measured differently.
 */
export const AF_BASE_CHART_SOURCE = 'af_base_chart'

/** A line the market chart priced, which the trade-market and lineup moves may still adjust. */
export function isAdjustableChartLine(line: Pick<TradeConsolePlayerLine, 'pricedSource' | 'dataSource' | 'unpriced'>): boolean {
  return !line.unpriced && line.pricedSource === 'fantasycalc' && line.dataSource !== AF_BASE_CHART_SOURCE
}

/** "A, B and C" — and "A, B, C and 2 more" past the limit. */
export function nameList(names: readonly string[], limit = 3): string {
  const list = [...new Set(names.map((n) => n.trim()).filter(Boolean))]
  if (list.length <= 1) return list[0] ?? ''
  if (list.length > limit + 1) return `${list.slice(0, limit).join(', ')} and ${list.length - limit} more`
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`
}

/** The sentence the grade's basis carries for them, or null when nobody was priced this way. */
export function baseChartNote(lines: ReadonlyArray<Pick<TradeConsolePlayerLine, 'name' | 'dataSource' | 'unpriced' | 'marketValue'>>): string | null {
  const names = [...new Set(lines.filter((l) => !l.unpriced && l.marketValue > 0 && l.dataSource === AF_BASE_CHART_SOURCE).map((l) => l.name))]
  if (names.length === 0) return null
  return names.length === 1
    ? `${names[0]} is at the market chart price: AllFantasy has too few recent trades to adjust it.`
    : `${nameList(names)} are at the market chart price: AllFantasy has too few recent trades to adjust them.`
}
