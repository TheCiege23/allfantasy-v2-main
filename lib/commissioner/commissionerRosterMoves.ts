/**
 * A commissioner adding or dropping players for any team (owner, 2026-11-28: Sleeper's Commissioner Tools ›
 * Member Settings › "Add player(s)" / "Drop player(s)").
 *
 * ADD reuses the manager's instant add (`executeImmediateAddDrop`), so every legality rule still holds — the player
 * is not on another roster, the roster has room or names a drop, a started player is not dropped. What a commissioner
 * skips is the manager ROUTE's waiver-timing gate (`checkImmediateAddGate`): Sleeper's commissioner adds "from
 * waivers/FA", i.e. straight past the waiver period.
 *
 * DROP-ONLY has no manager equivalent, so it is written here with the same three writes the add path makes for its
 * drop half, under the same league lock: the generic roster's `playerData`, the redraft roster (`RedraftRosterPlayer`,
 * which native scoring reads), and an audit row.
 *
 * A player the commissioner drops goes ON WAIVERS, as a manager's drop does (owner, 2026-11-29). The hold is read
 * from lib/waiver-wire/commissionerDropReleases.ts, since `WaiverTransaction` requires an added player.
 *
 * 🛑 A roster the commissioner has LOCKED refuses both, as for its manager: unlock it first. That is the lock doing
 * its job, not a gap.
 */
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { executeImmediateAddDrop } from '@/lib/waiver-wire/free-agent-service'
import { getRosterPlayerIds, removePlayerFromRosterData } from '@/lib/waiver-wire/roster-utils'
import { applyRedraftRosterMoves } from '@/lib/league-runtime/redraftRosterMoveSync'
import { WAIVER_RUN_IN_PROGRESS_MESSAGE, withLeagueWaiverLock } from '@/lib/waiver-wire/leagueWaiverLock'
import { ensureSeasonRosterLinksBeforeMove } from '@/lib/league-runtime/reconcileRosterRedraftLinks'
import { isCommissionerRosterLocked } from '@/lib/league/commissioner-roster-lock'
import { logAction } from '@/server/services/auditService'
import { recordCommissionerDropRelease } from '@/lib/waiver-wire/commissionerDropReleases'

export type CommissionerMoveResult = { ok: true; rosterPlayerIds: string[] } | { ok: false; status: number; error: string }

/** The roster a team plays with: its own id is the roster id on a native league; else its claimed owner's roster. */
export async function resolveTeamRoster(leagueId: string, teamId: string): Promise<{ id: string; teamName: string } | null> {
  const team = await prisma.leagueTeam.findFirst({
    where: { id: teamId, leagueId },
    select: { externalId: true, claimedByUserId: true, platformUserId: true, teamName: true },
  })
  if (!team) return null
  const byExternal = team.externalId
    ? await prisma.roster.findFirst({ where: { id: team.externalId, leagueId }, select: { id: true } })
    : null
  if (byExternal) return { id: byExternal.id, teamName: team.teamName ?? 'Team' }
  const owner = team.claimedByUserId ?? team.platformUserId
  if (!owner) return null
  const byOwner = await prisma.roster.findFirst({ where: { leagueId, platformUserId: owner }, select: { id: true } })
  return byOwner ? { id: byOwner.id, teamName: team.teamName ?? 'Team' } : null
}

export async function commissionerAddPlayer(input: {
  leagueId: string
  teamId: string
  actorUserId: string
  addPlayerId: string
  dropPlayerId?: string | null
}): Promise<CommissionerMoveResult> {
  const roster = await resolveTeamRoster(input.leagueId, input.teamId)
  if (!roster) return { ok: false, status: 404, error: 'Team not found.' }
  try {
    const out = await executeImmediateAddDrop(input.leagueId, roster.id, { addPlayerId: input.addPlayerId, dropPlayerId: input.dropPlayerId ?? null })
    await logAction({
      leagueId: input.leagueId,
      userId: input.actorUserId,
      actionType: 'commissioner_add_player',
      entityType: 'roster',
      entityId: roster.id,
      afterState: { teamId: input.teamId, addPlayerId: input.addPlayerId, dropPlayerId: input.dropPlayerId ?? null },
    }).catch(() => undefined)
    return { ok: true, rosterPlayerIds: out.rosterPlayerIds }
  } catch (error) {
    return { ok: false, status: 409, error: error instanceof Error ? error.message : 'Could not add the player.' }
  }
}

