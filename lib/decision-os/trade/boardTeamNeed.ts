/**
 * What each asset is worth to one roster in the sports and formats priced from a player board: NBA, NHL, MLB,
 * college, soccer, and every guillotine and zombie league.
 *
 * The NFL chart's rule counts bodies against slots, which cannot see need here: a 13-man NBA roster never has an
 * empty slot, and PG/SG players fill four of them. So need is read off the lineup itself. The roster's best lineup
 * is filled with and without the player; the share of his value over the wire that actually reaches the lineup is
 * his use:
 *   he starts in place of someone no better than a free agent   use 1   +15%   the NFL premium's cap
 *   he starts over a player nearly as good                      in between
 *   he would sit                                                use 0   −4%    the NFL surplus discount
 * A player leaving is read the same way against the roster AFTER the whole deal: what the lineup loses without him.
 * A like-for-like swap scores the same on both sides and nets out.
 *
 * League size is already in it: `edge` is points over the best free agent, and a 24-team league's wire is thinner
 * than a 12-team league's.
 *
 * PURE.
 */
import { crownEffect, type CrownEffect, type KingTradeRisk } from '@/lib/king-of-the-hill/tradeRisk'
import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import type { LeagueValueAdjustment } from '@/lib/trade-value/leagueTradeValue'
import { NEED_PREMIUM_CAP, SURPLUS_DISCOUNT } from '@/lib/trade-intel/rosterNeed'
import { fillLineup, type SlotEligibility } from './rosterImpact'
import type { BoardPlayer, LineupSlot } from './sportPointsValue'
import { partnerHolding, teamFit, withTeamLetters, type DealTeam, type DealTeams, type TeamNeed } from './teamGrade'
import type { TradeGradeView } from './tradeGrade'

/** Below this share of a roster's active players found on the board, its lineup is not known well enough to read. */
export const MIN_ROSTER_READ = 0.6

export type NeedBoard = {
  slots: readonly LineupSlot[]
  /** The player behind an id on this league's rosters. */
  find(rosterId: string): BoardPlayer | null
  /** The player a traded asset names. */
  resolve(asset: Extract<TradeAssetInput, { kind: 'player' }>): BoardPlayer | null
  /** Points over the best free agent who could take his place. */
  edge(player: BoardPlayer): number
}

function reasonFor(use: number, arriving: boolean, who: 'you' | 'they'): string {
  const [their, them, they] = who === 'you' ? ['your', 'you', 'you'] : ['their', 'them', 'they']
  if (arriving) {
    if (use >= 0.6) return `starts for ${them} in place of someone no better than a free agent`
    if (use > 0.05) return `starts for ${them}, but over a player who is close to as good`
    return `wouldn’t crack ${their} starting lineup`
  }
  if (use >= 0.6) return `${they} have nobody close to replace this player`
  if (use > 0.05) return `${their} bench covers part of what this player gives ${them}`
  return `${their} lineup doesn’t lose anything without this player`
}

const positionsOf = (p: BoardPlayer) =>
  p.eligiblePositions ?? p.position.toUpperCase().split(/[,/]/).map((e) => e.trim()).filter(Boolean)

