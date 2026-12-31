import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getBigBrotherConfig } from './BigBrotherLeagueConfig'
import { tallyEvictionVotes } from './BigBrotherVoteEngine'
import { announceEviction, announceJuryWelcome, type EvictionDecidedBy } from './BigBrotherChatAnnouncements'
import { getFinalNomineeRosterIds } from './BigBrotherNominationEngine'
import { getBigBrotherSeasonPoints } from './BigBrotherScores'
import { cancelEvictedTeamTrades, releaseEvictedTeamInTransaction } from './releaseEvictedTeam'
import { loadBigBrotherSeasonPlan } from './roundTiming'
import type { BigBrotherConfig, BigBrotherEvictionResult } from './types'

export interface CloseEvictionOptions {
  systemUserId?: string | null
  evictedDisplayName?: string
  postToChat?: boolean
  commissionerTieBreakRosterId?: string
  /**
   * The vote's deadline has passed, so the round ends with whatever is there.
   *
   * 🛑 A VOTE NOBODY CAST NEVER ENDED. No ballots, or a tie waiting on a Head of Household who did not break it, made
   * every attempt to close the vote fail, and the season stopped there. Past the deadline the nominee with fewer
   * season points goes, and the message says that is why. `commissioner_grace` keeps a tie that belongs to the
   * commissioner open a day longer.
   */
  overdue?: 'commissioner_grace' | 'final' | null
}

async function fewerSeasonPoints(leagueId: string, rosterIds: string[], round: number): Promise<{ rosterId: string; points: Record<string, number> }> {
  const points: Record<string, number> = {}
  for (const id of rosterIds) points[id] = await getBigBrotherSeasonPoints(leagueId, id, round)
  const rosterId = [...rosterIds].sort((a, b) => points[a]! - points[b]! || a.localeCompare(b))[0]!
  return { rosterId, points }
}

/** Whether the team just evicted joins the jury, by the league's own rule. `out` counts it. */
function joinsJury(config: BigBrotherConfig, args: { out: number; remaining: number; round: number }): boolean {
  if (config.juryStartMode === 'after_eliminations') return args.out >= (config.juryStartAfterEliminations ?? 0)
  if (config.juryStartMode === 'when_remaining') return args.remaining <= (config.juryStartWhenRemaining ?? 0)
  return args.round >= (config.juryStartWeek ?? 0)
}

async function recordEviction(
  tx: Prisma.TransactionClient,
  args: { config: BigBrotherConfig; leagueId: string; configId: string; cycleId: string; round: number; rosterId: string; now: Date; metadata: Record<string, unknown> },
) {
  const { config, leagueId, configId, cycleId, round, rosterId, now } = args
  const released = await releaseEvictedTeamInTransaction(tx, { leagueId, configId, cycleId, round, rosterId, now })
  const [rosters, evictions, seated] = await Promise.all([
    tx.roster.findMany({ where: { leagueId }, select: { id: true } }),
    tx.bigBrotherCycle.findMany({ where: { leagueId, configId, evictedRosterId: { not: null } }, select: { evictedRosterId: true } }),
    tx.bigBrotherJuryMember.count({ where: { leagueId, configId } }),
  ])
  const known = new Set(rosters.map((r) => r.id))
  const out = new Set(evictions.map((c) => c.evictedRosterId).filter((id): id is string => !!id && known.has(id)))
  const remaining = rosters.length - out.size
  const juryEnrolled = joinsJury(config, { out: out.size, remaining, round })
  if (juryEnrolled) {
    await tx.bigBrotherJuryMember.upsert({ where: { leagueId_rosterId: { leagueId, rosterId } }, create: { leagueId, configId, rosterId, evictedWeek: round }, update: {} })
    await tx.bigBrotherAuditLog.create({ data: { leagueId, configId, eventType: 'jury_enrolled', metadata: { rosterId, evictedWeek: round } } })
  }
  await tx.bigBrotherAuditLog.create({
    data: { leagueId, configId, eventType: 'eviction', metadata: { cycleId, week: round, evictedRosterId: rosterId, ...args.metadata, juryEnrolled, releasedPlayerCount: released.releasedPlayerIds.length } as Prisma.InputJsonValue },
  })
  return { ...released, remaining, juryEnrolled, juryStarts: juryEnrolled && seated === 0 }
}

