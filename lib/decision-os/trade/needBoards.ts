/**
 * Each board-priced grade's own player board, in the shape `./boardTeamNeed.ts` reads a lineup from. The value over the
 * wire is always the one the grade itself prices with, so need can never disagree with the price beside it.
 *
 * PURE.
 */
import type { NeedBoard } from './boardTeamNeed'
import { pointsOverReplacement, type GuillotineContext } from './guillotineValue'
import {
  indexBoard,
  meetsSampleBar,
  replacementForBoardPlayer,
  resolveBoardPlayer,
  type BoardPlayer,
  type LineupSlot,
  type SportPointsContext,
} from './sportPointsValue'

const found = (hit: ReturnType<typeof resolveBoardPlayer>): BoardPlayer | null => (hit.ok ? hit.player : null)

/** NBA, NHL, MLB, college and soccer. `slots` is used when the league's own were not on the board already. */
export function sportNeedBoard(
  ctx: Pick<SportPointsContext, 'board' | 'replacementByPosition' | 'replacementSlots' | 'rosterIndex' | 'requireProviderId' | 'rosterProvider'>,
  slots: () => readonly LineupSlot[],
): NeedBoard | null {
  const { rosterIndex } = ctx
  if (!rosterIndex) return null
  const index = indexBoard(ctx.board)
  return {
    slots: ctx.replacementSlots ?? slots(),
    find: (id) => rosterIndex.get(id) ?? rosterIndex.get(id.replace(/^sleeper:/, '')) ?? null,
    resolve: (asset) => found(resolveBoardPlayer(asset, ctx.board, index, rosterIndex, ctx.requireProviderId, ctx.rosterProvider)),
    edge: (player) => {
      // A projection resting on a handful of games cannot be traded, so it cannot hold a lineup spot either.
      const wire = meetsSampleBar(player) ? replacementForBoardPlayer(ctx, player) : undefined
      return wire ? Math.max(0, player.perGame - wire.perGame) : 0
    },
  }
}

/** Guillotine and zombie, every sport including the NFL. */
export function guillotineNeedBoard(ctx: GuillotineContext): NeedBoard {
  const index = indexBoard(ctx.board)
  const bare = (id: string) => (id.includes(':') ? id.slice(id.indexOf(':') + 1) : id)
  return {
    slots: ctx.seats.map((seat) => ({ ...seat, count: 1 })),
    find: (id) => (ctx.espnRosterIndex ? ctx.espnRosterIndex.get(id) : index.get(id) ?? index.get(bare(id))) ?? null,
    resolve: (asset) => ctx.espnRosterIndex
      ? ctx.espnRosterIndex.get(asset.rosterPlayerId?.trim() ?? '') ?? null
      : found(resolveBoardPlayer({ playerId: asset.playerId ?? null, name: asset.name ?? null }, ctx.board, index)),
    edge: (player) => pointsOverReplacement(player, ctx.seats, ctx.replacementBySlot),
  }
}
