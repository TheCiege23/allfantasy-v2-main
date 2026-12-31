import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { clearReleasedRosterData } from '@/lib/guillotine/GuillotineRosterReleaseEngine'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'

type Tx = Prisma.TransactionClient

export interface ReleasedTeam {
  releasedPlayerIds: string[]
  /** The same team in the season's own tables, or null when the league has none. */
  redraftRosterId: string | null
}

/**
 * Take an evicted team's players off it, in both places a season keeps them, inside the eviction's own transaction.
 *
 * 🛑 ONLY ONE OF THE TWO WAS CLEARED. A league's teams live in `Roster` (what the game and the lineup screen read) and
 * in `RedraftRoster` (what scoring, waivers and trades read). An eviction emptied the first, so the evicted team's
 * players stayed taken in the second: nobody could claim them, for the rest of the season.
 *
 * Everything removed is written to the audit log first (`roster_archived`), which is what an undone eviction puts back
 * (`restoreEvictedTeamInTransaction`). An imported league's rosters belong to its own platform, so only the game's
 * record changes there.
 */
export async function releaseEvictedTeamInTransaction(
  tx: Tx,
  input: { leagueId: string; configId: string; cycleId: string; round: number; rosterId: string; now: Date },
): Promise<ReleasedTeam> {
  const { leagueId, configId, cycleId, round, rosterId, now } = input
  const roster = await tx.roster.findFirst({
    where: { id: rosterId, leagueId },
    select: { id: true, playerData: true, platformUserId: true, redraftRosterId: true },
  })
  if (!roster) throw new Error('Evicted roster does not belong to this league')
  const league = await tx.league.findUnique({ where: { id: leagueId }, select: { platform: true } })

  const seasonTeam = isNativePlatform(league?.platform) ? await seasonTeamFor(tx, leagueId, roster) : null
  const held = seasonTeam
    ? await tx.redraftRosterPlayer.findMany({ where: { rosterId: seasonTeam.id, droppedAt: null }, select: { id: true, playerId: true } })
    : []
  const released = [...new Set([...getRosterPlayerIds(roster.playerData), ...held.map((p) => p.playerId)])]

  await tx.bigBrotherAuditLog.create({
    data: {
      leagueId,
      configId,
      eventType: 'roster_archived',
      metadata: {
        cycleId,
        week: round,
        rosterId: roster.id,
        playerDataSnapshot: roster.playerData,
        redraftRosterId: seasonTeam?.id ?? null,
        seasonPlayerRowIds: held.map((p) => p.id),
      } as Prisma.InputJsonValue,
    },
  })
  // Clear every playable representation, preserving identity and other roster metadata.
  const cleared = Array.isArray(roster.playerData)
    ? []
    : { ...clearReleasedRosterData(roster.playerData), players: [], starters: [], reserve: [], taxi: [], lineup_sections: { starters: [], bench: [], ir: [], taxi: [], devy: [] } }
  await tx.roster.update({ where: { id: roster.id }, data: { playerData: cleared as Prisma.InputJsonValue } })

  if (seasonTeam) {
    await tx.redraftRosterPlayer.updateMany({ where: { rosterId: seasonTeam.id, droppedAt: null }, data: { droppedAt: now, isLocked: false } })
    await tx.redraftRoster.update({ where: { id: seasonTeam.id }, data: { isEliminated: true } })
    await tx.redraftRosterMoveHistory.create({
      data: {
        leagueId,
        rosterId: seasonTeam.id,
        seasonId: seasonTeam.seasonId,
        season: seasonTeam.season.season,
        week: seasonTeam.season.currentWeek,
        actorUserId: null,
        source: 'big_brother:eviction',
        moveSummary: 'Players released after an eviction',
        metadata: { cycleId, round, releasedPlayerIds: released },
      },
    })
    await tx.waiverClaim.updateMany({ where: { leagueId, rosterId: roster.id, status: 'pending' }, data: { status: 'cancelled' } })
  }
  return { releasedPlayerIds: released, redraftRosterId: seasonTeam?.id ?? null }
}

async function seasonTeamFor(tx: Tx, leagueId: string, roster: { id: string; platformUserId: string | null; redraftRosterId: string | null }) {
  const season = await tx.redraftSeason.findFirst({ where: { leagueId }, orderBy: [{ season: 'desc' }, { createdAt: 'desc' }], select: { id: true } })
  if (!season) return null
  const owners = [`roster:${roster.id}`, ...(roster.platformUserId ? [roster.platformUserId] : [])]
  return tx.redraftRoster.findFirst({
    where: { leagueId, seasonId: season.id, OR: [...(roster.redraftRosterId ? [{ id: roster.redraftRosterId }] : []), { ownerId: { in: owners } }] },
    select: { id: true, seasonId: true, season: { select: { season: true, currentWeek: true } } },
  })
}