/** Keep the existing optional warehouse history, using the actual season and pre-release count. */
async function recordFact(args: { leagueId: string; cycleId: string; round: number; rosterId: string; voteCount: Record<string, number>; tied: boolean; releasedPlayerCount: number }) {
  try {
    const league = await prisma.league.findUnique({ where: { id: args.leagueId }, select: { sport: true, season: true } })
    if (league) {
      await prisma.transactionFact.create({
        data: { leagueId: args.leagueId, sport: league.sport, type: 'big_brother_eviction', rosterId: args.rosterId, season: league.season, weekOrPeriod: args.round,
          payload: { cycleId: args.cycleId, week: args.round, voteCount: args.voteCount, tied: args.tied, releasedPlayerCount: args.releasedPlayerCount } },
      })
    }
  } catch { /* Warehouse history is optional; the transactional game audit is authoritative. */ }
}

/** Commit eviction, roster archive/release and jury enrollment together. A competing closer loses the guarded update. */
export async function closeEviction(cycleId: string, options?: CloseEvictionOptions): Promise<{ ok: boolean; result?: BigBrotherEvictionResult; error?: string }> {
  const cycle = await prisma.bigBrotherCycle.findUnique({ where: { id: cycleId } })
  if (!cycle) return { ok: false, error: 'Cycle not found' }
  if (cycle.closedAt || cycle.evictedRosterId) return { ok: false, error: 'Eviction already closed' }
  if (cycle.phase !== 'VOTING_OPEN' && cycle.phase !== 'VOTING_LOCKED') return { ok: false, error: 'Voting is not open' }
  const config = await getBigBrotherConfig(cycle.leagueId)
  if (!config) return { ok: false, error: 'Not a Big Brother league' }
  // Lock before tally: submitEvictionVote serializes its write against this same cycle row.
  const lock = await prisma.bigBrotherCycle.updateMany({ where: { id: cycleId, closedAt: null, phase: { in: ['VOTING_OPEN', 'VOTING_LOCKED'] } }, data: { phase: 'VOTING_LOCKED' } })
  if (lock.count !== 1) return { ok: false, error: 'Cycle changed; refresh and retry' }
  const tally = await tallyEvictionVotes(cycleId)
  let evictedRosterId = tally.evictedRosterId
  let tieBreakSeasonPoints = tally.tieBreakSeasonPoints
  let decidedBy: EvictionDecidedBy = !tally.tied ? 'votes' : tieBreakSeasonPoints ? 'tie_points' : config.evictionTieBreakMode === 'random' ? 'tie_random' : 'tie_hoh'
  if (options?.commissionerTieBreakRosterId) {
    const maxVotes = Math.max(...Object.values(tally.votesByTarget))
    if (config.evictionTieBreakMode !== 'commissioner' || !tally.tied || tally.votesByTarget[options.commissionerTieBreakRosterId] !== maxVotes) {
      return { ok: false, error: 'Commissioner selection must be a tied nominee under the commissioner tie-break rule' }
    }
    evictedRosterId = options.commissionerTieBreakRosterId
    decidedBy = 'tie_commissioner'
  }
  if (!evictedRosterId && options?.overdue) {
    const nominees = await getFinalNomineeRosterIds(cycleId)
    const waitsForCommissioner = tally.tied && config.evictionTieBreakMode === 'commissioner' && options.overdue !== 'final'
    if (nominees.length > 0 && !waitsForCommissioner) {
      const settled = await fewerSeasonPoints(cycle.leagueId, nominees, cycle.week)
      evictedRosterId = settled.rosterId
      tieBreakSeasonPoints = settled.points
      decidedBy = tally.tied ? 'tie_points' : 'no_votes_points'
    }
  }
  if (!evictedRosterId) return { ok: false, error: 'No valid eviction result; commissioner review required' }
  const evicted = evictedRosterId
  const now = new Date()
  try {
    const done = await prisma.$transaction(async tx => {
      const changed = await tx.bigBrotherCycle.updateMany({ where: { id: cycleId, closedAt: null, evictedRosterId: null, phase: 'VOTING_LOCKED' }, data: {
        phase: 'EVICTION_RESOLVED', closedAt: now, evictedRosterId: evicted,
        tieBreakSeasonPoints: tieBreakSeasonPoints ? tieBreakSeasonPoints as Prisma.InputJsonValue : Prisma.JsonNull,
      } })
      if (changed.count !== 1) throw new Error('Eviction already closed')
      return recordEviction(tx, { config, leagueId: cycle.leagueId, configId: cycle.configId, cycleId, round: cycle.week, rosterId: evicted, now,
        metadata: { voteCount: tally.votesByTarget, tied: tally.tied, decidedBy, commissionerTieBreak: !!options?.commissionerTieBreakRosterId } })
    })
    await cancelEvictedTeamTrades(cycle.leagueId, evicted, done.redraftRosterId)
    await recordFact({ leagueId: cycle.leagueId, cycleId, round: cycle.week, rosterId: evicted, voteCount: tally.votesByTarget, tied: tally.tied, releasedPlayerCount: done.releasedPlayerIds.length })
    if (options?.postToChat !== false) {
      const plan = await loadBigBrotherSeasonPlan(cycle.leagueId).catch(() => null)
      // The committed result remains authoritative if chat is temporarily unavailable.
      await announceEviction({ leagueId: cycle.leagueId, week: cycle.week, evictedRosterId: evicted, evictedName: options?.evictedDisplayName,
        voteCount: tally.votesByTarget, showExactTotals: config.publicVoteTotalsVisibility === 'exact', tieBreakUsed: tally.tied, decidedBy,
        juryEnrolled: done.juryEnrolled, releasedPlayerCount: done.releasedPlayerIds.length, closedAt: now,
        ...(plan ? { remaining: done.remaining, nextWeek: done.remaining > plan.finalists ? plan.rounds[cycle.week] ?? null : null } : {}),
        story: { hohRosterId: cycle.hohRosterId, nomineeRosterIds: [cycle.nominee1RosterId, cycle.nominee2RosterId].filter((id): id is string => !!id),
          vetoWinnerRosterId: cycle.vetoWinnerRosterId, vetoSavedRosterId: cycle.vetoUsed ? cycle.vetoSavedRosterId : null, replacementRosterId: cycle.replacementNomineeRosterId },
        systemUserId: options?.systemUserId }).catch(() => {})
      if (done.juryStarts) await announceJuryWelcome({ leagueId: cycle.leagueId, juryRosterIds: [evicted], systemUserId: options?.systemUserId }).catch(() => {})
    }
    return { ok: true, result: { cycleId, week: cycle.week, evictedRosterId: evicted, voteCount: tally.votesByTarget, tieBreakUsed: tally.tied, juryEnrolled: done.juryEnrolled } }
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'Eviction failed' } }
}

