import { roundCostOnChart } from '@/lib/keeper/roundCostOnChart'
import { MLB_REGULAR_SEASON_GAMES } from './mlbTeamGame'
import { replacementForBoardPlayer, type BoardPlayer, type PointsGradedSport, type SportPointsContext } from './sportPointsValue'

/**
 * The keeper option for a KEEPER league in a points sport — NBA, NHL, MLB, college basketball, soccer (owner, 2026-11-30,
 * keeper list item 1). Before this every such deal was refused ("this grade counts this season only"), so the one real
 * NBA keeper league got no grade at all, while NFL keeper deals were graded with the option below.
 *
 * THE NFL RULE, ON THIS SPORT'S OWN SCALE (`footballTradeFormatGrade.ts`): this season's value, plus a ONE-season keeper
 * option worth 85% of the player's positive surplus over what keeping him costs. Here every number is points over
 * replacement, the unit the points grade already prices in:
 *
 *   next season   max(0, perGame − replacement) × the sport's full regular season (team games)
 *   cost          the same full-season value of the player at that round's MIDDLE overall pick, on this league's board
 *                 ranked by full-season value — what that pick buys in a full re-draft (`roundCostOnChart`, the NFL rule)
 *   option        85% × max(0, next season − cost); a free keeper costs nothing; an ineligible one has no option
 *
 * ⚠ What it does NOT know, said rather than guessed: next season's projection (this season's rate is carried), age, and
 * any keeper beyond one more season. It is the NFL grade's own simplification.
 *
 * AN AUCTION LEAGUE keeps at a price, not a round: last season's price plus the league's own raise. A dollar is worth
 * the full-season value this league's open auction buys got for one (`dollarValue`).
 *
 * A missing cost is never read as free. `./keeperDeal.ts` decides what it does to the deal: nothing when the letter is
 * the same whatever the cost is, otherwise keeper value is left out for both teams and the grade names him.
 */
export const KEEPER_OPTION_SHARE = 0.85

/** Team games in one regular season, per sport: the full-season multiplier. */
export const FULL_SEASON_TEAM_GAMES: Record<PointsGradedSport, number> = {
  NBA: 82,
  NHL: 82,
  MLB: MLB_REGULAR_SEASON_GAMES,
  // Division I men's basketball: about 31 regular-season games.
  NCAAB: 31,
  // A 20-club league plays 38 matches.
  SOCCER: 38,
}

export type KeeperCost = { eligible: boolean; round: number | null; free: boolean; /** Next season's price, in an auction league. */ price?: number }

/** An auction league's own terms: what a kept player's price goes up by, and what everyone else was bought for. */
export type KeeperAuction = { season: number; raise: number; openBuys: ReadonlyArray<{ playerId: string; price: number }> }

export type PointsKeeperCosts =
  | { ok: true; byId: ReadonlyMap<string, KeeperCost>; source: 'sleeper_measured' | 'native'; auction?: KeeperAuction }
  | { ok: false; reason: string }

/** Full-season points over replacement for one board player. */
export function fullSeasonValue(player: Pick<BoardPlayer, 'perGame'>, replacementPerGame: number, sport: PointsGradedSport): number {
  return Math.max(0, player.perGame - replacementPerGame) * FULL_SEASON_TEAM_GAMES[sport]
}

/** Every board player's full-season value, highest first: the chart a keeper round is priced on. */
export function keeperCostChart(ctx: Pick<SportPointsContext, 'board' | 'replacementByPosition' | 'replacementSlots' | 'sport'>): number[] {
  return ctx.board
    .map((p) => {
      const replacement = replacementForBoardPlayer(ctx, p)
      return replacement ? fullSeasonValue(p, replacement.perGame, ctx.sport) : 0
    })
    .sort((a, b) => b - a)
}

