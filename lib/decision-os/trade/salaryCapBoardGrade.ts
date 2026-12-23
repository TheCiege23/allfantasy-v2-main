/**
 * A salary-cap deal in a sport priced on a projection board (NBA, NHL, MLB, soccer, college): the five-season grade
 * with this league's contracts counted on top (`./leagueCosts.ts`). PURE.
 *
 * Before 2026-12-22 every one of these deals was refused, because the only cap model read NFL auction values. The rule
 * is the same in every sport: a salary against what this league pays for that much player.
 */
import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import { gradeWithContracts, type Contract } from './leagueCosts'
import { keeperCostFor } from './sportPointsKeeper'
import { indexBoard, resolveBoardPlayer, type BoardPlayer } from './sportPointsValue'
import type { TradeGradeView } from './tradeGrade'

export function gradeSalaryCapBoardDeal(view: TradeGradeView, args: {
  /** What the deal carries, give then get: the order of the grade's own lines. */
  assets: readonly TradeAssetInput[]
  board: readonly BoardPlayer[]
  rosterIndex?: ReadonlyMap<string, BoardPlayer>
  contracts: ReadonlyMap<string, Contract>
  /** `boardDynastyValues`, read only when there is a contract to measure. */
  values: () => ReadonlyMap<string, number>
  season: number
}): TradeGradeView {
  if (!view.graded) return view
  const index = indexBoard(args.board)
  const deals = args.assets.map((asset) => {
    if (asset.kind !== 'player') return undefined
    const found = resolveBoardPlayer(asset, args.board, index, args.rosterIndex)
    return found.ok ? keeperCostFor(args.contracts, asset, found.player) : null
  })
  const values = args.contracts.size > 0 && deals.length === view.lines.length ? args.values() : new Map<string, number>()
  return gradeWithContracts(view, {
    contracts: args.contracts, season: args.season, valueOf: (id) => values.get(id),
    deals: deals.length === view.lines.length ? deals : view.lines.map(() => null),
  })
}