/**
 * More evictions are owed than the weeks left can hold (a league that drafted late, or was paused for weeks): the team
 * with the fewest season points leaves before the next round opens. Recorded as a round of its own, with no Head of
 * Household and no vote.
 */
export async function evictForCalendar(input: { leagueId: string; configId: string; round: number; candidates: string[]; now?: Date; systemUserId?: string | null; nextWeek: number | null }): Promise<string> {
  const now = input.now ?? new Date()
  const config = await getBigBrotherConfig(input.leagueId)
  if (!config) throw new Error('Not a Big Brother league')
  const { rosterId, points } = await fewerSeasonPoints(input.leagueId, input.candidates, input.round)
  const done = await prisma.$transaction(async (tx) => {
    // The (config, round) key is unique, so a second sweep doing the same thing fails here and changes nothing.
    const cycle = await tx.bigBrotherCycle.create({ data: { leagueId: input.leagueId, configId: input.configId, week: input.round, phase: 'RESET_NEXT_WEEK', evictedRosterId: rosterId, closedAt: now, createdAt: now, tieBreakSeasonPoints: points } })
    return recordEviction(tx, { config, leagueId: input.leagueId, configId: input.configId, cycleId: cycle.id, round: input.round, rosterId, now, metadata: { voteCount: {}, tied: false, decidedBy: 'calendar' } })
  })
  await cancelEvictedTeamTrades(input.leagueId, rosterId, done.redraftRosterId)
  await announceEviction({ leagueId: input.leagueId, week: input.round, evictedRosterId: rosterId, voteCount: {}, showExactTotals: false, decidedBy: 'calendar', juryEnrolled: done.juryEnrolled,
    releasedPlayerCount: done.releasedPlayerIds.length, remaining: done.remaining, nextWeek: input.nextWeek, closedAt: now, systemUserId: input.systemUserId }).catch(() => {})
  if (done.juryStarts) await announceJuryWelcome({ leagueId: input.leagueId, juryRosterIds: [rosterId], systemUserId: input.systemUserId }).catch(() => {})
  return rosterId
}