/**
 * Cancel the evicted team's open trade offers, telling every other team in them why (PRD §5.8). After the eviction
 * commits, and never able to undo it: a trade notice that fails does not put a team back in the house.
 */
export async function cancelEvictedTeamTrades(leagueId: string, rosterId: string, redraftRosterId: string | null): Promise<void> {
  try {
    if (redraftRosterId) {
      const { voidPendingRedraftTradesForRoster } = await import('@/lib/redraft/voidPendingTradesForElimination')
      await voidPendingRedraftTradesForRoster(leagueId, redraftRosterId)
    }
    // The league Trades tab's own offers too. Only offers nobody has accepted: a settled trade is left alone.
    await prisma.afLeagueTrade.updateMany({
      where: {
        leagueId,
        status: 'pending',
        OR: [
          { proposerRosterId: rosterId },
          { receiverRosterId: rosterId },
          { items: { some: { OR: [{ fromRosterId: rosterId }, { toRosterId: rosterId }] } } },
        ],
      },
      data: { status: 'cancelled', cancelledAt: new Date() },
    })
  } catch (error) {
    console.warn('[big-brother] the evicted team’s trade offers were not cancelled', { leagueId, error: error instanceof Error ? error.message : String(error) })
  }
}

export type RestoreResult = { ok: true; restoredPlayerCount: number } | { ok: false; error: string }

/**
 * Put an evicted team's players back, from the record its eviction made. Refused once another team has claimed any of
 * them: giving a player back would take him from somebody who added him fairly.
 */
export async function restoreEvictedTeamInTransaction(tx: Tx, input: { leagueId: string; cycleId: string; rosterId: string }): Promise<RestoreResult> {
  const { leagueId, cycleId, rosterId } = input
  const archived = await tx.bigBrotherAuditLog.findFirst({
    where: { leagueId, eventType: 'roster_archived', AND: [{ metadata: { path: ['cycleId'], equals: cycleId } }, { metadata: { path: ['rosterId'], equals: rosterId } }] },
    orderBy: { createdAt: 'desc' },
    select: { metadata: true },
  })
  const record = archived?.metadata as { playerDataSnapshot?: unknown; redraftRosterId?: unknown; seasonPlayerRowIds?: unknown } | null
  if (!record || record.playerDataSnapshot == null) return { ok: false, error: 'This eviction has no saved roster, so it cannot be undone.' }

  const redraftRosterId = typeof record.redraftRosterId === 'string' ? record.redraftRosterId : null
  const rowIds = Array.isArray(record.seasonPlayerRowIds) ? record.seasonPlayerRowIds.filter((id): id is string => typeof id === 'string') : []
  if (redraftRosterId && rowIds.length) {
    const team = await tx.redraftRoster.findFirst({ where: { id: redraftRosterId, leagueId }, select: { id: true, seasonId: true } })
    if (!team) return { ok: false, error: 'This team is no longer in the season, so its players cannot be put back.' }
    const rows = await tx.redraftRosterPlayer.findMany({ where: { id: { in: rowIds }, rosterId: team.id }, select: { playerId: true } })
    const claimed = await tx.redraftRosterPlayer.findMany({
      where: { playerId: { in: rows.map((r) => r.playerId) }, droppedAt: null, roster: { seasonId: team.seasonId, id: { not: team.id } } },
      select: { playerName: true },
    })
    if (claimed.length) {
      return { ok: false, error: `${claimed.map((p) => p.playerName).slice(0, 3).join(', ')}${claimed.length > 3 ? ` and ${claimed.length - 3} more` : ''} already joined another team, so this eviction cannot be undone.` }
    }
    await tx.redraftRosterPlayer.updateMany({ where: { id: { in: rowIds }, rosterId: team.id }, data: { droppedAt: null } })
    await tx.redraftRoster.update({ where: { id: team.id }, data: { isEliminated: false } })
  }
  await tx.roster.update({ where: { id: rosterId }, data: { playerData: record.playerDataSnapshot as Prisma.InputJsonValue } })
  return { ok: true, restoredPlayerCount: getRosterPlayerIds(record.playerDataSnapshot).length }
}
