import { prisma } from '@/lib/prisma'
import { announceEvictionUndone } from './BigBrotherChatAnnouncements'
import { getBigBrotherConfig } from './BigBrotherLeagueConfig'
import { restoreEvictedTeamInTransaction } from './releaseEvictedTeam'
import { loadBigBrotherRoundTimingFor, loadBigBrotherSeasonPlan } from './roundTiming'
import { automaticBigBrotherDeadline } from './schedule'

/**
 * Take back the last eviction, for the commissioner: the team returns with its players and the round's vote opens
 * again.
 *
 * 🛑 A WRONG EVICTION WAS FOR GOOD. One mistaken tie-break or one early close and a team was out of its own league,
 * its players on waivers, with nothing the commissioner could do.
 *
 * Only while it can still be fair: the latest eviction, before the next Head of Household is decided, before the jury
 * votes, and before another team has claimed any of the players.
 */
export async function undoLastEviction(leagueId: string, options?: { userId?: string | null; now?: Date }): Promise<{ ok: true; week: number; rosterId: string } | { ok: false; error: string }> {
  const now = options?.now ?? new Date()
  const config = await getBigBrotherConfig(leagueId)
  if (!config) return { ok: false, error: 'Not a Big Brother league' }
  const plan = await loadBigBrotherSeasonPlan(leagueId)
  const evicted = await prisma.bigBrotherCycle.findFirst({ where: { leagueId, configId: config.configId, evictedRosterId: { not: null } }, orderBy: { week: 'desc' } })
  if (!evicted?.evictedRosterId) return { ok: false, error: 'Nobody has been evicted yet.' }
  if (!evicted.hohRosterId) return { ok: false, error: 'This team left because the season ran out of weeks, not by a vote, so there is no vote to reopen.' }
  const rosterId = evicted.evictedRosterId

  const timing = plan ? await loadBigBrotherRoundTimingFor(leagueId, evicted, plan) : null
  const deadline = automaticBigBrotherDeadline(now, timing?.doubleEviction)
  const result = await prisma.$transaction(async (tx): Promise<{ ok: true } | { ok: false; error: string }> => {
    // The same row lock the finale takes, so a winner cannot be published while a finalist is being put back.
    await tx.bigBrotherLeagueConfig.update({ where: { id: config.configId }, data: { updatedAt: now } })
    const finale = await tx.bigBrotherAuditLog.findFirst({ where: { leagueId, configId: config.configId, eventType: { in: ['finale_vote', 'finale_opened'] } }, select: { id: true } })
    if (finale) return { ok: false, error: 'The jury is already voting, so evictions are final.' }
    const later = await tx.bigBrotherCycle.findMany({ where: { leagueId, configId: config.configId, week: { gt: evicted.week } }, select: { id: true, hohRosterId: true } })
    if (later.some((c) => c.hohRosterId)) return { ok: false, error: 'The next Head of Household is already decided, so this eviction is final.' }

    const restored = await restoreEvictedTeamInTransaction(tx, { leagueId, cycleId: evicted.id, rosterId })
    if (!restored.ok) return restored
    const reopened = await tx.bigBrotherCycle.updateMany({
      where: { id: evicted.id, evictedRosterId: rosterId },
      data: { phase: 'VOTING_OPEN', closedAt: null, evictedRosterId: null, voteOpenedAt: now, voteDeadlineAt: deadline, tieBreakSeasonPoints: undefined },
    })
    if (reopened.count !== 1) return { ok: false, error: 'The round changed while you were undoing it. Refresh and try again.' }
    await tx.bigBrotherJuryMember.deleteMany({ where: { leagueId, configId: config.configId, rosterId } })
    if (later.length) await tx.bigBrotherCycle.deleteMany({ where: { id: { in: later.map((c) => c.id) } } })
    await tx.bigBrotherAuditLog.create({
      data: { leagueId, configId: config.configId, eventType: 'eviction_undone', createdAt: now, metadata: { cycleId: evicted.id, week: evicted.week, rosterId, byUserId: options?.userId ?? null, restoredPlayerCount: restored.restoredPlayerCount } },
    })
    await tx.bigBrotherAuditLog.create({
      data: { leagueId, configId: config.configId, eventType: 'phase_transition', createdAt: now, metadata: { event: 'eviction_undone', cycleId: evicted.id, week: evicted.week, toPhase: 'VOTING_OPEN' } },
    })
    return { ok: true }
  })
  if (!result.ok) return result
  await announceEvictionUndone({ leagueId, week: evicted.week, rosterId, dueAt: deadline, systemUserId: options?.userId }).catch(() => undefined)
  return { ok: true, week: evicted.week, rosterId }
}
