import type { BoardPlayer } from './sportPointsValue'

/**
 * A CALLED-UP prospect is valued as the pro he now is (owner, 2026-11-30, dynasty list: "trade values after a call-up").
 *
 * 🛑 THE GAP. A native dynasty roster keeps a drafted prospect under his prospect id — `fantrax:<id>` (MLB/NHL) or
 * `apifootball:<id>` (SOCCER academy youth) — after he reaches the pros. Scoring follows him through
 * `bridgeRosterIdsToGameLogIds` (the weekly Fantrax link / the soccer youth link map), so he earns points and shows
 * "Called up!". But the trade board is keyed by `PlayerIdentityMap.id` and the league's roster index answers only to
 * that id and its roster alias, so `fantrax:X` never matched: a man already scoring was graded by his rookie-draft slot,
 * or withheld as "a prospect", while the same man on another roster under his pro id was priced normally.
 *
 * THE FIX, here. The trade context asks the SAME bridge scoring uses which board player each rostered prospect id now
 * is, and adds `prospectId → that player` to the roster index. One translation for points, the flag and the price, so
 * they cannot disagree. Pure; the loader is the caller's.
 *
 *  - only a TRANSLATED id counts: the bridge also maps every id to itself (`rosterIdFor(x) === x`), and that is not a link;
 *  - an id the index already answers is left alone;
 *  - a link to a man not on the board adds nothing (he has no projection — the old outcome, honestly).
 */
export const CALLED_UP_PROSPECT_ID = /^(fantrax|apifootball):./

export function prospectIdsOnRosters(rosteredIds: Iterable<string>): string[] {
  return [...new Set([...rosteredIds].filter((id) => CALLED_UP_PROSPECT_ID.test(id)))]
}

export function withCalledUpProspects(
  rosterIndex: ReadonlyMap<string, BoardPlayer>,
  board: readonly BoardPlayer[],
  bridge: { gameLogIds: readonly string[]; rosterIdFor: (gameLogId: string) => string | undefined },
): { index: Map<string, BoardPlayer>; added: number } {
  const index = new Map(rosterIndex)
  const byId = new Map(board.map((p) => [p.id, p]))
  let added = 0
  for (const gameLogId of bridge.gameLogIds) {
    const rosterId = bridge.rosterIdFor(gameLogId)
    if (!rosterId || rosterId === gameLogId || !CALLED_UP_PROSPECT_ID.test(rosterId) || index.has(rosterId)) continue
    const player = byId.get(gameLogId)
    if (!player) continue
    index.set(rosterId, player)
    added += 1
  }
  return { index, added }
}
