/**
 * What keeping each player is worth in one trade, when a cost may be missing. PURE, and shared by every sport's
 * keeper grade (`./footballTradeFormatGrade.ts`, `./sportPointsValue.ts`).
 *
 * 🛑 ONE UNKNOWN KEEPER COST USED TO CANCEL THE WHOLE GRADE (trade engine audit, 2026-12-21). A waiver pickup has no
 * draft round on file, so any deal holding one had no letter. Dropping only HIS keeper value would be worse: two
 * identical players would read 7,000 against 4,000 because our record of one is missing. So the letter is taken twice,
 * with the unknown players worth the least and the most they could be to keep:
 *
 *   both letters agree   his cost does not matter to this deal; the known costs count and he adds nothing
 *   they differ          nobody's keeper value counts, and the grade says whose cost is missing
 */
import { projectedLetterFor, signedGapPct } from '@/lib/trade-intel/gradeScale'
import { nameList } from '@/lib/trade-value/baseChartPrice'

export type KeeperDealItem = {
  side: 'give' | 'get'
  name: string
  /** His value whoever keeps him: this season's part. */
  base: number
  /** What the right to keep him adds. Null: his cost is not on file. A pick or FAAB has nothing to keep: 0. */
  option: number | null
  /** The most that right could add, as if keeping him were free. */
  most: number
  /** His value when no keeper cost counts in this deal. */
  plain: number
  /** What keeping him costs, in words (`keeperCostText`). Null when it is not on file or there is nothing to keep. */
  cost?: string | null
}

export type SettledKeeperDeal = {
  values: number[]
  /** `counted`: every cost was on file. `no_difference`: one was not, and the letter is the same either way. */
  mode: 'counted' | 'no_difference' | 'not_counted'
  missing: string[]
}

export function settleKeeperDeal(items: readonly KeeperDealItem[]): SettledKeeperDeal {
  const missing = items.filter((i) => i.option == null).map((i) => i.name)
  const known = items.map((i) => i.base + (i.option ?? 0))
  if (missing.length === 0) return { values: known, mode: 'counted', missing }

  const letterWith = (most: 'give' | 'get') => {
    const total = (side: 'give' | 'get') =>
      Math.max(0.01, items.reduce((sum, i) => sum + (i.side !== side ? 0 : i.base + (i.option ?? (side === most ? i.most : 0))), 0))
    return projectedLetterFor({ percentDiff: signedGapPct(total('give'), total('get')), hasSignal: true })
  }
  return letterWith('give') === letterWith('get')
    ? { values: known, mode: 'no_difference', missing }
    : { values: items.map((i) => i.plain), mode: 'not_counted', missing }
}

/** One player's cost to keep, as the league charges it. */
export function keeperCostText(cost: { eligible: boolean; free: boolean; round?: number | null; price?: number | null } | null | undefined): string | null {
  if (!cost) return null
  if (!cost.eligible) return 'can’t be kept'
  if (cost.free) return 'free'
  if (cost.price != null) return `$${Math.round(cost.price)}`
  return cost.round != null ? `round ${cost.round}` : null
}

/** The costs themselves, by name: "Cost to keep: Ana Uno, round 9; Beto Dos, $25." Empty when none is on file. */
export function keeperCostsNote(items: ReadonlyArray<Pick<KeeperDealItem, 'name' | 'cost'>>): string {
  const known = items.flatMap((i) => (i.cost ? [`${i.name}, ${i.cost}`] : []))
  return known.length ? ` Cost to keep: ${known.join('; ')}.` : ''
}

/** The sentence a grade carries when a keeper cost is missing. Empty when every cost was on file. */
export function keeperGapNote(settled: Pick<SettledKeeperDeal, 'mode' | 'missing'>): string {
  if (settled.mode === 'counted' || settled.missing.length === 0) return ''
  const who = nameList(settled.missing)
  return settled.mode === 'no_difference'
    ? ` The cost to keep ${who} is not on file, and the letter is the same whatever it is.`
    : ` The cost to keep ${who} is not on file, so keeper value is left out for both teams.`
}
