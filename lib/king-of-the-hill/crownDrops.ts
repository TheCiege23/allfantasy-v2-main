import 'server-only'

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { applyRedraftRosterMoves } from '@/lib/league-runtime/redraftRosterMoveSync'
import { ensureSeasonRosterLinksBeforeMove } from '@/lib/league-runtime/reconcileRosterRedraftLinks'
import { recordCommissionerDropRelease } from '@/lib/waiver-wire/commissionerDropReleases'
import { withLeagueWaiverLock } from '@/lib/waiver-wire/leagueWaiverLock'
import { getRosterPlayerIds, removePlayerFromRosterData } from '@/lib/waiver-wire/roster-utils'

/**
 * A dethroned King's player goes to waivers.
 *
 * The same three writes a commissioner's drop makes, under the same league waiver lock
 * (lib/commissioner/commissionerRosterMoves.ts): the team's `playerData`, the season roster
 * (`RedraftRosterPlayer`, which scoring reads) and a release row, so the player is held on waivers for
 * the league's waiver period and every team's claim competes for him in the league's own order (FAAB by
 * default in a King of the Hill league).
 *
 * 🛑 THE OLD KING CAN BID HIM BACK, and that is the rule (owner, 2026-12-23: "the previous King of the
 * Hill or any other manager can bid on them"). A normal drop refuses the dropper's own claim until the
 * player clears: the waiver code compares the hold's `rosterId` with the claimant's generic `Roster.id`.
 * This release is recorded under the SEASON roster's id instead, a different id space that never matches
 * a claimant, exactly as a guillotine chop's releases are. So the hold stands for everyone and blocks no one.
 *
 * No `WaiverTransaction` is written: that table needs an added player, and its readers count a row as
 * the manager's own move against his weekly drop limit.
 */

export type CrownDropResult = 'dropped' | 'not_on_roster' | 'busy'

export async function releaseCrownPlayer(input: {
  leagueId: string
  /** The dethroned King's season roster (`RedraftRoster.id`). */
  redraftRosterId: string
  playerId: string
  week: number
}): Promise<CrownDropResult> {
  const out = await withLeagueWaiverLock(input.leagueId, 'koth-crown-drop', async () => {
    await ensureSeasonRosterLinksBeforeMove(input.leagueId)
    return prisma.$transaction(async (tx: Prisma.TransactionClient): Promise<CrownDropResult> => {
      const held = await tx.redraftRosterPlayer.findFirst({
        where: { rosterId: input.redraftRosterId, playerId: input.playerId, droppedAt: null },
        select: { id: true },
      })
      if (!held) return 'not_on_roster'

      const generic = await tx.roster.findFirst({
        where: { leagueId: input.leagueId, redraftRosterId: input.redraftRosterId },
        select: { id: true, playerData: true },
      })
      if (generic && getRosterPlayerIds(generic.playerData).includes(input.playerId)) {
        const nextData = removePlayerFromRosterData(generic.playerData, input.playerId)
        await tx.roster.update({ where: { id: generic.id }, data: { playerData: nextData as Prisma.InputJsonValue } })
        await applyRedraftRosterMoves(tx, {
          leagueId: input.leagueId,
          acquisitionType: 'free_agent',
          moves: [{ playerId: input.playerId, fromRosterId: generic.id, toRosterId: null }],
          playerDataByRoster: new Map([[generic.id, nextData]]),
        })
      }
      // The season roster is the one scoring reads. Whatever the generic roster's link pointed at, the
      // player must be off THIS roster when the transaction ends.
      await tx.redraftRosterPlayer.updateMany({
        where: { rosterId: input.redraftRosterId, playerId: input.playerId, droppedAt: null },
        data: { droppedAt: new Date() },
      })
      await recordCommissionerDropRelease(tx, input.leagueId, {
        playerId: input.playerId,
        rosterId: input.redraftRosterId,
        at: new Date().toISOString(),
      })
      return 'dropped'
    })
  })
  if (!out.ran) return 'busy'
  if (out.value === 'dropped') {
    try {
      await prisma.leagueAuditLog.create({
        data: {
          leagueId: input.leagueId,
          userId: null,
          actionType: 'koth_crown_drop',
          entityType: 'roster',
          entityId: input.redraftRosterId,
          afterState: { playerId: input.playerId, week: input.week } as Prisma.InputJsonValue,
          metadata: { actor: 'system:king-of-the-hill', week: input.week },
        },
      })
    } catch (e) {
      console.warn('[king-of-the-hill] audit write failed', e instanceof Error ? e.message : e)
    }
  }
  return out.value
}
