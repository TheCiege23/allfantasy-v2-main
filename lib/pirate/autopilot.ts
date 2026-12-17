import type { PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import { isProtectionLocked } from './rules'
import {
  commissionerReversePirateClaim, enqueuePirateReminder, pirateProtectionLimitForRoster, pirateWeekState, readClaimMatchup,
} from './service'

/**
 * The two weekly jobs a Pirate commissioner otherwise does by hand: keeping last week's locks for a
 * manager who forgot, and undoing a steal when a scoring correction changes who won. Both are league
 * settings, both run from score sync, and both are safe to run any number of times.
 */

type Db = PrismaClient
type WeekState = Awaited<ReturnType<typeof pirateWeekState>>

export const CARRYOVER_ACTOR = 'system:pirate-carryover'
export const CORRECTION_ACTOR = 'system:pirate-correction'

/**
 * Copies a manager's most recent locks into a week that just locked without any from them.
 *
 * It runs after the lock, never before, so it can never overwrite or race a choice a manager is still
 * allowed to make: `savePirateProtections` refuses from that instant on. A saved list, even an empty
 * one, is a choice and is left alone. Only players who were on the roster at the lock are kept.
 */
export async function carryOverPirateLocks(leagueId: string, now = new Date(), db: Db = prisma, known?: WeekState): Promise<number> {
  const state = known ?? await pirateWeekState(leagueId, db)
  const { lockAt, season, week } = state
  if (!state.rules.keepLastWeekLocks || !state.enabled || !lockAt || !isProtectionLocked(lockAt, now)) return 0
  const scope = { leagueId, seasonId: season.id }
  const [rosters, saved] = await Promise.all([
    db.redraftRoster.findMany({ where: { seasonId: season.id }, select: { id: true } }),
    db.pirateProtectionSet.findMany({ where: { ...scope, week }, select: { rosterId: true } }),
  ])
  const done = new Set(saved.map((set) => set.rosterId))
  let carried = 0
  for (const roster of rosters) {
    if (done.has(roster.id)) continue
    const last = await db.pirateProtectionSet.findFirst({
      where: { ...scope, rosterId: roster.id, week: { lt: week }, status: 'active' },
      orderBy: { week: 'desc' }, select: { week: true, playerIds: true },
    })
    const wanted = Array.isArray(last?.playerIds) ? last.playerIds.filter((id): id is string => typeof id === 'string') : []
    if (!last || !wanted.length) continue
    const held = new Set((await db.redraftRosterPlayer.findMany({
      where: { rosterId: roster.id, playerId: { in: wanted }, droppedAt: null, addedAt: { lte: lockAt } },
      select: { playerId: true },
    })).map((player) => player.playerId))
    const playerIds = wanted.filter((id) => held.has(id)).slice(0, await pirateProtectionLimitForRoster(db, state, roster.id))
    if (!playerIds.length) continue
    const created = await db.pirateProtectionSet.createMany({
      data: [{ ...scope, week, rosterId: roster.id, playerIds, lockAt, actorUserId: CARRYOVER_ACTOR }], skipDuplicates: true,
    })
    if (!created.count) continue
    carried += 1
    await db.redraftLeagueTransaction.create({ data: { ...scope, rosterId: roster.id, type: 'pirate_locks_carried',
      metadata: { week, fromWeek: last.week, playerIds } } })
  }
  return carried
}

/**
 * Undoes a completed steal once the corrected final score names someone else (or a tie).
 *
 * Only between weeks, so no roster changes under a manager mid-game; until then, and whenever a player
 * has already moved on, the claim stays on the commissioner's list exactly as before.
 */
export async function reverseCorrectedPirateSteals(leagueId: string, now = new Date(), db: Db = prisma, known?: WeekState): Promise<number> {
  const state = known ?? await pirateWeekState(leagueId, db)
  if (!state.rules.autoReverseCorrections || isProtectionLocked(state.lockAt, now)) return 0
  const claims = await db.pirateClaim.findMany({
    where: { leagueId, seasonId: state.season.id, status: 'transferred' },
    select: { id: true, week: true, matchupId: true, playoffMatchupId: true, winnerRosterId: true, loserRosterId: true },
  })
  let reversed = 0
  for (const claim of claims) {
    const game = await readClaimMatchup(claim, db)
    // A missing score is a gap in the data, not a correction.
    if (!game || game.status !== 'final' || game.homeScore == null || game.awayScore == null) continue
    const winner = game.homeScore === game.awayScore ? null : game.homeScore > game.awayScore ? game.homeRosterId : game.awayRosterId
    if (winner === claim.winnerRosterId) continue
    try {
      await commissionerReversePirateClaim({ leagueId, claimId: claim.id, actorUserId: CORRECTION_ACTOR,
        reason: 'A scoring correction changed the final result.', now }, db)
    } catch {
      continue // A player has moved on, or another pass got here first. The commissioner's list still shows it.
    }
    reversed += 1
    const owners = await db.redraftRoster.findMany({
      where: { id: { in: [claim.winnerRosterId, claim.loserRosterId] } }, select: { ownerId: true },
    })
    for (const { ownerId } of owners) if (ownerId) {
      await enqueuePirateReminder(db, { leagueId, userId: ownerId, event: 'pirate_steal_undone', key: claim.id,
        title: `The week ${claim.week} steal was undone`, body: 'A scoring correction changed the result, so the players went back to their teams.',
      }).catch((error) => console.warn('[pirate] undone steal notice failed', error))
    }
  }
  return reversed
}

/** Both jobs for one league. Each stands alone: one failing never stops the other or the claims that follow. */
export async function runPirateAutopilot(leagueId: string, now = new Date(), db: Db = prisma) {
  const state = await pirateWeekState(leagueId, db)
  const failed = (job: string) => (error: unknown) => { console.warn(`[pirate] ${job} failed`, error); return 0 }
  return {
    carried: await carryOverPirateLocks(leagueId, now, db, state).catch(failed('lock carryover')),
    reversed: await reverseCorrectedPirateSteals(leagueId, now, db, state).catch(failed('score correction')),
  }
}

/** Teams still over the roster limit after the time they had to drop someone ran out. */
export async function countOverduePirateRosters(
  league: { id: string; sport: string; settings: unknown; rosterSize: number | null }, seasonId: string, now = new Date(), db: Db = prisma,
): Promise<number> {
  const claims = await db.pirateClaim.findMany({
    where: { leagueId: league.id, seasonId, status: 'transferred', overflowGraceUntil: { lte: now } },
    select: { winnerRosterId: true },
  })
  const ids = [...new Set(claims.map((claim) => claim.winnerRosterId))]
  if (!ids.length) return 0
  const limit = league.rosterSize && league.rosterSize > 0 ? league.rosterSize
    : resolveRedraftRosterConfig(league.sport, league.settings).maxRosterSize
  const counts = await Promise.all(ids.map((rosterId) => db.redraftRosterPlayer.count({ where: { rosterId, droppedAt: null } })))
  return counts.filter((count) => count > limit).length
}
