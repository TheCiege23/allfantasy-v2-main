/**
 * How much of an NFL dynasty price is this season's, so contending or rebuilding can weigh it (`./teamWindow.ts`).
 *
 * The other sports know this from their own arithmetic (`playerDynastySplit`). The NFL prices on a market chart, one
 * number a player, but every row also carries his one-season price (`redraftValue`). The two are on different scales,
 * so the one-season price is first scaled until the whole chart's share of this season is what it should be: this
 * season's remaining weeks against the four later seasons, each worth 85% of the one before, the same horizon and
 * discount the other sports use. A veteran back whose one-season price is three times his dynasty price then reads as
 * mostly this season, and a rookie as mostly later.
 *
 * PURE.
 */
import { DYNASTY_SEASONS, FUTURE_DISCOUNT } from './sportDynastyValue'

/** The later seasons' weight against one full season of now. */
const LATER_SEASONS = Array.from({ length: DYNASTY_SEASONS - 1 }, (_, y) => FUTURE_DISCOUNT ** (y + 1)).reduce((a, b) => a + b, 0)

type ChartRow = { value: number; redraftValue: number; player: { sleeperId: string | null; position: string } }

export type NowShareLine = { kind: 'player' | 'pick' | 'faab' | 'prospect'; sleeperId: string | null }

/**
 * One share per line, 0 to 1. Null for a player the chart does not list (a defender, a kicker): his split is not
 * known, and the grade then leaves the standings out rather than weigh one side of the deal.
 */
export function nflNowShares(args: {
  chart: readonly ChartRow[]
  lines: readonly NowShareLine[]
  /** How much of the fantasy season is left, 0 to 1. */
  seasonLeft: number | null
}): Array<number | null> {
  const { seasonLeft } = args
  const unknown = () => args.lines.map(() => null)
  if (seasonLeft == null || !Number.isFinite(seasonLeft)) return unknown()
  let dynasty = 0
  let oneSeason = 0
  const rows = new Map<string, ChartRow>()
  for (const row of args.chart) {
    if (row.player.position === 'PICK' || !(row.value > 0)) continue
    dynasty += row.value
    oneSeason += Math.max(0, row.redraftValue || 0)
    if (row.player.sleeperId) rows.set(row.player.sleeperId, row)
  }
  if (!(oneSeason > 0)) return unknown()
  const left = Math.min(1, Math.max(0, seasonLeft))
  const scale = (left / (left + LATER_SEASONS)) * (dynasty / oneSeason)
  return args.lines.map((line) => {
    if (line.kind === 'faab') return 1
    if (line.kind !== 'player') return 0
    const row = line.sleeperId ? rows.get(line.sleeperId) : undefined
    return row ? Math.min(1, Math.max(0, (Math.max(0, row.redraftValue || 0) / row.value) * scale)) : null
  })
}
