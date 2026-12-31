import { getFantasyCalcValuesDbFirst } from '@/lib/fantasycalc-db'
import { fantasyCalcSettingsForChart } from '@/lib/fantasycalc-profile-capture'
import { FANTASYCALC_CHART_MAX_AGE_MS } from '@/lib/fantasycalc-refresh-rule'
import { pricesOnDynastyChart } from '@/lib/core-app/valueBook'
import { marketContextFor } from '@/lib/trade-intel/marketContext'
import { valuePositionsAgree } from '@/lib/league-values/playerValueIdentity'

/**
 * The chart price the trade grade falls back to for a player with too few recent AllFantasy trades
 * (`baseChartPrice.ts`), for the trade screens that list players before a grade is asked for — so the roster
 * list, the search box and the grade show one number for him.
 */
type ChartRow = { player?: { sleeperId?: string | null; position?: string | null } | null; value?: number | null }
type BaseChartLookup = (sleeperId: string | null | undefined, position: string | null | undefined) => number | null

/** PURE. By Sleeper id, and only when the chart row plays the same position. Null: the chart does not list him. */
export function baseChartLookup(rows: Iterable<ChartRow>): BaseChartLookup {
  const byId = new Map<string, ChartRow>()
  for (const row of rows) if (row?.player?.sleeperId) byId.set(row.player.sleeperId, row)
  return (sleeperId, position) => {
    const row = sleeperId ? byId.get(sleeperId) : undefined
    return row && typeof row.value === 'number' && row.value > 0 && valuePositionsAgree(position, row.player?.position) ? row.value : null
  }
}

/** The chart settings this league's trades are priced on. */
export function leagueChartSettings(league: { settings: unknown; leagueType?: string | null; leagueSize?: number | null }) {
  const leagueSize = Number(league.leagueSize) || 12
  const { variant, scoring } = marketContextFor(league.settings, league.leagueType ?? null, leagueSize)
  return fantasyCalcSettingsForChart({
    chartIsDynasty: pricesOnDynastyChart(variant),
    isSuperFlex: variant.superflex,
    leagueSize,
    pprNfl: scoring.format === 'ppr' ? 1 : scoring.format === 'half_ppr' ? 0.5 : 0,
  })
}

/** This league's own chart as a lookup. A chart that will not load prices nobody. */
export async function loadLeagueBaseChart(league: Parameters<typeof leagueChartSettings>[0]): Promise<BaseChartLookup> {
  const rows = await getFantasyCalcValuesDbFirst(leagueChartSettings(league), { maxStaleMs: FANTASYCALC_CHART_MAX_AGE_MS }).catch(() => null)
  return baseChartLookup(rows ?? [])
}
