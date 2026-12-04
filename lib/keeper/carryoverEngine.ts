import { prisma } from '@/lib/prisma'
import { withKeeperSessionLock } from './keeperSessionLock'
import type { CarryoverResult } from './types'

export const CARRYOVER_COMPLETE = 'carryover_complete'

/** Whether a locked window's keepers have all been carried onto next season's rosters. */
export async function isSeasonCarryoverComplete(leagueId: string, incomingSeasonId: string): Promise<boolean> {
  const done = await prisma.keeperAuditLog.findFirst({
    where: { leagueId, seasonId: incomingSeasonId, action: CARRYOVER_COMPLETE },
    select: { id: true },
  })
  return done != null
}

/**
 * Locked keepers → next season's rosters, plus the pick each one costs.
 *
 * 🛑 IT RAN ROW BY ROW, OUTSIDE A TRANSACTION, ONCE. A failure half way left some teams with their
 * keepers and some without, and nothing ever tried again. Now:
 *   - one transaction under the keeper window's own lock: every row lands, or none does;
 *   - idempotent: a roster player or pick adjustment already written is left alone, so a re-run after
 *     a failure (the hourly sweep, ./selectionEngine `processKeeperDeadlines`) only fills what is missing;
 *   - the `carryover_complete` audit row is written last, in the same transaction, and is what the
 *     sweep reads to know a window is done.
 */
export async function executeSeasonCarryover(
  leagueId: string,
  outgoingSeasonId: string,
  incomingSeasonId: string,
): Promise<CarryoverResult> {
  return withKeeperSessionLock(leagueId, incomingSeasonId, async (db) => {
    const incomingRosters = await db.redraftRoster.findMany({
      where: { leagueId, seasonId: incomingSeasonId },
    })
    const keepers = await db.keeperRecord.findMany({
      where: { leagueId, seasonId: incomingSeasonId, status: 'locked' },
    })
    const rosterIds = incomingRosters.map((r) => r.id)
    const onRoster: { rosterId: string; playerId: string }[] = keepers.length
      ? await db.redraftRosterPlayer.findMany({
          where: { rosterId: { in: rosterIds }, playerId: { in: keepers.map((k) => k.playerId) } },
          select: { rosterId: true, playerId: true },
        })
      : []
    const adjusted: { keeperRecordId: string }[] = keepers.length
      ? await db.keeperPickAdjustment.findMany({
          where: { leagueId, seasonId: incomingSeasonId, keeperRecordId: { in: keepers.map((k) => k.id) } },
          select: { keeperRecordId: true },
        })
      : []
    const have = new Set((onRoster ?? []).map((p) => `${p.rosterId}|${p.playerId}`))
    const haveAdjustment = new Set((adjusted ?? []).map((a) => a.keeperRecordId))

    const byTeam: CarryoverResult['byTeam'] = []
    let totalKept = 0

    for (const roster of incomingRosters) {
      const teamKeepers = keepers.filter((k) => k.rosterId === roster.id)
      const keptPlayers: string[] = []
      const forfeited: string[] = []

      for (const k of teamKeepers) {
        if (!have.has(`${roster.id}|${k.playerId}`)) {
          await db.redraftRosterPlayer.create({
            data: {
              rosterId: roster.id,
              playerId: k.playerId,
              playerName: k.playerName,
              position: k.position,
              team: k.team,
              sport: k.sport,
              slotType: 'bench',
              acquisitionType: k.acquisitionType,
              isKept: true,
            },
          })
        }
        keptPlayers.push(k.playerName)
        totalKept += 1

        // Round-cost keepers give up that round's pick. `getKeeperDraftOrder`
        // (lib/keeper/draftIntegration.ts) reads this table. Auction-cost keepers (`costRound`
        // null) pay auction dollars instead of a pick, so no round is forfeited.
        if (k.costRound != null) {
          if (!haveAdjustment.has(k.id)) {
            await db.keeperPickAdjustment.create({
              data: {
                leagueId,
                seasonId: incomingSeasonId,
                rosterId: roster.id,
                keeperRecordId: k.id,
                pickRoundForfeited: k.costRound,
                reason: `Keeper: ${k.playerName}`,
              },
            })
          }
          forfeited.push(k.playerName)
        }
      }

      byTeam.push({
        teamName: roster.teamName,
        keptPlayers,
        forfeited,
      })
    }

    if (incomingRosters.length > 0) {
      const done = await db.keeperAuditLog.findFirst({
        where: { leagueId, seasonId: incomingSeasonId, action: CARRYOVER_COMPLETE },
        select: { id: true },
      })
      if (!done) {
        await db.keeperAuditLog.create({
          data: {
            leagueId,
            seasonId: incomingSeasonId,
            rosterId: incomingRosters[0].id,
            action: CARRYOVER_COMPLETE,
            detail: { outgoingSeasonId, totalKept },
            performedBy: 'system',
          },
        })
      }
    }

    return { totalKept, byTeam }
  })
}
