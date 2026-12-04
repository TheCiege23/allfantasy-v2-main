import 'server-only'

import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import type { LiveDraftBoard } from '@/lib/trade-value-console/draftBoardPickPricing'
import { loadRedraftPickBook, type RedraftPickBook } from '@/lib/league-trade-engine/redraftDraftPicks'
import { loadLiveDraftBoard } from '@/lib/live-draft-engine/draftBoardProjection'
import { draftPickBoardAsset } from '@/lib/live-draft-engine/draftPickTradeGrade'

/**
 * A redraft league's current-draft picks, as the grader's inputs (owner, 2026-12-02: "grade current-year
 * picks in redraft on the trade screens the same way" the draft room does).
 *
 * A trade screen knows such a pick only by its id (`rdp:<draftSessionId>:<round>:<originalRosterId>`). The
 * league's own pick book says which overall selection that is and which season it belongs to, and the draft's
 * board says who is still available there. With both, the pick is the draft room's own `draftPickBoardAsset`,
 * priced by `draftBoardPickPricing.ts`.
 *
 *   - a pick the book no longer lists (already made, or the draft is over)   refused, with that reason
 *   - a league whose grader does not read a draft board (outside the NFL)     the pick keeps its exact slot
 *     (`overall`) and season, which is what that sport's own pick price reads
 *   - no book at all (an imported league)                                     left as it came; the grader
 *     falls back to the middle of the round on the league's chart
 */
export async function resolveRedraftBoardPicks(
  args: { leagueId: string; give: TradeAssetInput[]; get: TradeAssetInput[]; boardPriced: boolean },
  deps: {
    loadBook?: (leagueId: string) => Promise<RedraftPickBook | null>
    loadBoard?: (args: { leagueId: string; sessionId?: string | null }) => Promise<LiveDraftBoard | null>
  } = {},
): Promise<{ give: TradeAssetInput[]; get: TradeAssetInput[]; draftBoard: LiveDraftBoard | null } | { refusal: string }> {
  const book = await (deps.loadBook ?? ((id: string) => loadRedraftPickBook(id)))(args.leagueId)
  if (!book || !book.sessionId) return { give: args.give, get: args.get, draftBoard: null }
  const teams = book.slotOrder.length
  const refusals: string[] = []
  const resolve = (asset: TradeAssetInput): TradeAssetInput => {
    if (asset.kind !== 'pick' || !asset.redraftPickId) return asset
    const pick = book.picks.find((p) => p.pickId === asset.redraftPickId)
    if (!pick) {
      refusals.push(book.closed
        ? book.closedReason ?? 'This season’s draft is complete, so there are no picks left to trade. This deal is not graded as it stands.'
        : 'A draft pick in this deal has already been made, so it is a player now. Trade the player. This deal is not graded as it stands.')
      return asset
    }
    const season = pick.season ?? book.season ?? asset.year
    if (!args.boardPriced || teams < 2) return { ...asset, year: season, round: pick.round, overall: pick.overall }
    return {
      ...draftPickBoardAsset({ season, round: pick.round, overall: pick.overall, slot: pick.slot, teamCount: teams }),
      redraftPickId: asset.redraftPickId,
    }
  }
  const give = args.give.map(resolve)
  const get = args.get.map(resolve)
  if (refusals.length > 0) return { refusal: refusals[0]! }
  const draftBoard = args.boardPriced
    ? await (deps.loadBoard ?? loadLiveDraftBoard)({ leagueId: args.leagueId, sessionId: book.sessionId }).catch(() => null)
    : null
  return { give, get, draftBoard }
}
