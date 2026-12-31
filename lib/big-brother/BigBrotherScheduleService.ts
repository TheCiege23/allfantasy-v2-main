import { prisma } from '@/lib/prisma'
import { getBigBrotherConfig } from './BigBrotherLeagueConfig'
import { BB_DEADLINES, resolveBigBrotherDeadlines } from './schedule'
import { isFinaleReached } from './BigBrotherFinaleService'
import { readBigBrotherHouseState, type BigBrotherHouseStage } from './houseState'
import { loadBigBrotherRoundTiming } from './roundTiming'
import { isDoubleEvictionRound } from './seasonPlan'

export type BigBrotherScheduleData = {
  paused: boolean; finaleReady: boolean; winnerPublished: boolean; currentWeek: number | null
  /** `week` is the round's number; `fantasyWeek` is the week whose games decide it (null in a house run by hand). */
  weeks: { week: number; fantasyWeek?: number | null; doubleEviction?: boolean; phase: string; closed: boolean; events: { key: string; label: string; deadlineAt: string | null; state: 'complete' | 'current' | 'upcoming' | 'conditional' | 'skipped' }[] }[]
  stage?: BigBrotherHouseStage
  /** Rounds still to come, from the season plan. */
  ahead?: { week: number; fantasyWeek: number; doubleEviction: boolean }[]
  /** The week the jury votes in, and when that vote closes once it is open. */
  finale?: { fantasyWeek: number; closesAt: string | null } | null
}

export async function getBigBrotherSchedule(leagueId: string): Promise<BigBrotherScheduleData | null> {
  const config = await getBigBrotherConfig(leagueId)
  if (!config) return null
  const [cycles, finaleReady, house] = await Promise.all([
    prisma.bigBrotherCycle.findMany({ where: { leagueId, configId: config.configId }, orderBy: { week: 'desc' } }),
    isFinaleReached(leagueId),
    readBigBrotherHouseState(leagueId, config.configId),
  ])
  const { plan } = house
  const timings = await loadBigBrotherRoundTiming(leagueId, cycles, plan)
  const opened = cycles[0]?.week ?? 0
  return { paused: config.weekProgressionPaused, finaleReady, winnerPublished: house.winnerRosterId != null, currentWeek: cycles[0]?.week ?? null,
    stage: house.stage,
    ahead: (plan?.rounds ?? []).slice(opened).map((fantasyWeek, i) => ({ week: opened + i + 1, fantasyWeek, doubleEviction: isDoubleEvictionRound(plan, opened + i + 1) })),
    finale: plan ? { fantasyWeek: plan.finaleWeek, closesAt: house.finaleClosesAt?.toISOString() ?? null } : null,
    weeks: cycles.map(cycle => {
      const dates = resolveBigBrotherDeadlines(config, cycle, timings?.get(cycle.id))
      const complete: Record<string, boolean> = {
        hoh: !!cycle.hohRosterId, nomination: !!cycle.nominee1RosterId && !!cycle.nominee2RosterId,
        veto_draw: Array.isArray(cycle.vetoParticipantRosterIds) && cycle.vetoParticipantRosterIds.length > 0,
        veto_decision: ['REPLACEMENT_NOMINATION_OPEN', 'VOTING_OPEN', 'VOTING_LOCKED', 'EVICTION_RESOLVED', 'JURY_UPDATE', 'RESET_NEXT_WEEK'].includes(cycle.phase),
        replacement: !!cycle.replacementNomineeRosterId, voting_open: !!cycle.voteOpenedAt && cycle.voteOpenedAt <= new Date(), eviction: !!cycle.closedAt,
      }
      return { week: cycle.week, fantasyWeek: plan ? plan.rounds[cycle.week - 1] ?? null : null, doubleEviction: isDoubleEvictionRound(plan, cycle.week), phase: cycle.phase, closed: !!cycle.closedAt, events: BB_DEADLINES.map(event => ({
        key: event.key, label: event.label, deadlineAt: dates[event.key]?.toISOString() ?? null,
        state: complete[event.key] ? 'complete' : event.key === 'replacement' && !cycle.vetoUsed ? complete.veto_decision ? 'skipped' : 'conditional'
          : cycle.phase === event.phase && event.action ? 'current' : 'upcoming',
      })) }
    }) }
}
