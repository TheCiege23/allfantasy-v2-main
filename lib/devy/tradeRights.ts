import type { Prisma } from '@prisma/client'
import { collegePlayerIds } from '@/lib/c2c/campusLineup'
import { appendDevyLifecycleEvent } from '@/lib/devy/lifecycle/DevyAuditLog'
import { promotionNoticeKey } from '@/lib/devy/lifecycle/promotionNoticeKey'
import { DEVY_LIFECYCLE_STATE } from '@/lib/devy/types'

type Move = { playerId: string; fromRosterId: string | null; toRosterId: string }
type CollegeRightsMove = Move & { fromRosterId: string }

/**
 * The moves that are college players. In a college league that is everyone. In any other league it is whoever sits in
 * the devy section of `holdingData`: the roster he was on before the trade.
 */
export function collegeTradeMoves<M extends Move>(
  moves: readonly M[],
  input: { sport: string | null | undefined; holdingData: (move: M) => unknown },
): Array<M & { fromRosterId: string }> {
  const collegeLeague = input.sport === 'NCAAF' || input.sport === 'NCAAB'
  return moves.filter((m): m is M & { fromRosterId: string } =>
    m.fromRosterId !== null && (collegeLeague || collegePlayerIds(input.holdingData(m)).has(m.playerId)))
}

/**
 * The right to promote a college player belongs to the team that holds him, so it changes teams with him: when a trade
 * settles, and back again when that trade is reversed. Until 2026-12-26 only his roster spot moved, so his old team
 * could still promote him and his new team could not.
 *
 * Pass college players only (`collegeTradeMoves`). A roster can hold one under CollegeFootballData's number instead of
 * his id in our pool, and a pro's Sleeper id can be the same number.
 *
 * Call it before the rosters are written. A promotion takes the right first and the roster second, and in the same order
 * the two never wait on each other.
 *
 * A right already used to promote him stays where it is: it is that team's history, and counts toward its yearly limit.
 */
export async function moveCollegeRights(
  tx: Prisma.TransactionClient,
  input: { leagueId: string; moves: readonly CollegeRightsMove[]; reason: 'trade' | 'trade_reversed'; tradeId?: string | null },
): Promise<void> {
  if (input.moves.length === 0) return
  const open = { leagueId: input.leagueId, state: { not: DEVY_LIFECYCLE_STATE.PROMOTED_TO_PRO } }
  const held = await tx.devyRights.findMany({
    where: { ...open, rosterId: { in: [...new Set(input.moves.map((m) => m.fromRosterId))] } },
    select: { id: true, rosterId: true, devyPlayerId: true, state: true },
  })
  if (held.length === 0) return
  const pool = await tx.devyPlayer.findMany({ where: { id: { in: held.map((r) => r.devyPlayerId) } }, select: { id: true, cfbdId: true } })
  const cfbdIdOf = new Map(pool.map((p) => [p.id, p.cfbdId]))

  for (const move of input.moves) {
    const rights = held.filter((r) => r.rosterId === move.fromRosterId && (r.devyPlayerId === move.playerId || cfbdIdOf.get(r.devyPlayerId) === move.playerId))
    for (const right of rights) {
      // A right left behind when this team dropped him earlier. The one arriving with him replaces it.
      await tx.devyRights.deleteMany({ where: { ...open, rosterId: move.toRosterId, devyPlayerId: right.devyPlayerId } })
      const saved = await tx.devyRights.updateMany({
        where: { id: right.id, rosterId: move.fromRosterId, state: right.state },
        data: { rosterId: move.toRosterId },
      })
      if (saved.count !== 1) throw new Error('A college player in this trade just changed. Try again.')
      // His old manager may have been told he is ready to promote. The next run tells his new one.
      await tx.sportsDataCache.deleteMany({ where: { cacheKey: promotionNoticeKey(right.id, 'waiting') } })
      await appendDevyLifecycleEvent({
        leagueId: input.leagueId,
        eventType: input.reason,
        rosterId: move.toRosterId,
        devyPlayerId: right.devyPlayerId,
        payload: { rightsId: right.id, fromRosterId: move.fromRosterId, toRosterId: move.toRosterId, tradeId: input.tradeId ?? null },
      }, tx)
    }
  }
}
