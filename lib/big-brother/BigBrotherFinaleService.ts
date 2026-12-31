import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getBigBrotherConfig } from './BigBrotherLeagueConfig'
import { getBigBrotherFinalists } from './BigBrotherFinalists'
import { countFinaleVotes, tallyFinaleVotes } from './BigBrotherJuryEngine'
import { announceFinaleOpen, announceFinaleWinner, type FinaleDecidedBy } from './BigBrotherChatAnnouncements'
import { getBigBrotherSeasonPoints } from './BigBrotherScores'
import { finishBigBrotherSeason } from './finishBigBrotherSeason'
import { loadBigBrotherSeasonPlan } from './roundTiming'
import { automaticBigBrotherDeadline } from './schedule'
import type { BigBrotherSeasonPlan } from './seasonPlan'

/** The jury gets two nights: long enough for everybody, short enough to finish before the season's last week does. */
const JURY_WINDOW_MS = 36 * 3_600_000

export async function isFinaleReached(leagueId: string): Promise<boolean> { return (await getBigBrotherFinalists(leagueId)) !== null }

export interface FinaleOptions {
  systemUserId?: string | null
  winnerDisplayName?: string
  /** The jury's time is up: whatever was cast decides it, and season points settle a tie or an empty ballot box. */
  final?: boolean
}

type Verdict = { targetRosterId: string; voteCount: number; ballots?: number; votesByFinalist?: Record<string, number>; decidedBy?: FinaleDecidedBy }

async function settleFinale(leagueId: string, tx: Prisma.TransactionClient): Promise<Verdict | null> {
  const count = await countFinaleVotes(leagueId, tx)
  if (!count) return null
  const best = Math.max(0, ...Object.values(count.votesByFinalist))
  const leaders = count.finalists.filter((id) => (count.votesByFinalist[id] ?? 0) === best)
  let winner = leaders[0]!
  if (leaders.length > 1) {
    const points = new Map<string, number>()
    // Every fantasy week played, whatever round it was.
    for (const id of leaders) points.set(id, await getBigBrotherSeasonPoints(leagueId, id, 'season'))
    winner = [...leaders].sort((a, b) => points.get(b)! - points.get(a)! || a.localeCompare(b))[0]!
  }
  return { targetRosterId: winner, voteCount: best, ballots: count.ballots, votesByFinalist: count.votesByFinalist, decidedBy: count.ballots === 0 ? 'no_votes_points' : leaders.length > 1 ? 'tie_points' : 'votes' }
}

export async function runFinaleTallyAndAnnounce(leagueId: string, options?: FinaleOptions): Promise<{ ok: boolean; winnerRosterId?: string; voteCount?: number; error?: string }> {
  const config = await getBigBrotherConfig(leagueId)
  if (!config) return { ok: false, error: 'Not a Big Brother league' }
  if (!await isFinaleReached(leagueId)) return { ok: false, error: 'Finale has not been reached' }
  const plan = await loadBigBrotherSeasonPlan(leagueId)
  const result = await prisma.$transaction(async (tx): Promise<Verdict | null> => {
    // Both finale submission and publication take this row lock before inspecting ballots.
    await tx.bigBrotherLeagueConfig.update({ where: { id: config.configId }, data: { updatedAt: new Date() } })
    const published = await tx.bigBrotherAuditLog.findFirst({ where: { leagueId, configId: config.configId, eventType: 'finale_vote' }, orderBy: { createdAt: 'desc' } })
    if (published) {
      const metadata = published.metadata as { winnerRosterId?: string; voteCount?: number; ballots?: number; decidedBy?: FinaleDecidedBy } | null
      return metadata?.winnerRosterId ? { targetRosterId: metadata.winnerRosterId, voteCount: metadata.voteCount ?? 0, ballots: metadata.ballots, decidedBy: metadata.decidedBy } : null
    }
    const unique = await tallyFinaleVotes(leagueId, tx)
    const count = unique ? await countFinaleVotes(leagueId, tx) : null
    const tally: Verdict | null = unique
      ? { ...unique, ...(count ? { ballots: count.ballots, votesByFinalist: count.votesByFinalist } : {}), decidedBy: 'votes' }
      : options?.final ? await settleFinale(leagueId, tx) : null
    if (!tally) return null
    // One result per season: a renewed league publishes again next year, so the season is part of the id.
    const key = plan ? `${leagueId}:${config.configId}:${plan.season}` : `${leagueId}:${config.configId}`
    await tx.bigBrotherAuditLog.create({
      data: {
        id: 'bb-finale-' + createHash('sha256').update(key).digest('hex'), leagueId, configId: config.configId, eventType: 'finale_vote',
        metadata: { winnerRosterId: tally.targetRosterId, voteCount: tally.voteCount, ballots: tally.ballots ?? null, votesByFinalist: tally.votesByFinalist ?? null, decidedBy: tally.decidedBy ?? null } as Prisma.InputJsonValue,
      },
    })
    return tally
  })
  if (!result) return { ok: false, error: 'Finale needs all eligible jury ballots and a unique winner' }
  await announceFinaleWinner({ leagueId, winnerRosterId: result.targetRosterId, winnerName: options?.winnerDisplayName, voteCount: result.voteCount, ballots: result.ballots, decidedBy: result.decidedBy, showExactTotals: config.publicVoteTotalsVisibility === 'exact', systemUserId: options?.systemUserId })
  // The Big Brother winner is the league champion. The score job retries this until the season is archived.
  if (plan) await finishBigBrotherSeason(leagueId, plan.season).catch((error) => console.error('[big-brother] season not closed yet', { leagueId, error: error instanceof Error ? error.message : String(error) }))
  return { ok: true, winnerRosterId: result.targetRosterId, voteCount: result.voteCount }
}