export async function commissionerDropPlayer(input: {
  leagueId: string
  teamId: string
  actorUserId: string
  dropPlayerId: string
}): Promise<CommissionerMoveResult> {
  const roster = await resolveTeamRoster(input.leagueId, input.teamId)
  if (!roster) return { ok: false, status: 404, error: 'Team not found.' }
  if (await isCommissionerRosterLocked(input.leagueId, roster.id)) {
    return { ok: false, status: 409, error: 'This roster is locked. Unlock it first.' }
  }
  const out = await withLeagueWaiverLock(input.leagueId, 'commissioner-drop', async () => {
    await ensureSeasonRosterLinksBeforeMove(input.leagueId)
    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const row = await tx.roster.findFirst({ where: { id: roster.id, leagueId: input.leagueId }, select: { playerData: true } })
      if (!row) return { ok: false as const, status: 404, error: 'Roster not found.' }
      if (!getRosterPlayerIds(row.playerData).includes(input.dropPlayerId)) {
        return { ok: false as const, status: 409, error: 'That player is not on this roster.' }
      }
      const nextData = removePlayerFromRosterData(row.playerData, input.dropPlayerId)
      await tx.roster.update({ where: { id: roster.id }, data: { playerData: nextData as Prisma.InputJsonValue } })
      await applyRedraftRosterMoves(tx, {
        leagueId: input.leagueId,
        acquisitionType: 'free_agent',
        moves: [{ playerId: input.dropPlayerId, fromRosterId: roster.id, toRosterId: null }],
        playerDataByRoster: new Map([[roster.id, nextData]]),
      })
      // On waivers like a manager's drop (owner, 2026-11-29: "waivers like Sleeper").
      await recordCommissionerDropRelease(tx, input.leagueId, { playerId: input.dropPlayerId, rosterId: roster.id, at: new Date().toISOString() })
      return { ok: true as const, rosterPlayerIds: getRosterPlayerIds(nextData) }
    })
  })
  if (!out.ran) return { ok: false, status: 409, error: WAIVER_RUN_IN_PROGRESS_MESSAGE }
  if (out.value.ok) {
    await logAction({
      leagueId: input.leagueId,
      userId: input.actorUserId,
      actionType: 'commissioner_drop_player',
      entityType: 'roster',
      entityId: roster.id,
      afterState: { teamId: input.teamId, dropPlayerId: input.dropPlayerId },
    }).catch(() => undefined)
  }
  return out.value
}

/** The team's players, for the drop list: ids from the roster, names from the redraft roster where known. */
export async function listTeamRosterPlayers(leagueId: string, teamId: string): Promise<Array<{ id: string; name: string; position: string | null; team: string | null }> | null> {
  const roster = await resolveTeamRoster(leagueId, teamId)
  if (!roster) return null
  const row = await prisma.roster.findFirst({ where: { id: roster.id, leagueId }, select: { playerData: true } })
  const ids = getRosterPlayerIds(row?.playerData ?? null)
  if (!ids.length) return []
  const named = await prisma.redraftRosterPlayer.findMany({
    where: { playerId: { in: ids }, droppedAt: null, roster: { leagueId } },
    select: { playerId: true, playerName: true, position: true, team: true },
  })
  const byId = new Map(named.map((p) => [p.playerId, p]))
  return ids.map((id) => {
    const p = byId.get(id)
    return { id, name: p?.playerName ?? id, position: p?.position ?? null, team: p?.team ?? null }
  })
}