/** The ids a traded player can carry in a keeper-cost record: his roster id, the asset id, every board alias. */
function candidateIds(asset: { playerId?: string | null; rosterPlayerId?: string | null }, player: BoardPlayer): string[] {
  const ids = [asset.rosterPlayerId, asset.playerId, player.id, player.rosterAlias, ...player.aliases]
  return [...new Set(ids.map((id) => String(id ?? '').trim().replace(/^sleeper:/, '')).filter(Boolean))]
}

/** Full-season value one auction dollar bought from this league's open buys. 0 when none of them can be priced. */
export function dollarValue(ctx: Pick<SportPointsContext, 'board' | 'replacementByPosition' | 'replacementSlots' | 'sport'>, auction: KeeperAuction): number {
  const spent = auction.openBuys.reduce((sum, b) => sum + b.price, 0)
  const byId = new Map(ctx.board.flatMap((p) => candidateIds({}, p).map((id) => [id, p] as const)))
  const bought = auction.openBuys.reduce((sum, b) => {
    const player = byId.get(b.playerId)
    const replacement = player && replacementForBoardPlayer(ctx, player)
    return sum + (player && replacement ? fullSeasonValue(player, replacement.perGame, ctx.sport) : 0)
  }, 0)
  return spent > 0 ? bought / spent : 0
}

/** His one record on file (a keeper cost, a contract): exactly one of his ids must name it, or it is not his. */
export function keeperCostFor<T>(
  costs: ReadonlyMap<string, T>,
  asset: { playerId?: string | null; rosterPlayerId?: string | null },
  player: BoardPlayer,
): T | null {
  const hits = candidateIds(asset, player).filter((id) => costs.has(id))
  const distinct = new Set(hits.map((id) => costs.get(id)))
  return distinct.size === 1 ? costs.get(hits[0]!)! : null
}

/**
 * One traded player's keeper option, or why it cannot be priced. `chart` is `keeperCostChart(ctx)`, computed once per
 * deal; `replacementPerGame` is the one the grade priced him against.
 */
export function keeperOptionValue(args: {
  asset: { playerId?: string | null; rosterPlayerId?: string | null }
  player: BoardPlayer
  replacementPerGame: number
  ctx: Pick<SportPointsContext, 'sport' | 'teams'>
  costs: ReadonlyMap<string, KeeperCost>
  chart: readonly number[]
  /** `dollarValue` for an auction league. */
  perDollar?: number
}): { ok: true; value: number } | { ok: false; reason: string } {
  const cost = keeperCostFor(args.costs, args.asset, args.player)
  if (!cost) return { ok: false, reason: `A verified keeper cost is missing for ${args.player.name}.` }
  if (!cost.eligible) return { ok: true, value: 0 }
  const next = fullSeasonValue(args.player, args.replacementPerGame, args.ctx.sport)
  const costValue = cost.free ? 0
    : cost.price != null ? (args.perDollar ? cost.price * args.perDollar : null)
      // A round past the last player on the board buys nobody above the wire: it costs nothing to give up.
      : cost.round != null && cost.round >= 1 && args.ctx.teams >= 2 ? roundCostOnChart(cost.round, args.ctx.teams, args.chart) ?? 0 : null
  if (costValue == null) return { ok: false, reason: `${args.player.name}’s keeper round cannot be placed on this league’s board.` }
  return { ok: true, value: KEEPER_OPTION_SHARE * Math.max(0, next - costValue) }
}

/** The most the right to keep him could add: his next season, kept for free. */
export function mostKeeperValue(player: Pick<BoardPlayer, 'perGame'>, replacementPerGame: number, sport: PointsGradedSport): number {
  return KEEPER_OPTION_SHARE * fullSeasonValue(player, replacementPerGame, sport)
}

export const keeperPriceBasis = (auction: KeeperAuction) =>
  ` Plus a one-season keeper option: 85% of his full-season points over replacement above what his keeper price buys. This league keeps players at last season’s price plus $${auction.raise} (from its own ${auction.season} auction).`

export const KEEPER_OPTION_BASIS =
  ' Plus a one-season keeper option: 85% of his full-season points over replacement above what his keeper round buys (the middle pick of that round on this board).'