/** When the jury's vote closes, or null before the finale opens. */
export async function getFinaleDeadline(leagueId: string, configId: string): Promise<Date | null> {
  const opened = await prisma.bigBrotherAuditLog.findFirst({ where: { leagueId, configId, eventType: 'finale_opened' }, orderBy: { createdAt: 'desc' }, select: { metadata: true } })
  const at = (opened?.metadata as { closesAt?: unknown } | null)?.closesAt
  return typeof at === 'string' && Number.isFinite(Date.parse(at)) ? new Date(at) : null
}

/**
 * Carry a planned season through its finale: open the jury's vote with a deadline, publish as soon as every juror has
 * voted, and settle it at the deadline whatever was cast.
 *
 * 🛑 NOTHING EVER ENDED THE GAME. With the finalists left, the clock stopped at "finale ready": no juror was asked to
 * vote, one who did not vote blocked the result for good, and it took a manager who knew to call the finale by hand.
 */
export async function advanceBigBrotherFinale(leagueId: string, plan: BigBrotherSeasonPlan, now: Date, options?: { systemUserId?: string | null }): Promise<'not_reached' | 'opened' | 'waiting' | 'crowned' | 'published'> {
  const config = await getBigBrotherConfig(leagueId)
  const finalists = await getBigBrotherFinalists(leagueId)
  if (!config || !finalists) return 'not_reached'
  const published = await prisma.bigBrotherAuditLog.findFirst({ where: { leagueId, configId: config.configId, eventType: 'finale_vote' }, select: { id: true } })
  if (published) return 'published'
  const deadline = await getFinaleDeadline(leagueId, config.configId)
  if (!deadline) {
    const jury = await prisma.bigBrotherJuryMember.findMany({ where: { leagueId, configId: config.configId }, orderBy: { joinedAt: 'asc' }, select: { rosterId: true } })
    const closesAt = automaticBigBrotherDeadline(new Date(now.getTime() + JURY_WINDOW_MS))
    await prisma.bigBrotherAuditLog.create({
      data: {
        id: 'bb-finale-open-' + createHash('sha256').update(`${leagueId}:${config.configId}:${plan.season}`).digest('hex'), leagueId, configId: config.configId, eventType: 'finale_opened', createdAt: now,
        metadata: { finalistRosterIds: finalists, juryRosterIds: jury.map((j) => j.rosterId), closesAt: closesAt.toISOString() },
      },
    })
    await announceFinaleOpen({ leagueId, finalistRosterIds: finalists, juryRosterIds: jury.map((j) => j.rosterId), dueAt: closesAt, systemUserId: options?.systemUserId }).catch(() => undefined)
    return 'opened'
  }
  const result = await runFinaleTallyAndAnnounce(leagueId, { systemUserId: options?.systemUserId, final: now >= deadline })
  return result.ok ? 'crowned' : 'waiting'
}