/** One roster's need for each asset in a deal, or null when its lineup cannot be read. */
export function boardNeedFactors(args: {
  board: NeedBoard
  /** The roster's active players, in the league's own ids: not on injured reserve or a taxi squad. */
  activeIds: readonly string[]
  give: readonly TradeAssetInput[]
  get: readonly TradeAssetInput[]
  who: 'you' | 'they'
}): TeamNeed | null {
  const { board, who } = args
  if (!board.slots.length || !args.activeIds.length) return null
  const held = new Map<string, BoardPlayer>()
  let found = 0
  for (const id of args.activeIds) {
    const hit = board.find(id)
    if (!hit) continue
    found += 1
    held.set(hit.id, hit)
  }
  if (found / args.activeIds.length < MIN_ROSTER_READ) return null

  const playerOf = (a: TradeAssetInput) => (a.kind === 'player' ? board.resolve(a) : null)
  const giving = args.give.map(playerOf)
  const getting = args.get.map(playerOf)
  for (const p of giving) if (p) held.delete(p.id)
  for (const p of getting) if (p) held.set(p.id, p)

  const eligibility: SlotEligibility = Object.fromEntries(board.slots.map((s) => [s.slot.toUpperCase(), s.eligible.map((e) => e.toUpperCase())]))
  const starting = board.slots.flatMap((s) => Array.from({ length: Math.max(0, s.count) }, () => s.slot))
  const lineupValue = (players: Iterable<BoardPlayer>) => fillLineup(
    [...players].map((p) => ({
      playerId: p.id,
      position: p.position,
      eligiblePositions: positionsOf(p),
      ...(p.eligibleSlots ? { eligibleSlots: p.eligibleSlots.map((s) => s.toUpperCase()) } : {}),
      projectedPoints: board.edge(p),
    })), starting, eligibility).points

  const after = lineupValue(held.values())
  const factorFor = (p: BoardPlayer | null, arriving: boolean): LeagueValueAdjustment | null => {
    if (!p) return null
    const edge = board.edge(p)
    if (!(edge > 0)) return null
    const marginal = arriving
      ? after - lineupValue([...held.values()].filter((h) => h.id !== p.id))
      : lineupValue([...held.values(), p]) - after
    const use = Math.min(1, Math.max(0, marginal / edge))
    return {
      kind: 'need',
      factor: 1 - SURPLUS_DISCOUNT + use * (NEED_PREMIUM_CAP + SURPLUS_DISCOUNT),
      reason: reasonFor(use, arriving, who),
    }
  }
  return { give: giving.map((p) => factorFor(p, false)), get: getting.map((p) => factorFor(p, true)) }
}

/** The traded players by their id on this league's rosters: the board's own match, or the id the asset came with. */
function kingIds(risk: KingTradeRisk, board: NeedBoard | null, assets: readonly TradeAssetInput[]): Array<string | null> {
  let byBoard: Map<string, string> | null = null
  return assets.map((asset) => {
    if (asset.kind !== 'player') return null
    const hit = board?.resolve(asset)
    if (hit) {
      byBoard ??= new Map([...risk.positions.keys()].flatMap((id) => { const p = board!.find(id); return p ? [[p.id, id] as const] : [] }))
      const id = byBoard.get(hit.id)
      if (id) return id
    }
    return [asset.rosterPlayerId, asset.playerId].find((id) => id && risk.positions.has(id)) ?? null
  })
}

/**
 * A board-priced deal with each team's own letter. `teams` null (a completed trade, the open analyzer, a surface with
 * no viewer) returns the league-value grade unchanged, and so does a board that cannot say anything about either team.
 */
export function withBoardTeams(view: TradeGradeView, args: {
  give: readonly TradeAssetInput[]
  get: readonly TradeAssetInput[]
  board: NeedBoard | null
  teams: DealTeams | null | undefined
}): TradeGradeView {
  const { board, teams, give, get } = args
  if (!view.graded || !teams?.you) return view
  // One line per asset, in order, or need cannot be put on the right line.
  const aligned = view.lines.length === give.length + get.length && view.lines.every((l, i) => (l.side === 'give') === (i < give.length))
  const wanted = board ? get.flatMap((a) => (a.kind === 'player' ? [board.resolve(a)?.id] : [])).filter((id): id is string => Boolean(id)) : []
  const partner = teams.partner ?? (board && wanted.length
    ? partnerHolding(teams, (team) => {
        const ids = new Set(team.ids.map((id) => board.find(id)?.id))
        return wanted.filter((id) => ids.has(id)).length
      })
    : null)
  const need = (team: DealTeam, who: 'you' | 'they') => board && aligned
    ? boardNeedFactors({ board, activeIds: team.activeIds, give: who === 'you' ? give : get, get: who === 'you' ? get : give, who })
    : null
  const crown = (team: DealTeam, who: 'you' | 'they'): CrownEffect | null => {
    if (!team.crown || !aligned) return null
    const [sent, received] = [kingIds(team.crown, board, give), kingIds(team.crown, board, get)]
    return crownEffect(team.crown, who === 'you' ? { give: sent, get: received } : { give: received, get: sent }, who)
  }
  const you = teamFit({ view, side: 'give', need: need(teams.you, 'you'), window: teams.you.window, crown: crown(teams.you, 'you'), who: 'you' })
  const them = partner ? teamFit({ view, side: 'get', need: need(partner, 'they'), window: partner.window, crown: crown(partner, 'they'), who: 'they' }) : null
  return withTeamLetters(view, you, them)
}
