/**
 * What a keeper round buys in a league: the value of the player at that round's MIDDLE overall pick, on a chart of
 * player values sorted highest first. PURE — moved out of `tradeKeeperCosts.ts` (server-only) on 2026-11-30 so the
 * points-sport keeper option (`lib/decision-os/trade/sportPointsKeeper.ts`) prices a round by the one same rule.
 */
export function roundCostOnChart(round: number, teams: number, chartDesc: readonly number[]): number | null {
  if (!(round >= 1) || !(teams >= 2)) return null
  const overall = Math.round((round - 1) * teams + (teams + 1) / 2)
  const v = chartDesc[overall - 1]
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}
