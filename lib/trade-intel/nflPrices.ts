/**
 * May this sport be priced on the NFL market chart (FantasyCalc, `getMarketValues`, `PlayerValueSnapshot`)?
 *
 * 🛑 THE CHART IS NFL, KEYED BY SLEEPER ID, AND SLEEPER REUSES ITS NUMBERS ACROSS SPORTS. Read for an NBA
 * player it answers with the football player who shares his number: on 2026-12-31 Anthony Edwards (2133)
 * showed Davante Adams's price, and 20 NBA ids matched a priced NFL player. Ask this before any read by
 * Sleeper id. A row with no sport is an NFL row, as everywhere else in this app.
 */
export function usesNflPrices(sport: string | null | undefined): boolean {
  return (String(sport ?? '').trim().toUpperCase() || 'NFL') === 'NFL'
}
