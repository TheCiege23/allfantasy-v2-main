/**
 * A held college player's rights go where he goes.
 *
 * 🛑 A TRADE MOVED THE PLAYER AND LEFT HIS RIGHTS BEHIND (2026-12-27). `DevyRights` says which team may promote him when
 * he turns pro. The team that traded for him could never do it, and the team that gave him up still could: the promotion
 * put his pro self on their roster while he sat on the other one.
 *
 * Called inside the transaction that moves him, and before the rosters are written: a promotion takes the rights first
 * and the roster second, so taking them in the same order here means the two can never wait on each other.
 */
import type { Prisma } from '@prisma/client'
import { appendDevyLifecycleEvent } from './lifecycle/DevyAuditLog'
import { waitingNoticeKey } from './lifecycle/promotionNoticeKeys'
import { DEVY_LIFECYCLE_STATE } from './types'

export async function moveRightsWithPlayers(
  tx: Prisma.TransactionClient,
  leagueId: string,
  moves: ReadonlyArray<{ playerId: string; fromRosterId: string; toRosterId: string }>,
): Promise<void> {
  for (const move of moves) {
    // A league can hold a college player without rights on file (an imported one). Then there is nothing to move.
    const right = await tx.devyRights.findFirst({
      where: { leagueId, rosterId: move.fromRosterId, devyPlayerId: move.playerId, state: { not: DEVY_LIFECYCLE_STATE.PROMOTED_TO_PRO } },
      select: { id: true },
    })
    if (!right) continue
    // One row per team and player: rights this team lost him under earlier would refuse the ones arriving with him.
    await tx.devyRights.deleteMany({ where: { leagueId, rosterId: move.toRosterId, devyPlayerId: move.playerId } })
    await tx.devyRights.update({ where: { id: right.id }, data: { rosterId: move.toRosterId } })
    // His old manager may already have been told he is ready to promote. The next run tells the new one.
    await tx.sportsDataCache.deleteMany({ where: { cacheKey: waitingNoticeKey(right.id) } })
    await appendDevyLifecycleEvent({
      leagueId,
      eventType: 'rights_traded',
      rosterId: move.toRosterId,
      devyPlayerId: move.playerId,
      payload: { rightsId: right.id, fromRosterId: move.fromRosterId },
    }, tx)
  }
}
